import { describe, expect, it } from 'vitest'
import {
  type Assumption,
  formatRequesterConfirmation,
  isRequesterGate,
  type RunResult,
  RunSnapshot,
  type SpecDraft,
} from '../../src'
import { untouchedProvisionalIds } from '../../src/pipeline/decisions'
import type { FakeModelResponse } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { codeFindings, provisionalAnswer, requesterSpec } from '../fixtures'
import { finding, findings, noFindings, pmResponseFor, setup } from './helpers'

const csv = () => sample('synthetic-01')
const intake = (): FakeModelResponse => ({ object: sample('synthetic-01').modelResponse })
const defer = async () => undefined

const dataIn = (prompt = '', prefix: string): unknown => {
  const tag = prompt.match(new RegExp(`<(${prefix}_\\w{1,32})>\\n`))
  if (!tag?.[1]) return undefined
  const start = (tag.index ?? 0) + tag[0].length
  return JSON.parse(prompt.slice(start, prompt.indexOf(`\n</${tag[1]}>`, start)))
}

const changedItems = (prompt?: string): unknown => dataIn(prompt, 'changed_items')

const pmWith = (
  assumptions: unknown[],
  draft: Pick<SpecDraft, 'decisionTable' | 'scenarios'> = requesterSpec(),
): FakeModelResponse => {
  const response = pmResponseFor(csv()) as { acceptanceCriteria: Record<string, unknown>[] }
  const { decisionTable, scenarios } = draft
  return {
    object: {
      ...response,
      decisionTable,
      scenarios,
      acceptanceCriteria: response.acceptanceCriteria.map((ac) => ({
        ...ac,
        codeFindingIds: ['K1'],
        decisionRowIds: ['DT-2', 'DT-1'],
      })),
      assumptions,
    },
  }
}

const expectStatus = <S extends RunResult['status']>(result: RunResult, status: S) => {
  expect(result.status).toBe(status)
  if (result.status !== status) throw new Error(JSON.stringify(result))
  return result as Extract<RunResult, { status: S }>
}

const columnAnswer = (): Assumption => ({
  id: 'A3',
  statement: '書き出しの列は今のまま作成日順に並べる',
  source: 'inferred',
  riskIfWrong: 'low',
  needsConfirmation: true,
  codeFindingIds: ['K2'],
  proposal: {
    question: '書き出しの列の並びも変えますか？',
    effort: '今の並びのまま。作り足しはない',
    alternatives: [
      { statement: '列を名前順に並べる', effort: '並べ方を一つ足す', codeFindingIds: ['K2'] },
    ],
  },
})

const settled = (assumption: Assumption): Assumption => ({
  ...assumption,
  source: 'stated_by_stakeholder',
  needsConfirmation: false,
})

const pausedAtRequester = async (
  more: FakeModelResponse[] = [],
  assumptions: Assumption[] = [provisionalAnswer()],
) => {
  const ctx = setup([intake(), pmWith(assumptions), noFindings(), ...more], {
    onHumanGate: defer,
  })
  const started = expectStatus(
    await ctx.agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
    'awaiting_human',
  )
  expect(isRequesterGate(started.gate)).toBe(true)
  const draft = (await ctx.agent.getRun(started.runId)).specDraft as SpecDraft
  return { ...ctx, started, draft }
}

const takeAlternative = (draft: SpecDraft): SpecDraft => ({
  ...draft,
  decisionTable: draft.decisionTable?.map((row) =>
    row.id === 'DT-1' ? { ...row, changed: true, after: 'BOM 付きの UTF-8 で書き出す' } : row,
  ),
  scenarios: draft.scenarios?.map((scenario) =>
    scenario.id === 'SC-2' ? { ...scenario, after: '日本語がそのまま読める' } : scenario,
  ),
  assumptions: draft.assumptions.map((a) =>
    a.id === 'A2'
      ? { ...a, statement: '文字コードを指定済みの組織も Excel で開ける形に変える' }
      : a,
  ),
})

