import { describe, expect, it } from 'vitest'
import {
  type CodeFindingInit,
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

  it('masks code findings before the model and the RunStore', async () => {
    const { recording, writes } = writesOf(inMemoryStore())
    const { agent, model } = setup([intakeOf('synthetic-01'), pm(), noFindings()], {
      store: recording,
    })
    await agent.start({ feedback: csv().feedback, codeFindings: withPii() })
    const sent = JSON.stringify(model.calls.map((c) => c.prompt))
    for (const text of [sent, JSON.stringify(writes)]) {
      expect(text).not.toContain(email)
      expect(text).not.toContain(phone)
    }
    expect(model.calls[1]?.prompt).toContain("user.email === '[EMAIL]'")
    expect(model.calls[1]?.prompt).toContain('[PHONE] に通知する')
    expect(model.calls[1]?.prompt).toContain('"location": "src/export/csv.ts:12"')
  })

  it('sends code findings as they are with redactor: false', async () => {
    const { agent, model } = setup([intakeOf('synthetic-01'), pm(), noFindings()], {
      redactor: false,
    })
    await agent.start({ feedback: csv().feedback, codeFindings: withPii() })
    expect(model.calls[1]?.prompt).toContain(email)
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

  it('resumes a run saved before code findings existed', async () => {
    const store = inMemoryStore()
    const before = await pausedAtGate({ store }, [])
    const started = expectStatus(
      await before.agent.start({ feedback: csv().feedback }),
      'awaiting_human',
    )
    const saved = await store.load(started.runId)
    expect(saved).not.toHaveProperty('codeFindings')

    const after = setup([pm(), noFindings()], { store })
    const result = expectStatus(
      await after.agent.resume({ runId: started.runId, gateId: started.gate.id, decision: revise }),
      'completed',
    )
    expect(after.model.calls[0]?.prompt).not.toContain('code_findings')
    expect(result.spec.traceability).not.toHaveProperty('codeFindingIds')
    expect(RunSnapshot.safeParse(await after.agent.getRun(started.runId)).success).toBe(true)
  })
})
