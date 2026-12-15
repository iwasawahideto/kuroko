import { describe, expect, it, vi } from 'vitest'
import {
  type CodeFindingInit,
  type CodeResearchPort,
  KurokoError,
  type ReqPmConfig,
  type RunResult,
  RunSnapshot,
  type RunStore,
  validateSpec,
} from '../../src'
import { inMemoryStore } from '../../src/adapters/memory'
import type { FakeModelResponse } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { codeFindings } from '../fixtures'
import { noFindings, pmResponseFor, setup } from './helpers'

const csv = () => sample('synthetic-01')
const intakeOf = (id: string): FakeModelResponse => ({ object: sample(id).modelResponse })
const defer = async () => undefined

const keepAc = (codeFindingIds: string[]) => ({
  id: 'AC-9',
  given: 'Shift_JIS を選んでいる組織',
  when: 'CSV を書き出す',
  then: '今どおり Shift_JIS で書き出される',
  verification: 'automated_test',
  factIds: ['F1'],
  codeFindingIds,
  decisionRowIds: ['DT-1'],
})

const decisionTable = (findings: readonly CodeFindingInit[] = codeFindings()) =>
  (findings[0]?.values ?? []).map((value, i) => ({
    id: `DT-${i + 1}`,
    conditions: [{ codeFindingId: 'K1', value: value.value }],
    current: `今の結果 ${i + 1}`,
    changed: false,
  }))

const scenarios = [
  {
    id: 'SC-1',
    who: '経理担当',
    situation: 'CSV を書き出す',
    now: '今と同じ',
    decisionRowIds: ['DT-1'],
  },
]

const pmCiting = (
  codeFindingIds: string[],
  findings?: CodeFindingInit[],
  response = pmResponseFor(csv()),
): FakeModelResponse => {
  const { acceptanceCriteria } = response as { acceptanceCriteria: unknown[] }
  return {
    object: {
      ...response,
      decisionTable: decisionTable(findings),
      scenarios,
      acceptanceCriteria: [...acceptanceCriteria, keepAc(codeFindingIds)],
    },
  }
}

const pm = (): FakeModelResponse => ({ object: pmResponseFor(csv()) })

const expectStatus = <S extends RunResult['status']>(result: RunResult, status: S) => {
  expect(result.status).toBe(status)
  if (result.status !== status) throw new Error(JSON.stringify(result))
  return result as Extract<RunResult, { status: S }>
}

const researching = (findings: CodeFindingInit[] = codeFindings()) =>
  vi.fn<CodeResearchPort['research']>(async () => findings)