describe('the requester gate', () => {
  it('offers the requester a smaller answer from the critic that changes what people see', async () => {
    const smaller = {
      statement: '文字化けする組織にだけ、Excel での開き方の案内を出す',
      effort: '案内を足すだけで、書き出しは変えない',
      codeFindingIds: ['K1'],
    }
    const answer = provisionalAnswer()
    if (!answer.proposal) throw new Error('fixture')
    const withSmaller = {
      ...answer,
      proposal: { ...answer.proposal, alternatives: [...answer.proposal.alternatives, smaller] },
    }
    const { agent, model } = setup(
      [
        intake(),
        pmWith([answer]),
        {
          object: {
            findings: [
              {
                id: 'x',
                aspect: 'missing',
                severity: 'medium',
                message: '見え方は変わるが、もっと小さく作れる案がある',
                targetIds: ['A2'],
                alternative: smaller,
              },
            ],
          },
        },
        pmWith([withSmaller]),
        noFindings(),
      ],
      { onHumanGate: defer },
    )
    const started = expectStatus(
      await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
      'awaiting_human',
    )
    expect(isRequesterGate(started.gate)).toBe(true)
    expect(model.calls[3]?.prompt).toContain(smaller.statement)
    const run = await agent.getRun(started.runId)
    expect(run.critique?.findings).toEqual([])
    expect(run.events.find((e) => e.type === 'critique_recorded')?.payload).toMatchObject({
      medium: 1,
    })
    expect(formatRequesterConfirmation(run.specDraft as SpecDraft)).toContain(
      `ほかの案: ${smaller.statement}（作る重さ: ${smaller.effort}）`,
    )
  })

  it('opens after the code findings, the PM draft and the critic, and finalizes on OK with one resume()', async () => {
    const { agent, model, started } = await pausedAtRequester()
    expect(model.calls.map((call) => call.prompt.match(/^\w{1,32}/)?.[0])).toEqual([
      expect.any(String),
      'Write',
      'Review',
    ])
    expect(started.gate).toMatchObject({
      kind: 'decision',
      title: '起票者への確認（場面ごとの見え方と決めてほしいこと）',
    })

    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'choose', optionId: 'approve' },
      }),
      'completed',
    )
    expect(model.calls).toHaveLength(3)
    expect(result.spec.assumptions).toEqual([
      { ...provisionalAnswer(), source: 'stated_by_stakeholder', needsConfirmation: false },
    ])
    expect(result.spec.openQuestions.filter((q) => q.blocking)).toEqual([])
    const run = await agent.getRun(started.runId)
    expect(RunSnapshot.safeParse(run).success).toBe(true)
    expect(run.events.slice(-2).map((event) => event.type)).toEqual([
      'gate_decided',
      'run_completed',
    ])
  })

  it('takes row corrections as an edit, settles the rest as recommended and checks only what changed', async () => {
    const { agent, model, started, draft } = await pausedAtRequester([
      findings(
        {
          id: 'x',
          aspect: 'missing',
          severity: 'high',
          message: '関係ない指摘',
          targetIds: ['G1'],
        },
        {
          id: 'x',
          aspect: 'terminology',
          severity: 'low',
          message: '直した行の言い回し',
          targetIds: ['SC-2'],
        },
      ),
    ])
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'edit', patch: JSON.stringify(takeAlternative(draft)) },
      }),
      'completed',
    )
    expect(result.spec.assumptions[0]).toMatchObject({
      statement: '文字コードを指定済みの組織も Excel で開ける形に変える',
      source: 'stated_by_stakeholder',
      needsConfirmation: false,
    })
    expect(result.spec.decisionTable?.map((row) => row.changed)).toEqual([true, true])

    expect(model.calls).toHaveLength(4)
    expect(changedItems(model.calls[3]?.prompt)).toEqual(['DT-1', 'SC-2', 'A2', 'AC-1'])

    const run = await agent.getRun(started.runId)
    expect(run.critique?.findings.map((f) => f.targetIds)).toEqual([['SC-2']])
    const payloadOf = (type: string, stage?: string) =>
      run.events.findLast(
        (e) => e.type === type && (stage === undefined || e.payload.stage === stage),
      )?.payload
    expect(payloadOf('spec_revised')).toMatchObject({
      source: 'human',
      confirmedAssumptionIds: ['A2'],
    })
    expect(payloadOf('stage_started', 'critic')).toMatchObject({
      focusIds: ['DT-1', 'SC-2', 'A2', 'AC-1'],
    })
    expect(payloadOf('critique_recorded')).toMatchObject({ high: 0, low: 1, outsideFocus: 1 })
  })

  it('finalizes an edit that changes nothing without calling the critic again', async () => {
    const { agent, model, started, draft } = await pausedAtRequester()
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'edit', patch: JSON.stringify(draft) },
      }),
      'completed',
    )
    expect(model.calls).toHaveLength(3)
    expect(result.spec.version).toBe(draft.version + 1)
    expect(result.spec.assumptions[0]?.source).toBe('stated_by_stakeholder')
    const run = await agent.getRun(started.runId)
    expect(run.events.findLast((e) => e.type === 'stage_completed')?.payload).toEqual({
      stage: 'critic',
      round: 1,
      outcome: 'skipped',
    })
  })

  it('confirms only the provisional answers the gate asked about, and leaves a new inferred assumption to the usual gate', async () => {
    const { agent, model, started, draft } = await pausedAtRequester([noFindings()])
    const added = {
      id: 'A3',
      statement: '書き出しは管理者だけが使う',
      source: 'inferred' as const,
      riskIfWrong: 'medium' as const,
      needsConfirmation: true,
    }
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: {
          type: 'edit',
          patch: JSON.stringify({ ...draft, assumptions: [...draft.assumptions, added] }),
        },
      }),
      'awaiting_human',
    )
    expect(isRequesterGate(result.gate)).toBe(false)
    expect(result.gate.title).toBe('Spec 草案の確認')
    expect(changedItems(model.calls[3]?.prompt)).toEqual(['A3'])
    const run = await agent.getRun(started.runId)
    expect(run.specDraft?.assumptions.map((a) => [a.id, a.source, a.needsConfirmation])).toEqual([
      ['A2', 'stated_by_stakeholder', false],
      ['A3', 'inferred', true],
    ])
    expect(run.events.findLast((e) => e.type === 'spec_revised')?.payload).toMatchObject({
      confirmedAssumptionIds: ['A2'],
    })
  })

  it('keeps the answers settled by an edit when the PM revises for the critic', async () => {
    const kept = settled(provisionalAnswer())
    const { agent, model, started, draft } = await pausedAtRequester([
      findings(finding('high', 'missing', [])),
      pmWith([{ ...kept, statement: '文字コードを指定済みの組織も Excel で開ける形に変える' }]),
      pmWith([kept]),
      noFindings(),
    ])
    expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: {
          type: 'edit',
          patch: JSON.stringify({ ...draft, title: '書き出しの文字化けを直す' }),
        },
      }),
      'completed',
    )
    expect(dataIn(model.calls[4]?.prompt, 'settled_assumptions')).toMatchObject([{ id: 'A2' }])
    expect(model.calls[5]?.prompt).toContain('SETTLED_ASSUMPTION_CHANGED')
  })

  it('sends the whole draft to the critic when the requester changed a field without an id', async () => {
    const { agent, model, started, draft } = await pausedAtRequester([noFindings()])
    expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: {
          type: 'edit',
          patch: JSON.stringify({ ...draft, title: '書き出しの文字化けを直す' }),
        },
      }),
      'completed',
    )
    expect(model.calls).toHaveLength(4)
    expect(model.calls[3]?.prompt).not.toContain('changed_items')
    const run = await agent.getRun(started.runId)
    expect(
      run.events.findLast((e) => e.type === 'stage_started' && e.payload.stage === 'critic')
        ?.payload,
    ).not.toHaveProperty('focusIds')
  })

  it('sends a correction chosen with a comment to the PM like any other revision', async () => {
    const { agent, model, started } = await pausedAtRequester([pmWith([]), noFindings()])
    expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'choose', optionId: 'revise_rows', comment: '2 行目も変えてほしい' },
      }),
      'completed',
    )
    expect(model.calls[3]?.prompt).toContain('"chosen": "行の番号で直す"')
    expect(model.calls[3]?.prompt).toContain(
      '行の番号は場面ごとの見え方の並び順で、1 は最初の見え方',
    )
    expect(model.calls[3]?.prompt).toContain('"comment": "2 行目も変えてほしい"')
    const run = await agent.getRun(started.runId)
    expect(
      run.events.findLast((e) => e.type === 'stage_started' && e.payload.stage === 'pm')?.payload,
    ).toMatchObject({ confirmedAssumptionIds: [] })
  })

  it('settles the provisional answers that a correction with a comment does not touch, so the requester is asked once', async () => {
    const tookAlternative = takeAlternative(requesterSpec())
    const { agent, model, started } = await pausedAtRequester(
      [
        pmWith(
          [settled(columnAnswer()), settled(tookAlternative.assumptions[0] as Assumption)],
          tookAlternative,
        ),
        noFindings(),
      ],
      [columnAnswer(), provisionalAnswer()],
    )
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'choose', optionId: 'revise_rows', comment: '2 行目はほかの案で' },
      }),
      'completed',
    )
    expect(result.spec.assumptions.map((a) => [a.id, a.source])).toEqual([
      ['A3', 'stated_by_stakeholder'],
      ['A2', 'stated_by_stakeholder'],
    ])
    const previous = dataIn(model.calls[3]?.prompt, 'spec_draft') as SpecDraft
    expect(previous.assumptions.map((a) => [a.id, a.source])).toEqual([
      ['A3', 'stated_by_stakeholder'],
      ['A2', 'inferred'],
    ])
    const run = await agent.getRun(started.runId)
    expect(run.events.filter((e) => e.type === 'gate_opened')).toHaveLength(1)
    expect(
      run.events.findLast((e) => e.type === 'stage_started' && e.payload.stage === 'pm')?.payload,
    ).toMatchObject({ confirmedAssumptionIds: ['A3'] })
  })

  it('regenerates a revision that rewrites a settled answer', async () => {
    const rewritten = {
      ...settled(columnAnswer()),
      statement: '列を名前順に並べる',
    }
    const { agent, model, started } = await pausedAtRequester(
      [
        pmWith([rewritten, settled(provisionalAnswer())]),
        pmWith([settled(columnAnswer()), settled(provisionalAnswer())]),
        noFindings(),
      ],
      [columnAnswer(), provisionalAnswer()],
    )
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'choose', optionId: 'revise_rows', comment: '2 行目は今のままでよい' },
      }),
      'completed',
    )
    expect(model.calls[4]?.prompt).toContain('SETTLED_ASSUMPTION_CHANGED')
    expect(dataIn(model.calls[4]?.prompt, 'settled_assumptions')).toEqual([
      {
        id: 'A3',
        statement: columnAnswer().statement,
        source: 'stated_by_stakeholder',
        needsConfirmation: false,
      },
    ])
    expect(result.spec.assumptions[0]).toMatchObject({
      id: 'A3',
      statement: columnAnswer().statement,
    })
  })

  it('asks the requester again only about a new choice that the touched row opens', async () => {
    const { agent, started } = await pausedAtRequester(
      [pmWith([settled(columnAnswer()), provisionalAnswer()]), noFindings()],
      [columnAnswer(), provisionalAnswer()],
    )
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'choose', optionId: 'revise_rows', comment: '2 行目の扱いを相談したい' },
      }),
      'awaiting_human',
    )
    expect(isRequesterGate(result.gate)).toBe(true)
    const draft = (await agent.getRun(started.runId)).specDraft as SpecDraft
    const text = formatRequesterConfirmation(draft)
    expect(text).toContain(provisionalAnswer().proposal?.question)
    expect(text).not.toContain(columnAnswer().proposal?.question)
  })

  it('is not opened in a run without code findings, which keeps the gates it had', async () => {
    const { proposal, codeFindingIds: _c, ...answer } = provisionalAnswer()
    const withoutCode = {
      ...answer,
      proposal: proposal && {
        ...proposal,
        alternatives: proposal.alternatives.map(({ codeFindingIds: _k, ...alt }) => alt),
      },
    }
    const { agent } = setup(
      [intake(), { object: { ...pmResponseFor(csv()), assumptions: [withoutCode] } }, noFindings()],
      { onHumanGate: defer },
    )
    const started = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    expect(isRequesterGate(started.gate)).toBe(false)
    expect(started.gate.title).toBe('Spec 草案の確認')
  })

  it('does not settle provisional answers on an edit at a gate opened before the requester gate existed', async () => {
    const { agent, model, store, started, draft } = await pausedAtRequester([noFindings()])
    const run = await store.load(started.runId)
    if (!run?.gate) throw new Error('no gate')
    const oldGate = {
      ...run.gate,
      options: run.gate.options.map((o) => (o.id === 'revise_rows' ? { ...o, id: 'revise' } : o)),
    }
    await store.save(
      { ...run, version: run.version + 1, gate: oldGate },
      { expectedVersion: run.version },
    )
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'edit', patch: JSON.stringify(draft) },
      }),
      'awaiting_human',
    )
    expect(model.calls[3]?.prompt).not.toContain('changed_items')
    expect(isRequesterGate(result.gate)).toBe(true)
    const saved = await agent.getRun(started.runId)
    expect(saved.specDraft?.assumptions[0]?.needsConfirmation).toBe(true)
  })
})

