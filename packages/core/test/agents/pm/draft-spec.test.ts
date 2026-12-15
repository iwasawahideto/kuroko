import { describe, expect, it } from 'vitest'
import { KurokoError, type Resolution, SpecDraft, type TriageResult } from '../../../src'
import { draftSpec, type PmInput } from '../../../src/agents/pm'
import {
  PM_MAX_OUTPUT_TOKENS,
  PM_MAX_SHORT_TEXT_LENGTH,
  PM_PROMPT_VERSION,
  PM_SYSTEM_PROMPT,
} from '../../../src/agents/pm/prompts'
import { pmOutputSchema } from '../../../src/agents/pm/schema'
import { type ResolutionProblem, resolutionProblem } from '../../../src/agents/pm/verify'
import { createFakeModel, type FakeModelResponse } from '../../../src/testing'
import { codeFindings, provisionalAnswer, requesterSpec, triageResult } from '../../fixtures'
import { createFakeClock, createFakeLogger } from '../../helpers'
import { pmInput, pmOutput } from './fixtures'

type Output = ReturnType<typeof pmOutput>

const respond = (patch: Partial<Output> = {}): FakeModelResponse => ({
  object: { ...pmOutput(), ...patch },
})

const run = async (responses: FakeModelResponse[], input: PmInput = pmInput()) => {
  const model = createFakeModel(responses)
  const logger = createFakeLogger()
  const outcome = await draftSpec(input, { model, logger, clock: createFakeClock() })
  return { model, logger, outcome }
}

const withSolution = (): TriageResult => ({
  ...triageResult(),
  facts: [
    ...triageResult().facts,
    {
      id: 'F3',
      statement: '顧客は Shift_JIS での出力を求めている',
      evidence: [{ quote: 'Shift_JISで出してほしい' }],
    },
  ],
  requestedSolutions: [{ id: 'S1', statement: 'Shift_JIS で出力する', evidenceIds: ['F3'] }],
})

describe('draftSpec: happy path', () => {
  it('returns a SpecDraft whose traceability is filled in by the pipeline', async () => {
    const { model, logger, outcome } = await run([respond()])
    expect(outcome.kind).toBe('drafted')
    if (outcome.kind !== 'drafted') return
    expect(SpecDraft.safeParse(outcome.draft).success).toBe(true)
    expect(outcome.draft).toMatchObject({
      schemaVersion: '1',
      specId: 'spec-run-1',
      version: 1,
      traceability: { feedbackIds: ['TCK-1042'], factIds: ['F1'] },
      prohibitions: [{ id: 'PH-1', statement: '既存の CSV の列名を変えない' }],
    })
    expect(outcome.draft).not.toHaveProperty('provenance')
    expect(outcome.draft).not.toHaveProperty('requestedSolutionDecisions')
    expect(outcome.meta).toEqual({
      promptVersion: PM_PROMPT_VERSION,
      modelCalls: 1,
      regenerated: false,
      modelId: 'fake-model',
    })
    expect(model.calls[0]).toMatchObject({
      system: PM_SYSTEM_PROMPT,
      schema: pmOutputSchema({ tickets: false, resolution: false }),
      temperature: 0,
      maxOutputTokens: PM_MAX_OUTPUT_TOKENS,
    })
    expect(logger.entries.at(-1)).toMatchObject({ level: 'info', msg: 'pm drafted a spec' })
  })

  it('does not let the model write provenance, traceability, specId or version', async () => {
    const { outcome } = await run([
      respond({
        provenance: {
          runId: 'evil',
          intakeVersion: 9,
          modelId: 'x',
          promptVersion: 'x',
          createdAt: 'x',
        },
        traceability: { feedbackIds: ['evil'], factIds: ['F9'] },
        specId: 'evil',
        version: 99,
        schemaVersion: '2',
      } as never),
    ])
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.draft).not.toHaveProperty('provenance')
    expect(outcome.draft).toMatchObject({
      schemaVersion: '1',
      specId: 'spec-run-1',
      version: 1,
      traceability: { feedbackIds: ['TCK-1042'], factIds: ['F1'] },
    })
  })

  it('collects traceability.factIds from every acceptance criterion without duplicates', async () => {
    const [ac] = pmOutput().acceptanceCriteria
    if (!ac) throw new Error('fixture')
    const { outcome } = await run([
      respond({
        acceptanceCriteria: [
          { ...ac, factIds: ['F2', 'F1'] },
          { ...ac, id: 'AC-2', factIds: ['F1'] },
        ],
      }),
    ])
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.draft.traceability.factIds).toEqual(['F2', 'F1'])
  })

  it('keeps warnings for the critic without regenerating', async () => {
    const { model, outcome } = await run([
      respond({ goals: [{ id: 'G1', statement: '請求書のPDFを一括で再発行できるようにする' }] }),
    ])
    expect(model.calls).toHaveLength(1)
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.issues.map((issue) => issue.code)).toEqual(['SCOPE_CREEP'])
  })
})