describe('start(): code findings passed in', () => {
  it('sends them to the PM and the critic, and keeps their references in the spec', async () => {
    const { agent, model } = setup([intakeOf('synthetic-01'), pmCiting(['K1']), noFindings()])
    const result = expectStatus(
      await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
      'completed',
    )
    const [, pmCall, criticCall] = model.calls
    for (const call of [pmCall, criticCall]) {
      expect(call?.prompt).toMatch(/<code_findings_[0-9a-f]{12}>/)
      expect(call?.prompt).toContain("org.csvEncoding === 'shift_jis'")
      expect(call?.prompt).toContain('列の並びは文字化けに関係しない')
    }
    expect(result.spec.acceptanceCriteria.at(-1)?.codeFindingIds).toEqual(['K1'])
    expect(result.spec.traceability).toEqual({
      feedbackIds: ['SYN-001'],
      factIds: ['F1'],
      codeFindingIds: ['K1'],
    })
    expect(validateSpec(result.spec).ok).toBe(true)

    const run = await agent.getRun(result.runId)
    expect(RunSnapshot.safeParse(run).success).toBe(true)
    expect(run.codeFindings?.map((f) => [f.id, f.relevance, f.alsoUsedAt.length])).toEqual([
      ['K1', 'relevant', 1],
      ['K2', 'context', 0],
    ])
    expect(run.events[0]?.payload).toEqual({ sourceKind: 'support_ticket', codeFindings: 2 })
  })

  it('accepts numbers that appear only in the code findings', async () => {
    const findings = codeFindings()
    const [k1] = findings
    if (!k1) throw new Error('fixture')
    k1.values = [{ value: '30', result: '30日を過ぎた書き出しは消す' }]
    const ac = { ...keepAc(['K1']), then: '30日を過ぎた書き出しは今どおり消える' }
    const response = pmResponseFor(csv()) as { acceptanceCriteria: unknown[] }
    const { agent } = setup([
      intakeOf('synthetic-01'),
      {
        object: {
          ...response,
          decisionTable: decisionTable(findings),
          scenarios,
          acceptanceCriteria: [...response.acceptanceCriteria, ac],
        },
      },
      noFindings(),
    ])
    const result = await agent.start({ feedback: csv().feedback, codeFindings: findings })
    expect(result.status).toBe('completed')
  })

  it('keeps the prompts, the snapshot and the events as before when no code findings are passed', async () => {
    const without = setup([intakeOf('synthetic-01'), pm(), noFindings()])
    const result = expectStatus(
      await without.agent.start({ feedback: csv().feedback }),
      'completed',
    )
    const run = await without.agent.getRun(result.runId)
    expect(run).not.toHaveProperty('codeFindings')
    expect(run.events[0]?.payload).toEqual({ sourceKind: 'support_ticket' })
    expect(result.spec.traceability).not.toHaveProperty('codeFindingIds')
    for (const call of without.model.calls) expect(call.prompt).not.toContain('code_findings')

    const empty = setup([intakeOf('synthetic-01'), pm(), noFindings()])
    await empty.agent.start({ feedback: csv().feedback, codeFindings: [] })
    expect(empty.model.calls.map((c) => [c.system, c.prompt])).toEqual(
      without.model.calls.map((c) => [c.system, c.prompt]),
    )
  })

  it('regenerates once when the draft cites a code finding that does not exist', async () => {
    const { agent, model } = setup([
      intakeOf('synthetic-01'),
      pmCiting(['K9']),
      pmCiting(['K1']),
      noFindings(),
    ])
    const result = await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() })
    expect(result.status).toBe('completed')
    expect(model.calls[2]?.prompt).toContain(
      'CODE_FINDING_UNKNOWN at acceptanceCriteria.1.codeFindingIds.0: code finding "K9" does not exist in the code findings',
    )
  })

  it('regenerates once when the draft has no decision table for the relevant code findings', async () => {
    const { agent, model } = setup([intakeOf('synthetic-01'), pm(), pmCiting(['K1']), noFindings()])
    const result = expectStatus(
      await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
      'completed',
    )
    expect(model.calls[2]?.prompt).toContain(
      'DECISION_TABLE_MISSING at decisionTable: the code findings K1 are relevant, but the spec has no decision table',
    )
    expect(result.spec.decisionTable?.map((row) => row.id)).toEqual(['DT-1', 'DT-2'])
    expect(result.spec.acceptanceCriteria.at(-1)?.decisionRowIds).toEqual(['DT-1'])
  })

  it.each([
    ['cites an unknown id', codeFindings()],
    ['cites any id while no code findings were passed', undefined],
  ])('fails when the draft still %s after the regeneration', async (_, findings) => {
    const { agent } = setup([intakeOf('synthetic-01'), pmCiting(['K9']), pmCiting(['K9'])])
    const result = await agent.start({
      feedback: csv().feedback,
      ...(findings && { codeFindings: findings }),
    })
    expect(result).toMatchObject({
      status: 'failed',
      reason: 'invalid_model_output',
      detail: expect.stringContaining('CODE_FINDING_UNKNOWN'),
    })
  })

  it('throws invalid_input for malformed code findings without creating a run', async () => {
    const store = inMemoryStore()
    const { agent, model } = setup([], { store })
    const bad = [
      { ...codeFindings()[0], id: 'F1' },
      { ...codeFindings()[1], contextReason: undefined },
    ] as CodeFindingInit[]
    const error = await agent
      .start({ feedback: csv().feedback, codeFindings: bad })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(KurokoError)
    expect(error).toMatchObject({ code: 'invalid_input' })
    expect((error as Error).message).toContain('0.id: must be K followed by digits')
    expect((error as Error).message).toContain('1.contextReason')
    expect(model.calls).toHaveLength(0)
    expect(await store.list()).toEqual([])
  })
})

