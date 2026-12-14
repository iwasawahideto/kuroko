import { describe, expect, it, vi } from 'vitest'
import {
  createDefaultRedactor,
  formatSpecJson,
  formatSpecMarkdown,
  type HumanDecisionInit,
  type ModelPort,
  type ReqPmConfig,
  type RunResult,
  RunSnapshot,
  type RunStore,
} from '../../src'
import { inMemoryStore } from '../../src/adapters/memory'
import { autoApprove, createFakeModel, type FakeModelResponse } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { createFakeClock } from '../helpers'
import { finding, findings, noFindings, pmResponseFor, setup } from './helpers'

const csv = () => sample('synthetic-01')
const intakeOf = (id: string): FakeModelResponse => ({ object: sample(id).modelResponse })
const pmOf = (id: string, options?: Parameters<typeof pmResponseFor>[1]): FakeModelResponse => ({
  object: pmResponseFor(sample(id), options),
})
const defer = async () => undefined

const expectStatus = <S extends RunResult['status']>(result: RunResult, status: S) => {
  expect(result.status).toBe(status)
  if (result.status !== status) throw new Error(JSON.stringify(result))
  return result as Extract<RunResult, { status: S }>
}

const expectCode = async (promise: Promise<unknown>, code: string) => {
  await expect(promise).rejects.toMatchObject({ name: 'KurokoError', code })
}

const paused = async (
  responses: FakeModelResponse[],
  config: Partial<ReqPmConfig> & { store?: RunStore } = {},
  feedback = csv().feedback,
) => {
  const ctx = setup(responses, { onHumanGate: defer, ...config })
  const result = expectStatus(await ctx.agent.start({ feedback }), 'awaiting_human')
  return { ...ctx, runId: result.runId, gate: result.gate }
}

const pausedAtDecision = (more: FakeModelResponse[] = [], config: Partial<ReqPmConfig> = {}) =>
  paused(
    [
      intakeOf('synthetic-01'),
      pmOf('synthetic-01', { inferredAssumption: true }),
      noFindings(),
      ...more,
    ],
    config,
  )

const approve = (extra: Partial<Extract<HumanDecisionInit, { type: 'choose' }>> = {}) =>
  ({ type: 'choose', optionId: 'approve', ...extra }) as const
const revise = { type: 'choose', optionId: 'revise', comment: 'A1 は不要' } as const