describe('draftSpec: schema violations', () => {
  it('repairs an empty outOfScope once through the schema', async () => {
    const { model, outcome } = await run([respond({ outOfScope: [] }), respond()])
    expect(outcome.kind).toBe('drafted')
    expect(model.calls).toHaveLength(2)
    expect(model.calls[1]?.prompt).toContain('outOfScope')
    expect(model.calls[1]?.prompt).toContain('did not pass validation')
  })

  it('fails with invalid_model_output when outOfScope stays empty', async () => {
    const { outcome } = await run([respond({ outOfScope: [] }), respond({ outOfScope: [] })])
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'invalid_model_output' })
  })

  it('rejects a problemStatement over 400 characters through the schema', async () => {
    const { outcome } = await run([
      respond({ problemStatement: 'あ'.repeat(401) }),
      respond({ problemStatement: 'あ'.repeat(401) }),
    ])
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'invalid_model_output' })
  })

  it('fails with model_unavailable when the model keeps failing', async () => {
    const unavailable = { error: new KurokoError('model_unavailable', 'rate limited') }
    const { outcome } = await run([unavailable, unavailable, unavailable, unavailable])
    expect(outcome).toMatchObject({
      kind: 'failed',
      reason: 'model_unavailable',
      meta: { modelCalls: 4 },
    })
  })
})