describe('start(): the code research port', () => {
  it('researches once after intake and before the ticket search, and the spec cites the findings', async () => {
    const research = researching()
    const { agent, model } = setup([intakeOf('synthetic-01'), pmCiting(['K1']), noFindings()], {
      codeResearch: { research },
      ticketSearch: { search: async () => [] },
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')

    expect(research).toHaveBeenCalledTimes(1)
    const [query] = research.mock.calls[0] ?? []
    expect(Object.keys(query ?? {}).sort()).toEqual(['runId', 'triage'])
    expect(query?.runId).toBe(result.runId)
    expect(query?.triage.facts.map((fact) => fact.id)).toEqual(['F1', 'F2', 'F3'])
    for (const call of model.calls.slice(1)) {
      expect(call.prompt).toContain("org.csvEncoding === 'shift_jis'")
    }
    expect(result.spec.traceability.codeFindingIds).toEqual(['K1'])

    const run = await agent.getRun(result.runId)
    expect(RunSnapshot.safeParse(run).success).toBe(true)
    expect(run.codeFindings?.map((f) => f.id)).toEqual(['K1', 'K2'])
    expect(run.events[0]?.payload).toEqual({ sourceKind: 'support_ticket' })
    expect(
      run.events.filter((e) => e.type === 'stage_started').map((e) => e.payload.stage),
    ).toEqual(['intake', 'code_research', 'ticket_search', 'pm', 'critic'])
    expect(
      run.events.find((e) => e.type === 'stage_completed' && e.payload.stage === 'code_research')
        ?.payload,
    ).toEqual({ stage: 'code_research', codeFindings: 2 })
  })

  it.each([
    ['code findings', codeFindings(), pmCiting(['K1'])],
    ['an empty list', [], pm()],
  ])('does not research when start() is given %s', async (_, findings, response) => {
    const research = researching()
    const { agent } = setup([intakeOf('synthetic-01'), response, noFindings()], {
      codeResearch: { research },
    })
    const result = await agent.start({ feedback: csv().feedback, codeFindings: findings })
    expect(result.status).toBe('completed')
    expect(research).not.toHaveBeenCalled()
  })

  it('drafts as a run without code findings when the port returns none', async () => {
    const without = setup([intakeOf('synthetic-01'), pm(), noFindings()])
    await without.agent.start({ feedback: csv().feedback })
    const empty = setup([intakeOf('synthetic-01'), pm(), noFindings()], {
      codeResearch: { research: researching([]) },
    })
    const result = expectStatus(await empty.agent.start({ feedback: csv().feedback }), 'completed')
    expect(empty.model.calls.map((c) => [c.system, c.prompt])).toEqual(
      without.model.calls.map((c) => [c.system, c.prompt]),
    )
    expect((await empty.agent.getRun(result.runId)).codeFindings).toEqual([])
  })

  it.each([
    [
      'throws model_unavailable',
      () => Promise.reject(new KurokoError('model_unavailable', 'busy')),
      'model_unavailable',
    ],
    [
      'throws invalid_model_output',
      () => Promise.reject(new KurokoError('invalid_model_output', 'bad')),
      'invalid_model_output',
    ],
    [
      'returns invalid code findings',
      async () => [{ ...codeFindings()[0], id: 'F1' }] as CodeFindingInit[],
      'invalid_model_output',
    ],
  ])('fails the run without drafting when the port %s', async (_, research, reason) => {
    const search = vi.fn(async () => [])
    const { agent, model } = setup([intakeOf('synthetic-01')], {
      codeResearch: { research },
      ticketSearch: { search },
    })
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason })
    expect(model.calls).toHaveLength(1)
    expect(search).not.toHaveBeenCalled()
    expect((await agent.getRun(result.runId)).codeFindings).toBeUndefined()
  })

  it.each([
    ['an error', new Error('boom')],
    ['a KurokoError of another code', new KurokoError('invalid_input', 'no repository')],
  ])('throws %s from the port as it is', async (_, error) => {
    const { agent, store } = setup([intakeOf('synthetic-01')], {
      codeResearch: { research: () => Promise.reject(error) },
    })
    await expect(agent.start({ feedback: csv().feedback })).rejects.toBe(error)
    const [run] = await store.list()
    expect(run?.status).toBe('drafting')
  })

  it('passes a copy of the triage, so the port cannot change the run', async () => {
    const research = vi.fn<CodeResearchPort['research']>(async ({ triage }) => {
      triage.facts.length = 0
      return codeFindings()
    })
    const { agent } = setup([intakeOf('synthetic-01'), pmCiting(['K1']), noFindings()], {
      codeResearch: { research },
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    const run = await agent.getRun(result.runId)
    expect(run.triage?.facts.map((fact) => fact.id)).toEqual(['F1', 'F2', 'F3'])
  })

  it('researches only after the new intake when the first intake asks for missing information', async () => {
    const original = sample('synthetic-04').feedback
    const research = researching()
    const { agent } = setup(
      [intakeOf('synthetic-04'), intakeOf('synthetic-01'), pmCiting(['K1']), noFindings()],
      { codeResearch: { research }, onHumanGate: defer },
    )
    const started = expectStatus(await agent.start({ feedback: original }), 'awaiting_human')
    expect(research).not.toHaveBeenCalled()
    expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'answer', text: csv().feedback.text },
        feedback: original,
      }),
      'completed',
    )
    expect(research).toHaveBeenCalledTimes(1)
  })

  it('stops with the abort reason when aborted during the research', async () => {
    const controller = new AbortController()
    const research = vi.fn<CodeResearchPort['research']>(async ({ signal }) => {
      controller.abort(new Error('stopped'))
      signal?.throwIfAborted()
      return []
    })
    const { agent } = setup([intakeOf('synthetic-01')], { codeResearch: { research } })
    await expect(
      agent.start({ feedback: csv().feedback, signal: controller.signal }),
    ).rejects.toThrow('stopped')
  })
})