describe('resume(): applying a decision', () => {
  it('finalizes on approve without calling the model and audits who decided what', async () => {
    const { agent, model, runId, gate } = await pausedAtDecision()
    const calls = model.calls.length
    const result = expectStatus(
      await agent.resume({
        runId,
        gateId: gate.id,
        decision: approve({ decidedBy: 'pm@example.com', comment: '前提は確認済み' }),
      }),
      'completed',
    )
    expect(model.calls).toHaveLength(calls)
    expect(result.spec.version).toBe(1)
    expect(result.spec.assumptions[0]).toMatchObject({
      source: 'stated_by_stakeholder',
      needsConfirmation: false,
    })
    const run = await agent.getRun(runId)
    expect(run.gate).toBeUndefined()
    expect(run.decisions).toEqual([
      {
        gateId: gate.id,
        gateKind: 'decision',
        decision: {
          schemaVersion: '1',
          type: 'choose',
          optionId: 'approve',
          comment: '前提は確認済み',
          decidedBy: 'pm@example.com',
        },
        decidedAt: '2026-12-15T00:00:00.000Z',
        auto: false,
      },
    ])
    const opened = run.events.find((e) => e.type === 'gate_opened')
    expect(opened?.payload).toMatchObject({
      gateId: gate.id,
      kind: 'decision',
      blocking: true,
      gate: expect.objectContaining({ evidence: ['F1'], contextSummary: gate.contextSummary }),
    })
    const decided = run.events.find((e) => e.type === 'gate_decided')
    expect(decided?.payload).toEqual(run.decisions[0])
    expect(run.events.map((e) => e.type).slice(-3)).toEqual([
      'gate_opened',
      'gate_decided',
      'run_completed',
    ])
    expect(run.events.map((e) => e.seq)).toEqual(run.events.map((_, i) => i))
    expect(RunSnapshot.safeParse(run).success).toBe(true)
  })

  it('revises once even when the same decision is sent twice (the spec version goes up by one)', async () => {
    const { agent, model, runId, gate } = await pausedAtDecision([
      pmOf('synthetic-01'),
      noFindings(),
    ])
    const first = expectStatus(
      await agent.resume({ runId, gateId: gate.id, decision: revise }),
      'completed',
    )
    const second = await agent.resume({
      runId,
      gateId: gate.id,
      decision: { ...revise, decidedBy: 'someone-else' },
    })
    expect(second).toEqual(first)
    expect(first.spec.version).toBe(2)
    expect(model.remaining).toBe(0)
    const revision = model.calls[3]
    expect(revision?.prompt).toContain('Your previous draft is below')
    expect(revision?.prompt).toContain('"chosen": "差し戻して作り直す"')
    expect(revision?.prompt).toContain('"comment": "A1 は不要"')
    expect(revision?.prompt).toContain('"question": "この草案で Spec を確定しますか？"')
    const run = await agent.getRun(runId)
    expect(run.decisions).toHaveLength(1)
    expect(run.events.filter((e) => e.type === 'spec_revised').map((e) => e.payload)).toEqual([
      expect.objectContaining({ version: 2, gateId: gate.id, source: 'pm' }),
    ])
  })

  it('rejects a different decision for a gate that was already applied as version_conflict', async () => {
    const { agent, runId, gate } = await pausedAtDecision()
    await agent.resume({ runId, gateId: gate.id, decision: approve() })
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: { type: 'reject', reason: 'no' } }),
      'version_conflict',
    )
    expect((await agent.getRun(runId)).decisions).toHaveLength(1)
  })

  it('cancels on reject and returns the same result when the reject is sent again', async () => {
    const { agent, runId, gate } = await pausedAtDecision()
    const decision = { type: 'reject', reason: '対応しない' } as const
    const result = await agent.resume({ runId, gateId: gate.id, decision })
    expect(result).toEqual({ schemaVersion: '1', status: 'cancelled', runId, reason: '対応しない' })
    expect(await agent.resume({ runId, gateId: gate.id, decision })).toEqual(result)
    const run = await agent.getRun(runId)
    expect(run.gate).toBeUndefined()
    expect(run.events.map((e) => e.type).slice(-2)).toEqual(['gate_decided', 'run_cancelled'])
  })

  it('applies a human edit, reviews it and finalizes it as the next version', async () => {
    const { agent, model, runId, gate } = await pausedAtDecision([noFindings()])
    const draft = (await agent.getRun(runId)).specDraft
    if (!draft) throw new Error('no draft')
    const edited = { ...draft, title: '人が直したタイトル', assumptions: [] }
    const result = expectStatus(
      await agent.resume({
        runId,
        gateId: gate.id,
        decision: { type: 'edit', patch: JSON.stringify(edited), decidedBy: 'pm' },
      }),
      'completed',
    )
    expect(result.spec).toMatchObject({ title: '人が直したタイトル', version: 2, assumptions: [] })
    expect(result.spec.traceability).toEqual(draft.traceability)
    expect(result.spec.provenance.modelId).toBe('fake-model')
    expect(model.remaining).toBe(0)
    const run = await agent.getRun(runId)
    expect(run.events.find((e) => e.type === 'spec_revised')?.payload).toEqual({
      version: 2,
      gateId: gate.id,
      source: 'human',
    })
  })

  it('rejects an edit that is not a valid spec without recording it', async () => {
    const { agent, runId, gate } = await pausedAtDecision()
    const draft = (await agent.getRun(runId)).specDraft
    for (const patch of [
      'not json',
      '{}',
      JSON.stringify({ ...draft, outOfScope: [] }),
      JSON.stringify({
        ...draft,
        acceptanceCriteria: draft?.acceptanceCriteria.map((ac) => ({ ...ac, factIds: ['F99'] })),
      }),
    ]) {
      await expectCode(
        agent.resume({ runId, gateId: gate.id, decision: { type: 'edit', patch } }),
        'invalid_human_decision',
      )
    }
    const run = await agent.getRun(runId)
    expect(run).toMatchObject({ status: 'awaiting_human', decisions: [] })
  })

  it('rejects a malformed decision and a choice the gate does not offer without recording them', async () => {
    const { agent, runId, gate } = await pausedAtDecision()
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: { type: 'approve' } as never }),
      'invalid_human_decision',
    )
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: { type: 'choose', optionId: 'nope' } }),
      'invalid_human_decision',
    )
    expect((await agent.getRun(runId)).decisions).toEqual([])
  })

  it('fails the run when the requested revision cannot be produced', async () => {
    const { agent, runId, gate } = await pausedAtDecision([{ object: {} }, { object: {} }])
    const result = await agent.resume({ runId, gateId: gate.id, decision: revise })
    expect(result).toMatchObject({ status: 'failed', reason: 'invalid_model_output' })
  })
})