describe('draftSpec: checks after generation', () => {
  const [ac] = pmOutput().acceptanceCriteria
  if (!ac) throw new Error('fixture')

  it('regenerates once with the SpecLint errors when an AC is unverifiable', async () => {
    const { model, outcome } = await run([
      respond({ acceptanceCriteria: [{ ...ac, then: '使いやすくなる' }] }),
      respond(),
    ])
    expect(outcome).toMatchObject({ kind: 'drafted', meta: { regenerated: true, modelCalls: 2 } })
    const retry = model.calls[1]?.prompt ?? ''
    expect(retry).toContain('AC_UNVERIFIABLE at acceptanceCriteria.0.then')
    expect(retry).toContain('"then": "使いやすくなる"')
    expect(retry).toContain('failed these automated checks')
  })

  it('rejects the draft when the error remains after the regeneration', async () => {
    const vague = respond({ acceptanceCriteria: [{ ...ac, then: '使いやすくなる' }] })
    const { model, logger, outcome } = await run([vague, vague])
    expect(model.calls).toHaveLength(2)
    expect(outcome).toMatchObject({
      kind: 'rejected',
      issues: [expect.objectContaining({ code: 'AC_UNVERIFIABLE' })],
      meta: { regenerated: true, modelCalls: 2 },
    })
    expect(logger.entries.at(-1)).toMatchObject({ level: 'error' })
  })

  it('treats a metric target that is not in the feedback as blocking and asks for it instead', async () => {
    const invented = respond({
      acceptanceCriteria: [
        {
          ...ac,
          verification: 'metric',
          metric: { name: '手作業の修正回数', target: 50, window: '1週間' },
        },
      ],
    })
    const asked = respond({
      openQuestions: [
        ...pmOutput().openQuestions,
        { id: 'Q2', question: '手作業の修正回数の目標値はいくつか', blocking: false },
      ],
    })
    const { model, outcome } = await run([invented, asked])
    expect(model.calls[1]?.prompt).toContain('METRIC_UNSOURCED')
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.draft.acceptanceCriteria.every((c) => c.metric === undefined)).toBe(true)
    expect(outcome.draft.openQuestions.map((q) => q.id)).toEqual(['Q1', 'Q2'])
  })

  it('accepts a metric target that appears in the feedback', async () => {
    const { model, outcome } = await run([
      respond({
        acceptanceCriteria: [
          {
            ...ac,
            verification: 'metric',
            metric: { name: '手作業の修正回数', target: 3, window: '1週間' },
          },
        ],
      }),
    ])
    expect(model.calls).toHaveLength(1)
    expect(outcome.kind).toBe('drafted')
  })

  it('regenerates when "then" has a number with a unit that the feedback does not contain', async () => {
    const invented = respond({
      acceptanceCriteria: [{ ...ac, then: '日本語の列が2秒以内に表示される' }],
    })
    const { model, outcome } = await run([invented, respond()])
    expect(model.calls[1]?.prompt).toContain('NUMBER_UNSOURCED at acceptanceCriteria.0.then')
    expect(outcome).toMatchObject({ kind: 'drafted', meta: { regenerated: true } })
  })

  it('rejects numbers that stay unsourced in goals, constraints and the AC steps', async () => {
    const invented = respond({
      acceptanceCriteria: [{ ...ac, given: '1,000件のデータがある', when: '10 seconds 待つ' }],
      goals: [{ id: 'G1', statement: '毎月50件の修正をなくす' }],
      constraints: [{ id: 'C1', kind: 'technical', statement: '応答は500ms以内' }],
    })
    const { outcome } = await run([invented, invented])
    if (outcome.kind !== 'rejected') throw new Error(outcome.kind)
    expect(outcome.issues.filter((i) => i.code === 'NUMBER_UNSOURCED').map((i) => i.path)).toEqual([
      ['acceptanceCriteria', 0, 'given'],
      ['acceptanceCriteria', 0, 'when'],
      ['goals', 0, 'statement'],
      ['constraints', 0, 'statement'],
    ])
  })

  it('rejects unsourced numbers in the statement and reason of prohibitions', async () => {
    const invented = respond({
      prohibitions: [
        {
          id: 'PH-1',
          statement: '応答時間を300ms以上にしない',
          reason: '利用者の1割が待てないため',
        },
      ],
    })
    const { outcome } = await run([invented, invented])
    if (outcome.kind !== 'rejected') throw new Error(outcome.kind)
    expect(outcome.issues.filter((i) => i.code === 'NUMBER_UNSOURCED').map((i) => i.path)).toEqual([
      ['prohibitions', 0, 'statement'],
    ])
    const percent = respond({
      prohibitions: [{ id: 'PH-1', statement: '既存の列を消さない', reason: '利用者の10%が使う' }],
    })
    const second = await run([percent, percent])
    if (second.outcome.kind !== 'rejected') throw new Error(second.outcome.kind)
    expect(second.outcome.issues.map((i) => [i.code, i.path])).toEqual([
      ['NUMBER_UNSOURCED', ['prohibitions', 0, 'reason']],
    ])
  })

  it('accepts numbers with a unit that appear in the feedback and numbers without a unit', async () => {
    const { model, outcome } = await run([
      respond({
        acceptanceCriteria: [{ ...ac, then: '週3回の手作業がなくなり、AC 2 の列も表示される' }],
      }),
    ])
    expect(model.calls).toHaveLength(1)
    expect(outcome.kind).toBe('drafted')
  })

  it('checks the decision table and the scenarios, and traces the code findings they cite', async () => {
    const tabled = (after: string, who: string): FakeModelResponse =>
      respond({
        decisionTable: [
          {
            id: 'DT-1',
            conditions: [{ codeFindingId: 'K1', value: "'shift_jis'" }],
            current: 'Shift_JIS で書き出す',
            changed: false,
          },
          {
            id: 'DT-2',
            conditions: [{ codeFindingId: 'K1', value: "'utf-8'" }],
            current: 'BOM なしの UTF-8 で書き出す',
            changed: true,
            after,
          },
        ],
        scenarios: [
          {
            id: 'SC-1',
            who,
            situation: 'CSV を Excel で開く',
            now: '日本語が文字化けする',
            after: '日本語がそのまま読める',
            decisionRowIds: ['DT-2'],
          },
          {
            id: 'SC-2',
            who: '経理担当者',
            situation: 'CSV を会計ソフトに取り込む',
            now: 'そのまま取り込める',
            decisionRowIds: ['DT-1'],
          },
        ],
        acceptanceCriteria: [{ ...ac, decisionRowIds: ['DT-2', 'DT-1'] }],
      })
    const input = { ...pmInput(), codeFindings: codeFindings() }
    const bad = tabled('5秒以内に BOM 付きで書き出す', 'あ'.repeat(PM_MAX_SHORT_TEXT_LENGTH + 1))
    const rejected = await run([bad, bad], input)
    if (rejected.outcome.kind !== 'rejected') throw new Error(rejected.outcome.kind)
    expect(rejected.outcome.issues.map((i) => [i.code, i.path])).toEqual([
      ['TEXT_TOO_LONG', ['scenarios', 0, 'who']],
      ['NUMBER_UNSOURCED', ['decisionTable', 1, 'after']],
    ])
    const { outcome } = await run([tabled('BOM 付きの UTF-8 で書き出す', '経理担当者')], input)
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.draft.traceability.codeFindingIds).toEqual(['K1'])
  })

  it('checks the texts of provisional answers, and traces the code findings their efforts rest on', async () => {
    const { decisionTable, scenarios } = requesterSpec()
    const answer = provisionalAnswer()
    const proposal = answer.proposal
    if (!proposal) throw new Error('fixture')
    const provisional = (effort: string, question: string, alternativeIds: string[]) =>
      respond({
        decisionTable,
        scenarios,
        acceptanceCriteria: [{ ...ac, decisionRowIds: ['DT-2', 'DT-1'] }],
        assumptions: [
          {
            ...answer,
            codeFindingIds: [],
            proposal: {
              ...proposal,
              question,
              effort,
              alternatives: proposal.alternatives.map((alt) => ({
                ...alt,
                codeFindingIds: alternativeIds,
              })),
            },
          },
        ],
      })
    const input = { ...pmInput(), codeFindings: codeFindings() }
    const bad = provisional('5日で作れる', `7日以内に${'あ'.repeat(PM_MAX_SHORT_TEXT_LENGTH)}`, [
      'K9',
    ])
    const rejected = await run([bad, bad], input)
    if (rejected.outcome.kind !== 'rejected') throw new Error(rejected.outcome.kind)
    expect(rejected.outcome.issues.map((i) => [i.code, i.path])).toEqual([
      [
        'CODE_FINDING_UNKNOWN',
        ['assumptions', 0, 'proposal', 'alternatives', 0, 'codeFindingIds', 0],
      ],
      ['TEXT_TOO_LONG', ['assumptions', 0, 'proposal', 'question']],
      ['NUMBER_UNSOURCED', ['assumptions', 0, 'proposal', 'question']],
      ['NUMBER_UNSOURCED', ['assumptions', 0, 'proposal', 'effort']],
    ])
    const { outcome } = await run(
      [provisional('今の書き出しのまま', '変えますか？', ['K1'])],
      input,
    )
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.draft.assumptions[0]?.proposal?.alternatives[0]?.codeFindingIds).toEqual(['K1'])
    expect(outcome.draft.traceability.codeFindingIds).toEqual(['K1'])
  })

  it('rejects a draft whose AC references a fact that does not exist', async () => {
    const ghost = respond({ acceptanceCriteria: [{ ...ac, factIds: ['F9'] }] })
    const { outcome } = await run([ghost, ghost])
    expect(outcome).toMatchObject({
      kind: 'rejected',
      issues: [expect.objectContaining({ code: 'AC_NO_TRACE' })],
    })
  })

  it('accepts a light draft with one priority rule and without the optional lists', async () => {
    const {
      constraints: _constraints,
      prohibitions: _prohibitions,
      affectedAreas: _affectedAreas,
      risks: _risks,
      dependencies: _dependencies,
      testPlan: _testPlan,
      ...light
    } = pmOutput()
    const { model, outcome } = await run([
      { object: { ...light, priorityRules: pmOutput().priorityRules.slice(0, 1) } },
    ])
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(model.calls).toHaveLength(1)
    expect(outcome.draft).toMatchObject({
      priorityRules: [{ id: 'PR-1' }],
      constraints: [],
      affectedAreas: [],
      risks: [],
      dependencies: [],
      testPlan: [],
    })
    expect(outcome.draft.prohibitions).toBeUndefined()
  })

  it('repairs a draft without any priority rule', async () => {
    const none = respond({ priorityRules: [] })
    const { model, outcome } = await run([none, respond()])
    expect(model.calls[1]?.prompt).toContain('did not pass validation')
    expect(outcome.kind).toBe('drafted')
  })

  it('requires short text fields', async () => {
    const long = respond({
      goals: [{ id: 'G1', statement: 'あ'.repeat(PM_MAX_SHORT_TEXT_LENGTH + 1) }],
    })
    const { outcome } = await run([long, long])
    expect(outcome).toMatchObject({
      kind: 'rejected',
      issues: [expect.objectContaining({ code: 'TEXT_TOO_LONG', path: ['goals', 0, 'statement'] })],
    })
  })

  it('requires short prohibitions, and accepts a draft without them or without a reason', async () => {
    const long = 'あ'.repeat(PM_MAX_SHORT_TEXT_LENGTH + 1)
    const tooLong = respond({
      prohibitions: [{ id: 'PH-1', statement: long, reason: long }],
    })
    const { outcome } = await run([tooLong, tooLong])
    if (outcome.kind !== 'rejected') throw new Error(outcome.kind)
    expect(outcome.issues.map((i) => [i.code, i.path])).toEqual([
      ['TEXT_TOO_LONG', ['prohibitions', 0, 'statement']],
      ['TEXT_TOO_LONG', ['prohibitions', 0, 'reason']],
    ])
    const { prohibitions: _prohibitions, ...without } = pmOutput()
    const omitted = await run([{ object: without }])
    if (omitted.outcome.kind !== 'drafted') throw new Error(omitted.outcome.kind)
    expect(omitted.outcome.draft.prohibitions).toBeUndefined()
    const noReason = await run([
      respond({ prohibitions: [{ id: 'PH-1', statement: '既存の CSV の列名を変えない' }] }),
    ])
    if (noReason.outcome.kind !== 'drafted') throw new Error(noReason.outcome.kind)
    expect(noReason.outcome.draft.prohibitions).toEqual([
      { id: 'PH-1', statement: '既存の CSV の列名を変えない' },
    ])
  })

  it('requires short handoffs', async () => {
    const long = 'あ'.repeat(PM_MAX_SHORT_TEXT_LENGTH + 1)
    const tooLong = respond({ handoffs: [{ id: 'HO-1', statement: long, owner: long }] })
    const { outcome } = await run([tooLong, tooLong])
    if (outcome.kind !== 'rejected') throw new Error(outcome.kind)
    expect(outcome.issues.map((i) => [i.code, i.path])).toEqual([
      ['TEXT_TOO_LONG', ['handoffs', 0, 'statement']],
      ['TEXT_TOO_LONG', ['handoffs', 0, 'owner']],
    ])
  })

  it('returns a resolution that cites the tickets apart from the output, only on a first draft', async () => {
    const resolution = { kind: 'duplicate', statement: 'TKT-7 と同じ依頼', ticketIds: ['TKT-7'] }
    const tickets = [{ id: 'TKT-7', title: 'CSV が文字化けする' }]
    const relatedTickets = [{ ticketId: 'TKT-7', relation: 'duplicate', reason: '同じ文字化け' }]
    const first = await run(
      [{ object: { ...pmOutput(), relatedTickets, resolution } }],
      pmInput({ tickets }),
    )
    if (first.outcome.kind !== 'drafted') throw new Error(first.outcome.kind)
    expect(first.outcome.resolution).toEqual(resolution)
    expect(first.outcome.output).not.toHaveProperty('resolution')
    expect(first.outcome.meta).not.toHaveProperty('droppedResolution')

    const unknown = await run(
      [
        {
          object: {
            ...pmOutput(),
            relatedTickets,
            resolution: { ...resolution, ticketIds: ['TKT-9'] },
          },
        },
      ],
      pmInput({ tickets }),
    )
    if (unknown.outcome.kind !== 'drafted') throw new Error(unknown.outcome.kind)
    expect(unknown.outcome).not.toHaveProperty('resolution')
    expect(unknown.outcome.meta.droppedResolution).toEqual({
      reason: 'unknown_reference',
      resolution: { ...resolution, ticketIds: ['TKT-9'] },
    })
    expect(unknown.logger.entries).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        msg: 'pm resolution dropped',
        fields: expect.objectContaining({
          reason: 'unknown_reference',
          resolution: { ...resolution, ticketIds: ['TKT-9'] },
        }),
      }),
    )

    const revised = await run(
      [{ object: { ...pmOutput(), resolution } }],
      pmInput({ tickets, revision: { previous: pmOutput(), findings: [] } }),
    )
    if (revised.outcome.kind !== 'drafted') throw new Error(revised.outcome.kind)
    expect(revised.outcome).not.toHaveProperty('resolution')
    expect(revised.outcome.meta).not.toHaveProperty('droppedResolution')
    expect(revised.model.calls[0]?.prompt).not.toContain('fill resolution')

    const withoutData = await run([{ object: { ...pmOutput(), resolution } }])
    if (withoutData.outcome.kind !== 'drafted') throw new Error(withoutData.outcome.kind)
    expect(withoutData.outcome).not.toHaveProperty('resolution')
    expect(withoutData.model.calls[0]?.schema).toBe(
      pmOutputSchema({ tickets: false, resolution: false }),
    )
    expect(first.model.calls[0]?.schema).toBe(pmOutputSchema({ tickets: true, resolution: true }))
    expect(revised.model.calls[0]?.schema).toBe(
      pmOutputSchema({ tickets: true, resolution: false }),
    )
    const withCode = await run(
      [{ object: pmOutput() }, { object: pmOutput() }],
      pmInput({ codeFindings: codeFindings() }),
    )
    expect(withCode.model.calls[0]?.prompt).toContain('fill resolution')
    expect(withCode.model.calls[0]?.schema).toBe(
      pmOutputSchema({ tickets: false, resolution: true }),
    )
  })

  it('keeps the resolution in the previous draft when the first draft is regenerated', async () => {
    const resolution = { kind: 'duplicate', statement: 'TKT-7 と同じ依頼', ticketIds: ['TKT-7'] }
    const relatedTickets = [{ ticketId: 'TKT-7', relation: 'duplicate', reason: '同じ文字化け' }]
    const unmarked = {
      ...pmOutput(),
      relatedTickets,
      resolution,
      assumptions: [{ ...pmOutput().assumptions[0], needsConfirmation: false }],
    }
    const { model, outcome } = await run(
      [{ object: unmarked }, { object: { ...pmOutput(), relatedTickets, resolution } }],
      pmInput({ tickets: [{ id: 'TKT-7', title: 'CSV が文字化けする' }] }),
    )
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.meta.regenerated).toBe(true)
    expect(outcome.resolution).toEqual(resolution)
    expect(model.calls[1]?.prompt).toContain('TKT-7 と同じ依頼')
    expect(model.calls[1]?.schema).toBe(pmOutputSchema({ tickets: true, resolution: true }))
  })

  it.each<[Resolution, ResolutionProblem | undefined]>([
    [{ kind: 'duplicate', statement: '同じ依頼', ticketIds: ['TKT-7'] }, undefined],
    [
      { kind: 'no_change_needed', statement: '設定で変えられる', codeFindingIds: ['K1'] },
      undefined,
    ],
    [{ kind: 'duplicate', statement: '同じ依頼', ticketIds: ['TKT-9'] }, 'unknown_reference'],
    [
      { kind: 'no_change_needed', statement: '設定で変えられる', codeFindingIds: ['K9'] },
      'unknown_reference',
    ],
    [{ kind: 'no_change_needed', statement: '設定で変えられる' }, 'no_reference'],
    [{ kind: 'no_change_needed', statement: ' \n ', codeFindingIds: ['K1'] }, 'empty_statement'],
    [{ kind: 'duplicate', statement: '同じ依頼', ticketIds: ['TKT-8'] }, 'duplicate_mismatch'],
    [
      { kind: 'duplicate', statement: '同じ依頼', ticketIds: ['TKT-7', 'TKT-8'] },
      'duplicate_mismatch',
    ],
    [{ kind: 'in_progress', statement: '進行中', ticketIds: ['TKT-8'] }, undefined],
    [{ kind: 'in_progress', statement: '進行中', codeFindingIds: ['K1'] }, 'no_ticket'],
    [
      {
        kind: 'duplicate',
        statement: 'あ'.repeat(PM_MAX_SHORT_TEXT_LENGTH + 1),
        ticketIds: ['TKT-7'],
      },
      'text_too_long',
    ],
  ])('judges whether the resolution %j can be asked: %s', (resolution, problem) => {
    expect(
      resolutionProblem(resolution, {
        tickets: [{ id: 'TKT-7' }, { id: 'TKT-8' }],
        codeFindings: [{ id: 'K1' }],
        relatedTickets: [
          { ticketId: 'TKT-7', relation: 'duplicate' },
          { ticketId: 'TKT-8', relation: 'related' },
        ],
      }),
    ).toBe(problem)
  })

  it('rejects an inferred assumption that does not ask for confirmation', async () => {
    const unmarked = respond({
      assumptions: [{ ...pmOutput().assumptions[0], needsConfirmation: false } as never],
    })
    const { outcome } = await run([unmarked, unmarked])
    expect(outcome).toMatchObject({
      kind: 'rejected',
      issues: [expect.objectContaining({ code: 'ASSUMPTION_UNMARKED' })],
    })
  })
})