describe('start(): the redactor and code findings', () => {
  const email = 'dev-owner@example.com'
  const phone = '090-1234-5678'
  const withPii = (): CodeFindingInit[] => [
    {
      ...codeFindings()[0],
      condition: `user.email === '${email}'`,
      values: [{ value: 'true', result: `${phone} に通知する` }],
    } as CodeFindingInit,
  ]

  const writesOf = (store: RunStore) => {
    const writes: unknown[] = []
    const recording: RunStore = {
      ...store,
      create: async (snapshot) => {
        writes.push(structuredClone(snapshot))
        return store.create(snapshot)
      },
      save: async (snapshot, opts) => {
        writes.push(structuredClone(snapshot))
        return store.save(snapshot, opts)
      },
    }
    return { recording, writes }
  }

  it.each([
    ['passed to start()', {}, { codeFindings: withPii() }],
    ['returned by the research port', { codeResearch: { research: async () => withPii() } }, {}],
  ])('masks code findings %s before the model and the RunStore', async (_, config, input) => {
    const { recording, writes } = writesOf(inMemoryStore())
    const { agent, model } = setup(
      [intakeOf('synthetic-01'), pmCiting(['K1'], withPii()), noFindings()],
      { store: recording, ...config },
    )
    await agent.start({ feedback: csv().feedback, ...input })
    const sent = JSON.stringify(model.calls.map((c) => c.prompt))
    for (const text of [sent, JSON.stringify(writes)]) {
      expect(text).not.toContain(email)
      expect(text).not.toContain(phone)
    }
    expect(model.calls[1]?.prompt).toContain("user.email === '[EMAIL]'")
    expect(model.calls[1]?.prompt).toContain('[PHONE] に通知する')
    expect(model.calls[1]?.prompt).toContain('"location": "src/export/csv.ts:12"')
  })

  const emptiesValueSource = {
    redact: (text: string) => (text === '組織の設定 csvEncoding' ? '' : text),
  }

  it('fails the run when the redactor leaves the researched findings invalid', async () => {
    const { agent, model } = setup([intakeOf('synthetic-01')], {
      redactor: emptiesValueSource,
      codeResearch: { research: researching() },
    })
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({
      status: 'failed',
      reason: 'invalid_model_output',
      detail: expect.stringContaining('0.valueSource'),
    })
    expect(model.calls).toHaveLength(1)
  })

  it('throws invalid_input when the redactor leaves the passed findings invalid', async () => {
    const store = inMemoryStore()
    const { agent } = setup([], { store, redactor: emptiesValueSource })
    await expect(
      agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    expect(await store.list()).toEqual([])
  })

  it('sends code findings as they are with redactor: false', async () => {
    const { agent, model } = setup(
      [intakeOf('synthetic-01'), pmCiting(['K1'], withPii()), noFindings()],
      { redactor: false },
    )
    await agent.start({ feedback: csv().feedback, codeFindings: withPii() })
    expect(model.calls[1]?.prompt).toContain(email)
  })
})

describe('resume(): code findings', () => {
  const inferred = () => pmResponseFor(csv(), { inferredAssumption: true })
  const pausedAtGate = async (
    config: Partial<ReqPmConfig>,
    more: FakeModelResponse[],
    pmResponse: FakeModelResponse = pmCiting(['K1'], undefined, inferred()),
  ) => {
    const ctx = setup([intakeOf('synthetic-01'), pmResponse, noFindings(), ...more], {
      onHumanGate: defer,
      ...config,
    })
    return ctx
  }
  const revise = { type: 'choose', optionId: 'revise', comment: 'A1 は不要' } as const

  it('revises with the code findings stored in the run', async () => {
    const { agent, model } = await pausedAtGate({}, [pmCiting(['K1']), noFindings()])
    const started = expectStatus(
      await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
      'awaiting_human',
    )
    const result = expectStatus(
      await agent.resume({ runId: started.runId, gateId: started.gate.id, decision: revise }),
      'completed',
    )
    expect(model.calls[3]?.prompt).toContain("org.csvEncoding === 'shift_jis'")
    expect(result.spec.traceability.codeFindingIds).toEqual(['K1'])
  })

  it('rejects a human edit that cites a code finding that does not exist', async () => {
    const { agent } = await pausedAtGate({}, [])
    const started = expectStatus(
      await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
      'awaiting_human',
    )
    const draft = (await agent.getRun(started.runId)).specDraft
    if (!draft) throw new Error('no draft')
    const patch = JSON.stringify({
      ...draft,
      acceptanceCriteria: [...draft.acceptanceCriteria, { ...keepAc(['K7']), id: 'AC-10' }],
    })
    await expect(
      agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'edit', patch },
      }),
    ).rejects.toMatchObject({
      code: 'invalid_human_decision',
      message: expect.stringContaining('code finding "K7" does not exist in the code findings'),
    })
  })

  it('rejects a human edit that leaves a combination out of the decision table', async () => {
    const { agent } = await pausedAtGate({}, [])
    const started = expectStatus(
      await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
      'awaiting_human',
    )
    const draft = (await agent.getRun(started.runId)).specDraft
    if (!draft) throw new Error('no draft')
    const patch = JSON.stringify({ ...draft, decisionTable: draft.decisionTable?.slice(0, 1) })
    await expect(
      agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'edit', patch },
      }),
    ).rejects.toMatchObject({
      code: 'invalid_human_decision',
      message: expect.stringContaining("no row of the decision table covers K1 = 'utf-8'"),
    })
  })

  it('finalizes a run with code findings whose draft was saved before decision tables existed', async () => {
    const store = inMemoryStore()
    const { agent } = await pausedAtGate({ store }, [])
    const started = expectStatus(
      await agent.start({ feedback: csv().feedback, codeFindings: codeFindings() }),
      'awaiting_human',
    )
    const run = await agent.getRun(started.runId)
    if (!run.specDraft) throw new Error('no draft')
    const { decisionTable: _table, scenarios: _scenarios, ...draft } = run.specDraft
    const old = {
      ...draft,
      acceptanceCriteria: draft.acceptanceCriteria.map(({ decisionRowIds: _rows, ...ac }) => ac),
    }
    await store.save(
      { ...run, version: run.version + 1, specDraft: old },
      { expectedVersion: run.version },
    )
    const result = expectStatus(
      await agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'choose', optionId: 'approve' },
      }),
      'completed',
    )
    expect(result.spec.decisionTable).toBeUndefined()
    expect(result.spec.scenarios).toBeUndefined()
    expect(RunSnapshot.safeParse(await agent.getRun(started.runId)).success).toBe(true)
  })

  it('researches once in a run that is researched at the start and revised at the gate', async () => {
    const research = researching()
    const { agent } = await pausedAtGate({ codeResearch: { research } }, [
      pmCiting(['K1']),
      noFindings(),
    ])
    const started = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    const result = expectStatus(
      await agent.resume({ runId: started.runId, gateId: started.gate.id, decision: revise }),
      'completed',
    )
    expect(research).toHaveBeenCalledTimes(1)
    expect(result.spec.traceability.codeFindingIds).toEqual(['K1'])
  })

  it('researches after the new intake when a run saved while waiting for missing information is resumed', async () => {
    const store = inMemoryStore()
    const original = sample('synthetic-04').feedback
    const before = setup([intakeOf('synthetic-04')], { store, onHumanGate: defer })
    const started = expectStatus(await before.agent.start({ feedback: original }), 'awaiting_human')
    expect((await store.load(started.runId))?.status).toBe('needs_input')

    const research = researching()
    const after = setup([intakeOf('synthetic-01'), pmCiting(['K1']), noFindings()], {
      store,
      codeResearch: { research },
    })
    const result = expectStatus(
      await after.agent.resume({
        runId: started.runId,
        gateId: started.gate.id,
        decision: { type: 'answer', text: csv().feedback.text },
        feedback: original,
      }),
      'completed',
    )
    expect(research).toHaveBeenCalledTimes(1)
    expect(research.mock.calls[0]?.[0].triage.facts.map((fact) => fact.id)).toEqual([
      'F1',
      'F2',
      'F3',
    ])
    expect(result.spec.traceability.codeFindingIds).toEqual(['K1'])
  })

  it('resumes a run saved after intake before code findings existed, without researching', async () => {
    const store = inMemoryStore()
    const before = await pausedAtGate({ store }, [], { object: inferred() })
    const started = expectStatus(
      await before.agent.start({ feedback: csv().feedback }),
      'awaiting_human',
    )
    const saved = await store.load(started.runId)
    expect(saved).not.toHaveProperty('codeFindings')

    const research = researching()
    const after = setup([pm(), noFindings()], { store, codeResearch: { research } })
    const result = expectStatus(
      await after.agent.resume({ runId: started.runId, gateId: started.gate.id, decision: revise }),
      'completed',
    )
    expect(research).not.toHaveBeenCalled()
    expect(after.model.calls[0]?.prompt).not.toContain('code_findings')
    expect(result.spec.traceability).not.toHaveProperty('codeFindingIds')
    expect(RunSnapshot.safeParse(await after.agent.getRun(started.runId)).success).toBe(true)
  })
})