describe('resume(): which runs can be resumed', () => {
  it('throws run_not_found for an unknown run and invalid_input for an unknown gate', async () => {
    const { agent, runId } = await pausedAtDecision()
    await expectCode(
      agent.resume({ runId: 'missing', gateId: 'g', decision: approve() }),
      'run_not_found',
    )
    await expectCode(agent.resume({ runId, gateId: 'nope', decision: approve() }), 'invalid_input')
  })

  it('rejects a decision for a cancelled run', async () => {
    const { agent, runId, gate } = await pausedAtDecision()
    await agent.cancel({ runId })
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: approve() }),
      'version_conflict',
    )
  })

  it('rejects a decision for a run that failed at the gate', async () => {
    const { agent } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01', { inferredAssumption: true }),
      noFindings(),
    ])
    const result = await agent.start({ feedback: csv().feedback })
    const run = await agent.getRun(result.runId)
    expect(run).toMatchObject({ status: 'failed', gate: expect.anything() })
    await expectCode(
      agent.resume({ runId: run.id, gateId: run.gate?.id ?? '', decision: approve() }),
      'version_conflict',
    )
  })

  it('rejects a run that an abort left in the middle of a stage', async () => {
    const store = inMemoryStore()
    const { agent, runId, gate } = await pausedAtDecision([], { store })
    const run = await agent.getRun(runId)
    const { gate: _gate, ...rest } = run
    await store.save(
      { ...rest, status: 'drafting', version: run.version + 1 },
      {
        expectedVersion: run.version,
      },
    )
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: approve() }),
      'version_conflict',
    )
  })

  it('refuses to finalize a draft that still has a blocking open question, even on approve', async () => {
    const store = inMemoryStore()
    const { agent, runId, gate } = await pausedAtDecision([], { store })
    const run = await agent.getRun(runId)
    const draft = run.specDraft
    if (!draft) throw new Error('no draft')
    await store.save(
      {
        ...run,
        version: run.version + 1,
        specDraft: {
          ...draft,
          openQuestions: [{ id: 'Q1', question: '対象は？', blocking: true }],
        },
      },
      { expectedVersion: run.version },
    )
    await expect(agent.resume({ runId, gateId: gate.id, decision: approve() })).rejects.toThrow(
      /cannot enter finalizing: open question Q1 is blocking/,
    )
    expect((await agent.getRun(runId)).status).toBe('awaiting_human')
  })
})

describe('resume(): runs saved before prohibitions existed', () => {
  const pausedBeforeUpgrade = async (more: FakeModelResponse[] = []) => {
    const store = inMemoryStore()
    const ctx = await pausedAtDecision(more, { store })
    const run = await ctx.agent.getRun(ctx.runId)
    if (!run.specDraft) throw new Error('no draft')
    const { prohibitions: _prohibitions, ...draft } = run.specDraft
    await store.save(
      { ...run, version: run.version + 1, specDraft: draft },
      { expectedVersion: run.version },
    )
    expect((await ctx.agent.getRun(ctx.runId)).specDraft).not.toHaveProperty('prohibitions')
    return ctx
  }

  it('finalizes on approve, keeping prohibitions undefined in the spec and its output', async () => {
    const { agent, runId, gate } = await pausedBeforeUpgrade()
    const result = expectStatus(
      await agent.resume({ runId, gateId: gate.id, decision: approve() }),
      'completed',
    )
    expect(result.spec.prohibitions).toBeUndefined()
    expect(result.spec.schemaVersion).toBe('1')
    expect(formatSpecMarkdown(result.spec)).not.toContain('## 禁止事項')
    expect(JSON.parse(formatSpecJson(result.spec))).not.toHaveProperty('prohibitions')
    expect(RunSnapshot.safeParse(await agent.getRun(runId)).success).toBe(true)
  })

  it('revises the old draft into one that has prohibitions', async () => {
    const prohibitions = [{ id: 'PH-1', statement: '既存の CSV の列名を変えない' }]
    const { agent, runId, gate } = await pausedBeforeUpgrade([
      { object: { ...pmResponseFor(csv()), prohibitions } },
      noFindings(),
    ])
    const result = expectStatus(
      await agent.resume({ runId, gateId: gate.id, decision: revise }),
      'completed',
    )
    expect(result.spec.prohibitions).toEqual(prohibitions)
    expect(formatSpecMarkdown(result.spec)).toContain(
      '## 禁止事項\n\n- **PH-1** 既存の CSV の列名を変えない\n',
    )
  })
})