describe('draftSpec: requested solutions', () => {
  const input = () => pmInput({ triage: withSolution() })

  it('requires an adoption decision for every requested solution', async () => {
    const { model, outcome } = await run([respond(), respond()], input())
    expect(model.calls[1]?.prompt).toContain('SOLUTION_DECISION_MISSING')
    expect(outcome).toMatchObject({
      kind: 'rejected',
      issues: [expect.objectContaining({ code: 'SOLUTION_DECISION_MISSING' })],
    })
  })

  it('accepts a rejected solution whose reason is an outOfScope item', async () => {
    const { outcome } = await run(
      [
        respond({
          outOfScope: [
            ...pmOutput().outOfScope,
            {
              id: 'OOS-2',
              statement: 'Shift_JIS での出力',
              reason: '文字化けの解消は UTF-8 のままでも達成できる',
            },
          ],
          requestedSolutionDecisions: [{ solutionId: 'S1', adopted: false, rationaleId: 'OOS-2' }],
        }),
      ],
      input(),
    )
    if (outcome.kind !== 'drafted') throw new Error(outcome.kind)
    expect(outcome.output.requestedSolutionDecisions).toEqual([
      { solutionId: 'S1', adopted: false, rationaleId: 'OOS-2' },
    ])
    expect(outcome.draft.outOfScope.map((o) => o.id)).toContain('OOS-2')
  })

  it('accepts an adopted solution whose reason is a priority rule', async () => {
    const { outcome } = await run(
      [
        respond({
          requestedSolutionDecisions: [{ solutionId: 'S1', adopted: true, rationaleId: 'PR-1' }],
        }),
      ],
      input(),
    )
    expect(outcome.kind).toBe('drafted')
  })

  it.each([
    [{ solutionId: 'S1', adopted: false, rationaleId: 'PR-1' }, 'outOfScope id'],
    [{ solutionId: 'S1', adopted: true, rationaleId: 'G1' }, 'priorityRules or outOfScope id'],
    [{ solutionId: 'S9', adopted: false, rationaleId: 'OOS-1' }, 'S9 is not a requested solution'],
  ])('flags an invalid decision %o: %s', async (decision, message) => {
    const bad = respond({ requestedSolutionDecisions: [decision] })
    const { outcome } = await run([bad, bad], input())
    expect(outcome.kind).toBe('rejected')
    if (outcome.kind !== 'rejected') return
    expect(outcome.issues.map((issue) => issue.message).join('\n')).toContain(message)
  })

  it('flags duplicate decisions for one solution', async () => {
    const decision = { solutionId: 'S1', adopted: true, rationaleId: 'PR-1' }
    const twice = respond({ requestedSolutionDecisions: [decision, decision] })
    const { outcome } = await run([twice, twice], input())
    expect(outcome).toMatchObject({
      kind: 'rejected',
      issues: [
        expect.objectContaining({
          code: 'SOLUTION_DECISION_INVALID',
          message: expect.stringContaining('2 decisions'),
        }),
      ],
    })
  })
})

