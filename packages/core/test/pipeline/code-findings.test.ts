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
import { noFindings, pmResponseFor, setup } from './helpers'

const csv = () => sample('synthetic-01')
const intakeOf = (id: string): FakeModelResponse => ({ object: sample(id).modelResponse })
const defer = async () => undefined

const codeFindings = (): CodeFindingInit[] => [
  {
    id: 'K1',
    condition: "org.csvEncoding === 'shift_jis'",
    values: [
      { value: "'shift_jis'", result: 'Shift_JIS で書き出す' },
      { value: "'utf-8'", result: 'BOM なしの UTF-8 で書き出す' },
    ],
    location: 'src/export/csv.ts:12',
    valueSource: '組織の設定 csvEncoding',
    history: { change: 'PR #10', intent: null },
  },
  {
    id: 'K2',
    condition: 'columns.sortBy',
    values: [{ value: "'createdAt'", result: '列を作成日順に並べる' }],
    location: 'src/export/columns.ts:5',
    relevance: 'context',
    contextReason: '列の並びは文字化けに関係しない',
    history: { intent: null },
  },
]

const keepAc = (codeFindingIds: string[]) => ({
  id: 'AC-9',
  given: 'Shift_JIS を選んでいる組織',
  when: 'CSV を書き出す',
  then: '今どおり Shift_JIS で書き出される',
  verification: 'automated_test',
  factIds: ['F1'],
  codeFindingIds,
})

const pmCiting = (codeFindingIds: string[]): FakeModelResponse => {
  const response = pmResponseFor(csv()) as { acceptanceCriteria: unknown[] }
  return {
    object: {
      ...response,
      acceptanceCriteria: [...response.acceptanceCriteria, keepAc(codeFindingIds)],
    },
  }
}

const pm = (): FakeModelResponse => ({ object: pmResponseFor(csv()) })

const expectStatus = <S extends RunResult['status']>(result: RunResult, status: S) => {
  expect(result.status).toBe(status)
  if (result.status !== status) throw new Error(JSON.stringify(result))
  return result as Extract<RunResult, { status: S }>
}

const researchReturning = (result: () => Promise<unknown>) => {
  const research = vi.fn(result)
  return { port: { research } as unknown as CodeResearchPort, research }
}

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
    expect(run.codeFindings?.map((f) => [f.id, f.relevance, f.alsoUsedAt])).toEqual([
      ['K1', 'relevant', []],
      ['K2', 'context', []],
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
      { object: { ...response, acceptanceCriteria: [...response.acceptanceCriteria, ac] } },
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
    ['passed to start()', {}, withPii()],
    ['returned by the port', { codeResearch: { research: async () => withPii() } }, undefined],
  ] as [string, Partial<ReqPmConfig>, CodeFindingInit[] | undefined][])(
    'masks code findings %s before the model and the RunStore',
    async (_, config, findings) => {
      const { recording, writes } = writesOf(inMemoryStore())
      const { agent, model } = setup([intakeOf('synthetic-01'), pm(), noFindings()], {
        store: recording,
        ...config,
      })
      await agent.start({ feedback: csv().feedback, ...(findings && { codeFindings: findings }) })
      const sent = JSON.stringify(model.calls.map((c) => c.prompt))
      for (const text of [sent, JSON.stringify(writes)]) {
        expect(text).not.toContain(email)
        expect(text).not.toContain(phone)
      }
      expect(model.calls[1]?.prompt).toContain("user.email === '[EMAIL]'")
      expect(model.calls[1]?.prompt).toContain('[PHONE] に通知する')
      expect(model.calls[1]?.prompt).toContain('"location": "src/export/csv.ts:12"')
    },
  )

  it('sends code findings as they are with redactor: false', async () => {
    const { agent, model } = setup([intakeOf('synthetic-01'), pm(), noFindings()], {
      redactor: false,
    })
    await agent.start({ feedback: csv().feedback, codeFindings: withPii() })
    expect(model.calls[1]?.prompt).toContain(email)
  })
})