describe('resume(): missing information and directions', () => {
  it('re-runs intake with the answer when the original feedback is given back', async () => {
    const original = sample('synthetic-04').feedback
    const { agent, model, runId, gate } = await paused(
      [intakeOf('synthetic-04'), intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()],
      {},
      original,
    )
    const answer = { type: 'answer', text: csv().feedback.text } as const
    await expectCode(agent.resume({ runId, gateId: gate.id, decision: answer }), 'invalid_input')
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: answer, feedback: csv().feedback }),
      'invalid_input',
    )
    await expectCode(
      agent.resume({
        runId,
        gateId: gate.id,
        decision: { type: 'edit', patch: '{}' },
        feedback: original,
      }),
      'invalid_human_decision',
    )
    const result = expectStatus(
      await agent.resume({ runId, gateId: gate.id, decision: answer, feedback: original }),
      'completed',
    )
    expect(result.spec.traceability.feedbackIds).toEqual(['SYN-004'])
    expect(model.calls[1]?.prompt).toContain('追加情報（人間ゲートでの回答）:')
    const run = await agent.getRun(runId)
    expect(run.attempts).toEqual({ intake: 2, pm: 1, critic: 1 })
    expect(JSON.stringify(run)).not.toContain('なんか使いにくい')
  })

  it('re-runs intake with the stored source and attachments, not the ones given back', async () => {
    const original = sample('synthetic-04').feedback
    const { agent, model, runId, gate } = await paused(
      [intakeOf('synthetic-04'), intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()],
      {},
      original,
    )
    expectStatus(
      await agent.resume({
        runId,
        gateId: gate.id,
        decision: { type: 'answer', text: csv().feedback.text },
        feedback: {
          ...original,
          source: { kind: 'chat', id: 'OTHER', segment: 'enterprise' },
          attachments: [{ kind: 'url', ref: 'https://example.com/screenshot.png' }],
        },
      }),
      'completed',
    )
    const prompt = model.calls[1]?.prompt ?? ''
    expect(prompt).toContain('Source: review')
    expect(prompt).not.toContain('Source: chat')
    expect(prompt).not.toContain('enterprise')
    expect(prompt).not.toContain('screenshot.png')
  })

  it('treats the blocking intake questions as answered and passes the answer to the PM', async () => {
    const s = csv()
    const intake = {
      ...s.modelResponse,
      unknowns: [
        {
          id: 'U1',
          question: '対象の画面は？',
          whyItMatters: 'w',
          blocking: true,
          suggestedOptions: [],
        },
      ],
    }
    const { agent, model, runId, gate } = await paused([
      { object: intake },
      pmOf('synthetic-01'),
      noFindings(),
      pmOf('synthetic-01'),
      noFindings(),
    ])
    expect(gate).toMatchObject({ kind: 'missing_info', options: [] })
    expectStatus(
      await agent.resume({
        runId,
        gateId: gate.id,
        decision: { type: 'answer', text: 'CSV 出力画面です' },
      }),
      'completed',
    )
    expect(model.calls[3]?.prompt).toContain('"text": "CSV 出力画面です"')
    const run = await agent.getRun(runId)
    expect(run.triage?.unknowns[0]?.blocking).toBe(false)
    expect(
      run.events.find((e) => e.type === 'stage_started' && e.payload.gateId === gate.id)?.payload,
    ).toEqual({ stage: 'pm', gateId: gate.id, resolvedUnknownIds: ['U1'] })
  })

  it('offers the directions of a split as options and passes the chosen one to the PM', async () => {
    const s = sample('synthetic-09')
    const pm = pmResponseFor(s)
    const resolvedPm = {
      ...pm,
      openQuestions: [],
    }
    const { agent, model, runId, gate } = await paused(
      [
        intakeOf('synthetic-09'),
        { object: pm },
        noFindings(),
        { object: resolvedPm },
        noFindings(),
      ],
      {},
      s.feedback,
    )
    expect(gate).toMatchObject({
      kind: 'decision',
      blocking: true,
      question: 'Do you also need automatic provisioning (SCIM), or only sign-in?',
      options: [
        expect.objectContaining({ id: 'branch:U1:1', label: 'Sign-in only', recommended: false }),
        expect.objectContaining({ id: 'branch:U1:2', label: 'Sign-in and provisioning' }),
      ],
    })
    const result = await agent.resume({
      runId,
      gateId: gate.id,
      decision: { type: 'choose', optionId: 'branch:U1:1' },
    })
    expect(model.calls[3]?.prompt).toContain('"chosen": "Sign-in only"')
    const run = await agent.getRun(runId)
    expect(run.triage?.unknowns[0]?.blocking).toBe(false)
    expectStatus(result, 'awaiting_human')
    expect(run.gate?.kind).toBe('risk')
  })
})