describe('draftSpec: revisions', () => {
  it('sends the previous draft, the critique and the human decisions', async () => {
    const { model, outcome } = await run(
      [respond()],
      pmInput({
        revision: {
          previous: pmOutput(),
          findings: [
            {
              id: 'CR1',
              aspect: 'missing',
              severity: 'medium',
              message: '空のCSVの扱いがない',
              targetIds: ['AC-1'],
            },
          ],
        },
        decisions: [
          {
            gateId: 'gate-1',
            gateKind: 'decision',
            decision: {
              schemaVersion: '1',
              type: 'answer',
              text: 'Mac 版も対象',
              decidedBy: 'pm-1',
            },
            decidedAt: '2026-12-15T00:00:00.000Z',
            auto: false,
          },
        ],
      }),
    )
    expect(outcome.kind).toBe('drafted')
    const prompt = model.calls[0]?.prompt ?? ''
    expect(prompt).toContain('Your previous draft is below')
    expect(prompt).toContain('空のCSVの扱いがない')
    expect(prompt).toContain('Mac 版も対象')
    expect(prompt).not.toContain('pm-1')
    expect(prompt).not.toContain('CR1')
  })

  it('regenerates a revision that rewrites an assumption the requester settled', async () => {
    const [assumption] = pmOutput().assumptions
    if (!assumption) throw new Error('fixture')
    const kept = {
      ...assumption,
      source: 'stated_by_stakeholder' as const,
      needsConfirmation: false,
    }
    const previous = { ...pmOutput(), assumptions: [kept] }
    const { model, outcome } = await run(
      [
        respond({ assumptions: [{ ...kept, statement: '利用者は Mac 版 Excel を使っている' }] }),
        respond({ assumptions: [kept] }),
      ],
      pmInput({ settledAssumptionIds: ['A1'], revision: { previous, findings: [] } }),
    )
    expect(outcome).toMatchObject({ kind: 'drafted', meta: { regenerated: true, modelCalls: 2 } })
    expect(model.calls[0]?.prompt).toContain('The requester has settled the assumptions below')
    const retry = model.calls[1]?.prompt ?? ''
    expect(retry).toContain('SETTLED_ASSUMPTION_CHANGED at assumptions.0')
    expect(retry).toContain('The requester has settled the assumptions below')
  })

  it('does not hold an assumption that the requester has not settled', async () => {
    const { model, outcome } = await run(
      [respond({ assumptions: [] })],
      pmInput({ settledAssumptionIds: ['A1'], revision: { previous: pmOutput(), findings: [] } }),
    )
    expect(outcome).toMatchObject({ kind: 'drafted', meta: { regenerated: false } })
    expect(model.calls[0]?.prompt).not.toContain('settled_assumptions')
  })

  it('keeps the critique in the regeneration prompt after a failed check', async () => {
    const [ac] = pmOutput().acceptanceCriteria
    if (!ac) throw new Error('fixture')
    const { model } = await run(
      [respond({ acceptanceCriteria: [{ ...ac, then: '速くなる' }] }), respond()],
      pmInput({
        revision: {
          previous: pmOutput(),
          findings: [
            {
              id: 'CR1',
              aspect: 'contradiction',
              severity: 'high',
              message: 'AC同士が矛盾',
              targetIds: [],
            },
          ],
        },
      }),
    )
    const retry = model.calls[1]?.prompt ?? ''
    expect(retry).toContain('AC同士が矛盾')
    expect(retry).toContain('AC_UNVERIFIABLE')
    expect(retry).toContain('"then": "速くなる"')
  })
})

describe('draftSpec: abort', () => {
  it('stops before calling the model when the signal is already aborted', async () => {
    const model = createFakeModel([respond()])
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    await expect(draftSpec(pmInput(), { model, abortSignal: controller.signal })).rejects.toThrow(
      'stop',
    )
    expect(model.calls).toHaveLength(0)
  })
})