describe('start(): the codeResearch port', () => {
  it('is called after intake when start() has no code findings, and its findings reach the PM', async () => {
    const { port, research } = researchReturning(async () => codeFindings())
    const { agent, model } = setup([intakeOf('synthetic-01'), pmCiting(['K1']), noFindings()], {
      codeResearch: port,
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(research).toHaveBeenCalledTimes(1)
    const [ctx] = research.mock.calls[0] as unknown as [Parameters<CodeResearchPort['research']>[0]]
    expect(ctx.runId).toBe(result.runId)
    expect(ctx.triage.facts.map((f) => f.id)).toEqual(['F1', 'F2', 'F3'])
    expect(ctx).not.toHaveProperty('feedback')
    expect(model.calls[1]?.prompt).toContain("org.csvEncoding === 'shift_jis'")
    expect(result.spec.traceability.codeFindingIds).toEqual(['K1'])

    const run = await agent.getRun(result.runId)
    expect(run.codeFindings?.map((f) => f.id)).toEqual(['K1', 'K2'])
    const stages = run.events.map((e) => `${e.type}:${String(e.payload.stage ?? '')}`)
    expect(stages.slice(1, 6)).toEqual([
      'stage_started:intake',
      'stage_completed:intake',
      'stage_started:code_research',
      'stage_completed:code_research',
      'stage_started:pm',
    ])
    expect(run.events[4]?.payload).toEqual({ stage: 'code_research', findings: 2 })
  })

  it.each([
    ['code findings', codeFindings()],
    ['an empty list', []],
  ])('is not called when start() has %s', async (_, findings) => {
    const { port, research } = researchReturning(async () => codeFindings())
    const { agent } = setup([intakeOf('synthetic-01'), pm(), noFindings()], {
      codeResearch: port,
    })
    await agent.start({ feedback: csv().feedback, codeFindings: findings })
    expect(research).not.toHaveBeenCalled()
  })

  it('is not called before the missing_info gate, and is called once after the answer re-runs intake', async () => {
    const { port, research } = researchReturning(async () => codeFindings())
    const { agent } = setup(
      [intakeOf('synthetic-04'), intakeOf('synthetic-01'), pm(), noFindings()],
      {
        codeResearch: port,
        onHumanGate: async () => {
          expect(research).not.toHaveBeenCalled()
          return { type: 'answer', text: csv().feedback.text }
        },
      },
    )
    const result = await agent.start({ feedback: sample('synthetic-04').feedback })
    expect(result.status).toBe('completed')
    expect(research).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'returns findings that are not valid',
      async () => [{ id: 'X1' }],
      'invalid_model_output',
      'code research returned invalid code findings',
    ],
    [
      'throws model_unavailable',
      async () => {
        throw new KurokoError('model_unavailable', 'rate limited')
      },
      'model_unavailable',
      'code research failed: rate limited',
    ],
  ])('fails the run when the port %s', async (_, research, reason, detail) => {
    const { agent, model } = setup([intakeOf('synthetic-01')], {
      codeResearch: { research } as unknown as CodeResearchPort,
    })
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({
      status: 'failed',
      reason,
      detail: expect.stringContaining(detail),
    })
    expect(model.calls).toHaveLength(1)
  })

  it('lets any other error of the port reach the caller and leaves the last checkpoint', async () => {
    const { agent, store } = setup([intakeOf('synthetic-01')], {
      codeResearch: {
        research: async () => {
          throw new Error('git is not available')
        },
      },
    })
    await expect(agent.start({ feedback: csv().feedback })).rejects.toThrow('git is not available')
    const [run] = await store.list()
    expect(run?.status).toBe('drafting')
    expect(run).not.toHaveProperty('codeFindings')
  })
})

describe('resume(): code findings', () => {
  const pausedAtGate = async (config: Partial<ReqPmConfig>, more: FakeModelResponse[]) => {
    const ctx = setup(
      [
        intakeOf('synthetic-01'),
        { object: pmResponseFor(csv(), { inferredAssumption: true }) },
        noFindings(),
        ...more,
      ],
      { onHumanGate: defer, ...config },
    )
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
      acceptanceCriteria: [...draft.acceptanceCriteria, keepAc(['K7'])],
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

  it('resumes a run saved before code findings existed without calling the port', async () => {
    const store = inMemoryStore()
    const before = await pausedAtGate({ store }, [])
    const started = expectStatus(
      await before.agent.start({ feedback: csv().feedback }),
      'awaiting_human',
    )
    const saved = await store.load(started.runId)
    expect(saved).not.toHaveProperty('codeFindings')

    const { port, research } = researchReturning(async () => codeFindings())
    const after = setup([pm(), noFindings()], { store, codeResearch: port })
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