describe('resume(): gates opened while resuming', () => {
  it('asks the handler again, and autoApprove decides a non-risk gate', async () => {
    const handler = vi.fn(autoApprove())
    let calls = 0
    const { agent, runId, gate } = await pausedAtDecision(
      [pmOf('synthetic-01', { defaultAssumption: true }), noFindings()],
      {
        onHumanGate: async (g, ctx) => (calls++ === 0 ? undefined : handler(g, ctx)),
      },
    )
    const result = expectStatus(
      await agent.resume({ runId, gateId: gate.id, decision: revise }),
      'completed',
    )
    expect(handler).toHaveBeenCalledOnce()
    expect(result.spec.version).toBe(2)
    const run = await agent.getRun(runId)
    expect(run.decisions.map((d) => [d.decision.decidedBy, d.auto])).toEqual([
      [undefined, false],
      ['autoApprove', false],
    ])
  })

  it('leaves a risk gate to a human even when autoApprove handles the resumed run', async () => {
    const s = sample('synthetic-06')
    const handler = vi.fn(autoApprove())
    let calls = 0
    const { agent, runId, gate } = await paused(
      [
        intakeOf('synthetic-06'),
        pmOf('synthetic-06'),
        noFindings(),
        pmOf('synthetic-06'),
        noFindings(),
      ],
      {
        redactor: createDefaultRedactor(),
        onHumanGate: async (g, ctx) => (calls++ === 0 ? undefined : handler(g, ctx)),
      },
      s.feedback,
    )
    expect(gate.kind).toBe('risk')
    const result = expectStatus(
      await agent.resume({ runId, gateId: gate.id, decision: revise }),
      'awaiting_human',
    )
    expect(result.gate.kind).toBe('risk')
    expect(handler).toHaveBeenCalledOnce()
    expect(await handler.mock.results[0]?.value).toBeUndefined()
    expect((await agent.getRun(runId)).decisions).toHaveLength(1)
  })

  it('fails with gate_budget_exceeded instead of opening a gate past the budget', async () => {
    const pm = pmOf('synthetic-01', { inferredAssumption: true })
    const { agent, runId, gate } = await pausedAtDecision([pm, noFindings(), pm, noFindings()], {
      maxHumanGates: 2,
    })
    const second = expectStatus(
      await agent.resume({ runId, gateId: gate.id, decision: revise }),
      'awaiting_human',
    )
    const result = await agent.resume({ runId, gateId: second.gate.id, decision: revise })
    expect(result).toMatchObject({ status: 'failed', reason: 'gate_budget_exceeded' })
    const run = await agent.getRun(runId)
    expect(run.events.filter((e) => e.type === 'gate_opened')).toHaveLength(2)
    expect(run.attempts).toEqual({ intake: 1, pm: 3, critic: 3 })
  })

  it('opens the gate for a missing numeric target once, and only when a handler can answer it', async () => {
    const s = sample('synthetic-03')
    const responses = () => [intakeOf('synthetic-03'), pmOf('synthetic-03'), noFindings()]
    const withoutHandler = setup(responses())
    expectStatus(await withoutHandler.agent.start({ feedback: s.feedback }), 'completed')

    const { agent, runId, gate } = await paused(
      [...responses(), pmOf('synthetic-03'), noFindings()],
      {},
      s.feedback,
    )
    expect(gate).toMatchObject({ kind: 'missing_info', blocking: false })
    expect(gate.options.find((o) => o.recommended)?.id).toBe('approve')
    expectStatus(
      await agent.resume({
        runId,
        gateId: gate.id,
        decision: { type: 'answer', text: '目標は 5 分以内' },
      }),
      'completed',
    )
    const run = await agent.getRun(runId)
    expect(run.events.filter((e) => e.type === 'gate_opened')).toHaveLength(1)
  })
})