describe('untouchedProvisionalIds', () => {
  const draft = (assumptions: Assumption[] = [columnAnswer(), provisionalAnswer()]): SpecDraft => ({
    ...requesterSpec(),
    assumptions,
  })

  it.each([
    ['a row number', '2 行目はほかの案で', ['A3']],
    ['a full-width row number', '２行目はほかの案で', ['A3']],
    ['no number', 'ほかの案にしてほしい', []],
    ['a number that is neither a row nor a choice', '3 行目はほかの案で', []],
    ['every number from the lowest to the highest', '1〜2 はほかの案で', []],
    ['a number that may be the choice of the same number', '1 行目はほかの案で', []],
  ])('reads %s', (_, comment, expected) => {
    expect(untouchedProvisionalIds(draft(), comment)).toEqual(expected)
  })

  it('treats a provisional answer without code findings as touched', () => {
    const { codeFindingIds: _k, proposal, ...answer } = columnAnswer()
    const unlinked: Assumption = {
      ...answer,
      ...(proposal && {
        proposal: {
          ...proposal,
          alternatives: proposal.alternatives.map(({ codeFindingIds: _a, ...alt }) => alt),
        },
      }),
    }
    expect(untouchedProvisionalIds(draft([unlinked, provisionalAnswer()]), '2 行目')).toEqual([])
  })
})