describe('resume(): concurrent updates', () => {
  const flakyStore = (failures: number) => {
    const store = inMemoryStore()
    let left = 0
    return {
      arm: () => {
        left = failures
      },
      store: {
        ...store,
        async save(snapshot, opts) {
          if (left > 0) {
            left--
            const current = await store.load(snapshot.id)
            if (current) {
              await store.save(
                { ...current, version: current.version + 1 },
                {
                  expectedVersion: current.version,
                },
              )
            }
          }
          return store.save(snapshot, opts)
        },
      } satisfies RunStore,
    }
  }

  it('reads the run again once and applies the decision when the first save conflicts', async () => {
    const flaky = flakyStore(1)
    const { agent, runId, gate } = await pausedAtDecision([], { store: flaky.store })
    flaky.arm()
    expectStatus(await agent.resume({ runId, gateId: gate.id, decision: approve() }), 'completed')
    expect((await agent.getRun(runId)).decisions).toHaveLength(1)
  })

  it('gives up with version_conflict when the second save conflicts too', async () => {
    const flaky = flakyStore(2)
    const { agent, runId, gate } = await pausedAtDecision([], { store: flaky.store })
    flaky.arm()
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: approve() }),
      'version_conflict',
    )
    const run = await agent.getRun(runId)
    expect(run).toMatchObject({ status: 'awaiting_human', decisions: [] })
  })

  it('returns cancelled when the run is cancelled while the decision is being applied', async () => {
    const fake = createFakeModel([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01', { inferredAssumption: true }),
      noFindings(),
      pmOf('synthetic-01'),
      noFindings(),
    ])
    let beforeCall = async () => {}
    const model: ModelPort = {
      generateObject: async (args) => {
        await beforeCall()
        return fake.generateObject(args)
      },
    }
    const { agent, runId, gate } = await paused([], { model })
    beforeCall = async () => {
      await agent.cancel({ runId, reason: 'stop' })
    }
    const result = await agent.resume({ runId, gateId: gate.id, decision: revise })
    expect(result).toMatchObject({ status: 'cancelled', reason: 'stop' })
    const run = await agent.getRun(runId)
    expect(run.decisions).toHaveLength(1)
    expect(await agent.resume({ runId, gateId: gate.id, decision: revise })).toEqual(result)
  })

  const raceAtGate = (handlerReturns: 'nothing' | 'the same decision') => {
    const fake = createFakeModel([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01', { inferredAssumption: true }),
      noFindings(),
      pmOf('synthetic-01'),
      noFindings(),
    ])
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let reached = () => {}
    const revising = new Promise<void>((resolve) => {
      reached = resolve
    })
    let calls = 0
    const model: ModelPort = {
      generateObject: async (args) => {
        calls++
        if (calls === 4) {
          reached()
          await held
        }
        return fake.generateObject(args)
      },
    }
    const store = inMemoryStore()
    const other: { result?: Promise<RunResult> } = {}
    const ctx = setup([], {
      store,
      model,
      onHumanGate: async (gate, { runId }) => {
        other.result = ctx.agent.resume({ runId, gateId: gate.id, decision: revise })
        await revising
        return handlerReturns === 'nothing' ? undefined : revise
      },
    })
    return { ...ctx, store, release, other }
  }

  it.each(['nothing', 'the same decision'] as const)(
    'leaves the run to another resume() that took the gate first when the handler returns %s',
    async (handlerReturns) => {
      const { agent, store, release, other } = raceAtGate(handlerReturns)
      const started = agent.start({ feedback: csv().feedback })
      await expect(started).rejects.toMatchObject({ code: 'version_conflict' })
      await expect(started).rejects.toThrow('cancel()')
      expect(await store.load('id-1')).toMatchObject({ status: 'drafting' })
      release()
      const result = expectStatus(await (other.result as Promise<RunResult>), 'completed')
      expect(result.spec.version).toBe(2)
      const run = await agent.getRun('id-1')
      expect(run.decisions).toHaveLength(1)
      expect(run.events.some((e) => e.type === 'run_failed')).toBe(false)
    },
  )

  it('leaves the run to another resume() that took a gate opened while resuming', async () => {
    const fake = createFakeModel([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01', { inferredAssumption: true }),
      noFindings(),
      pmOf('synthetic-01', { inferredAssumption: true }),
      noFindings(),
      pmOf('synthetic-01'),
      noFindings(),
    ])
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let reached = () => {}
    const revising = new Promise<void>((resolve) => {
      reached = resolve
    })
    let calls = 0
    const model: ModelPort = {
      generateObject: async (args) => {
        calls++
        if (calls === 6) {
          reached()
          await held
        }
        return fake.generateObject(args)
      },
    }
    let gates = 0
    const other: { result?: Promise<RunResult> } = {}
    const store = inMemoryStore()
    const ctx = setup([], {
      store,
      model,
      onHumanGate: async (gate, { runId }) => {
        gates++
        if (gates === 1) return undefined
        other.result = ctx.agent.resume({ runId, gateId: gate.id, decision: revise })
        await revising
        return revise
      },
    })
    const first = expectStatus(
      await ctx.agent.start({ feedback: csv().feedback }),
      'awaiting_human',
    )
    await expect(
      ctx.agent.resume({ runId: first.runId, gateId: first.gate.id, decision: revise }),
    ).rejects.toMatchObject({ code: 'version_conflict' })
    expect(await store.load(first.runId)).toMatchObject({ status: 'drafting' })
    release()
    const result = expectStatus(await (other.result as Promise<RunResult>), 'completed')
    expect(result.spec.version).toBe(3)
    const run = await ctx.agent.getRun(first.runId)
    expect(run.decisions).toHaveLength(2)
    expect(run.events.some((e) => e.type === 'run_failed')).toBe(false)
  })

  it('applies a double submission once', async () => {
    const { agent, runId, gate, model } = await pausedAtDecision([
      pmOf('synthetic-01'),
      noFindings(),
    ])
    const results = await Promise.allSettled([
      agent.resume({ runId, gateId: gate.id, decision: revise }),
      agent.resume({ runId, gateId: gate.id, decision: revise }),
    ])
    const fulfilled = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    const rejected = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []))
    expect(fulfilled.length).toBeGreaterThanOrEqual(1)
    for (const reason of rejected) expect(reason).toMatchObject({ code: 'version_conflict' })
    const run = await agent.getRun(runId)
    expect(run).toMatchObject({ status: 'completed', spec: { version: 2 } })
    expect(run.decisions).toHaveLength(1)
    expect(model.remaining).toBe(0)
  })
})

describe('fail-closed timeouts', () => {
  const timed = (config: Partial<ReqPmConfig> = {}, more: FakeModelResponse[] = []) => {
    const clock = createFakeClock()
    return {
      clock,
      run: pausedAtDecision(more, { clock, gateTimeout: { afterMs: 60_000 }, ...config }),
    }
  }

  it('fails with gate_timeout instead of applying a decision that arrives after the deadline', async () => {
    const { clock, run } = timed()
    const { agent, runId, gate } = await run
    expect(gate.deadlineAt).toBe('2026-12-15T00:01:00.000Z')
    expect(gate.defaultOnTimeout).toBeUndefined()
    await clock.sleep?.(60_001)
    const result = await agent.resume({ runId, gateId: gate.id, decision: approve() })
    expect(result).toEqual({
      schemaVersion: '1',
      status: 'failed',
      runId,
      reason: 'gate_timeout',
      detail: `gate "${gate.id}" passed its deadline 2026-12-15T00:01:00.000Z`,
    })
    const stored = await agent.getRun(runId)
    expect(stored.decisions).toEqual([])
    expect(stored.spec).toBeUndefined()
    expect(stored.events.at(-1)?.payload).toEqual({ reason: 'gate_timeout', gateId: gate.id })
    await expectCode(
      agent.resume({ runId, gateId: gate.id, decision: approve() }),
      'version_conflict',
    )
  })

  it('applies a decision that arrives before the deadline', async () => {
    const { clock, run } = timed()
    const { agent, runId, gate } = await run
    await clock.sleep?.(60_000)
    expectStatus(await agent.resume({ runId, gateId: gate.id, decision: approve() }), 'completed')
  })

  it('decides automatically with defaultOnTimeout only when expire() is called after the deadline', async () => {
    const clock = createFakeClock()
    const pm = pmResponseFor(csv(), { inferredAssumption: true })
    const stated = {
      ...pm,
      assumptions: (pm.assumptions as Record<string, unknown>[]).map((a) => ({
        ...a,
        source: 'stated_by_customer',
      })),
    }
    const { agent, runId, gate } = await paused(
      [intakeOf('synthetic-01'), { object: stated }, noFindings()],
      { clock, gateTimeout: { afterMs: 1_000, defaultOnTimeout: 'recommended' } },
    )
    expect(gate.defaultOnTimeout).toEqual({ optionId: 'approve' })
    expect(await agent.expire({ runId })).toMatchObject({ status: 'awaiting_human' })
    await clock.sleep?.(1_001)
    const result = expectStatus(await agent.expire({ runId }), 'completed')
    expect(result.spec.assumptions[0]).toMatchObject({
      source: 'stated_by_customer',
      needsConfirmation: false,
    })
    const stored = await agent.getRun(runId)
    expect(stored.decisions).toEqual([
      expect.objectContaining({
        gateId: gate.id,
        auto: true,
        decision: { schemaVersion: '1', type: 'choose', optionId: 'approve' },
      }),
    ])
    expect(stored.events.find((e) => e.type === 'gate_decided')?.payload).toMatchObject({
      auto: true,
    })
    expect(await agent.expire({ runId })).toEqual(result)
  })

  it('does not approve automatically when an inferred assumption needs a human to confirm it', async () => {
    const { clock, run } = timed({
      gateTimeout: { afterMs: 1_000, defaultOnTimeout: 'recommended' },
    })
    const { agent, runId, gate } = await run
    expect(gate.options.find((o) => o.recommended)?.id).toBe('approve')
    expect(gate.defaultOnTimeout).toBeUndefined()
    await clock.sleep?.(1_001)
    expect(await agent.expire({ runId })).toMatchObject({
      status: 'failed',
      reason: 'gate_timeout',
    })
  })

  it('goes on without a numeric target when its non-blocking gate times out', async () => {
    const clock = createFakeClock()
    const s = sample('synthetic-03')
    const { agent, model, runId, gate } = await paused(
      [intakeOf('synthetic-03'), pmOf('synthetic-03'), noFindings()],
      { clock, gateTimeout: { afterMs: 1_000 } },
      s.feedback,
    )
    expect(gate).toMatchObject({
      kind: 'missing_info',
      blocking: false,
      defaultOnTimeout: { optionId: 'approve' },
    })
    await clock.sleep?.(1_001)
    expectStatus(await agent.expire({ runId }), 'completed')
    expect(model.remaining).toBe(0)
    expect((await agent.getRun(runId)).decisions).toEqual([
      expect.objectContaining({
        auto: true,
        decision: expect.objectContaining({ optionId: 'approve' }),
      }),
    ])
  })

  it('never decides a risk gate automatically, even with defaultOnTimeout', async () => {
    const s = sample('synthetic-06')
    const clock = createFakeClock()
    const store = inMemoryStore()
    const { agent, runId, gate } = await paused(
      [intakeOf('synthetic-06'), pmOf('synthetic-06'), noFindings()],
      {
        clock,
        store,
        redactor: createDefaultRedactor(),
        gateTimeout: { afterMs: 1_000, defaultOnTimeout: 'recommended' },
      },
      s.feedback,
    )
    expect(gate.kind).toBe('risk')
    expect(gate.defaultOnTimeout).toBeUndefined()
    const run = await agent.getRun(runId)
    await store.save(
      {
        ...run,
        version: run.version + 1,
        gate: { ...gate, defaultOnTimeout: { optionId: 'approve' } },
      },
      { expectedVersion: run.version },
    )
    await clock.sleep?.(1_001)
    expect(await agent.expire({ runId })).toMatchObject({
      status: 'failed',
      reason: 'gate_timeout',
    })
    expect((await agent.getRun(runId)).decisions).toEqual([])
  })

  it('fails with gate_timeout when the handler answers after the deadline', async () => {
    const clock = createFakeClock()
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      {
        clock,
        gateTimeout: { afterMs: 1_000 },
        onHumanGate: async () => {
          await clock.sleep?.(5_000)
          return { type: 'choose', optionId: 'approve' }
        },
      },
    )
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'gate_timeout' })
  })

  it('leaves runs without a deadline alone and refuses runs that are not at a gate', async () => {
    const { agent, runId, gate } = await pausedAtDecision()
    expect(await agent.expire({ runId })).toMatchObject({ status: 'awaiting_human' })
    await agent.resume({ runId, gateId: gate.id, decision: approve() })
    expect(await agent.expire({ runId })).toMatchObject({ status: 'completed' })
    await expectCode(agent.expire({ runId: 'missing' }), 'run_not_found')

    const store = inMemoryStore()
    const other = await pausedAtDecision([], { store })
    const snapshot = await other.agent.getRun(other.runId)
    const { gate: _gate, ...rest } = snapshot
    await store.save(
      { ...rest, status: 'drafting', version: snapshot.version + 1 },
      {
        expectedVersion: snapshot.version,
      },
    )
    await expectCode(other.agent.expire({ runId: other.runId }), 'version_conflict')
  })
})

describe('the audit log', () => {
  it('only appends: earlier events are never rewritten', async () => {
    const { agent, runId, gate } = await pausedAtDecision([
      pmOf('synthetic-01'),
      findings(finding('low', 'terminology')),
    ])
    const before = (await agent.getRun(runId)).events
    await agent.resume({ runId, gateId: gate.id, decision: revise })
    const after = (await agent.getRun(runId)).events
    expect(after.slice(0, before.length)).toEqual(before)
    expect(after.length).toBeGreaterThan(before.length)
    expect(after.map((e) => e.seq)).toEqual(after.map((_, i) => i))
  })
})

describe('privacy', () => {
  it('redacts a human edit before sending it to the Critic and the PM', async () => {
    const { agent, model, runId, gate } = await pausedAtDecision(
      [findings(finding('high')), pmOf('synthetic-01'), noFindings()],
      { redactor: createDefaultRedactor() },
    )
    const draft = (await agent.getRun(runId)).specDraft
    if (!draft) throw new Error('no draft')
    const calls = model.calls.length
    const edited = {
      ...draft,
      problemStatement: `${draft.problemStatement} 連絡先は taro@example.com`,
      assumptions: [],
    }
    expectStatus(
      await agent.resume({
        runId,
        gateId: gate.id,
        decision: { type: 'edit', patch: JSON.stringify(edited) },
      }),
      'completed',
    )
    const sent = model.calls.slice(calls)
    expect(sent).toHaveLength(3)
    for (const call of sent) expect(call.prompt).not.toContain('taro@example.com')
    expect(sent[1]?.prompt).toContain('連絡先は')
    const run = await agent.getRun(runId)
    expect(run.events.find((e) => e.type === 'gate_decided')?.payload).toMatchObject({
      decision: { patch: expect.stringContaining('taro@example.com') },
    })
  })

  it('redacts the answer and the comment before sending them to the PM, but keeps them in the record', async () => {
    const { agent, model, runId, gate } = await pausedAtDecision(
      [pmOf('synthetic-01'), noFindings()],
      {
        redactor: createDefaultRedactor(),
      },
    )
    await agent.resume({
      runId,
      gateId: gate.id,
      decision: { type: 'choose', optionId: 'revise', comment: '連絡先は taro@example.com' },
    })
    expect(model.calls[3]?.prompt).toContain('連絡先は [EMAIL]')
    expect(model.calls[3]?.prompt).not.toContain('taro@example.com')
    const run = await agent.getRun(runId)
    expect(run.decisions[0]?.decision).toMatchObject({ comment: '連絡先は taro@example.com' })
  })
})
