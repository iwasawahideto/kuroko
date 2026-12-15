import { describe, expect, it, vi } from 'vitest'
import {
  createDefaultRedactor,
  KurokoError,
  type ModelPort,
  type RunResult,
  RunSnapshot,
  type RunStore,
  specLint,
  validateSpec,
} from '../../src'
import { inMemoryStore } from '../../src/adapters/memory'
import { CRITIC_SYSTEM_PROMPT } from '../../src/agents/critic/prompts'
import { INTAKE_SYSTEM_PROMPT } from '../../src/agents/intake/prompts'
import { PM_PROMPT_VERSION, PM_SYSTEM_PROMPT } from '../../src/agents/pm/prompts'
import { autoApprove, createFakeModel, type FakeModelResponse } from '../../src/testing'
import { feedbackSamples, sample } from '../agents/intake/load-fixtures'
import { createIds, finding, findings, noFindings, pmResponseFor, setup } from './helpers'

const csv = () => sample('synthetic-01')
const intakeOf = (id: string): FakeModelResponse => ({ object: sample(id).modelResponse })
const pmOf = (id: string, options?: Parameters<typeof pmResponseFor>[1]): FakeModelResponse => ({
  object: pmResponseFor(sample(id), options),
})

const expectStatus = <S extends RunResult['status']>(result: RunResult, status: S) => {
  expect(result.status).toBe(status)
  if (result.status !== status) throw new Error(JSON.stringify(result))
  return result as Extract<RunResult, { status: S }>
}

describe('start(): completed without a gate', () => {
  it('runs intake → pm → critic → finalize and records every checkpoint', async () => {
    const { agent, model, store } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01'),
      noFindings(),
    ])
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')

    expect(result.runId).toBe('id-1')
    expect(model.calls.map((c) => c.system)).toEqual([
      INTAKE_SYSTEM_PROMPT,
      PM_SYSTEM_PROMPT,
      CRITIC_SYSTEM_PROMPT,
    ])
    expect(result.spec).toMatchObject({
      specId: 'spec_id-1',
      version: 1,
      traceability: { feedbackIds: ['SYN-001'], factIds: ['F1'] },
      provenance: {
        runId: 'id-1',
        intakeVersion: 1,
        modelId: 'fake-model',
        promptVersion: PM_PROMPT_VERSION,
      },
    })
    expect(validateSpec(result.spec)).toEqual({ ok: true, spec: result.spec })

    const run = await agent.getRun(result.runId)
    expect(RunSnapshot.safeParse(run).success).toBe(true)
    expect(run).toMatchObject({
      status: 'completed',
      attempts: { intake: 1, pm: 1, critic: 1 },
      decisions: [],
      critique: { findings: [] },
    })
    expect(run.spec).toEqual(result.spec)
    expect(run.events.map((e) => e.type)).toEqual([
      'run_started',
      'stage_started',
      'stage_completed',
      'stage_started',
      'stage_completed',
      'stage_started',
      'critique_recorded',
      'run_completed',
    ])
    expect(run.events.map((e) => e.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(new Set(run.events.map((e) => e.inputHash))).toEqual(new Set([run.inputHash]))
    expect(run.version).toBeGreaterThan(1)
    expect(await store.list({ status: 'completed' })).toHaveLength(1)
  })

  it('never stores the original feedback text or meta', async () => {
    const s = csv()
    const { agent } = setup([intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()])
    const result = await agent.start({
      feedback: { ...s.feedback, meta: { tenant: 'tenant-secret-42' } },
    })
    const stored = JSON.stringify(await agent.getRun(result.runId))
    expect(stored).not.toContain(s.feedback.text)
    expect(stored).not.toContain('tenant-secret-42')
    expect(stored).toContain('"inputHash":"sha256:')
  })

  it('uses the source id, or the run id when there is none, as the feedback id', async () => {
    const s = csv()
    const { agent } = setup([intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()])
    const { source } = s.feedback
    const result = expectStatus(
      await agent.start({ feedback: { ...s.feedback, source: { ...source, id: undefined } } }),
      'completed',
    )
    expect(result.spec.traceability.feedbackIds).toEqual(['id-1'])
  })

  it('reviews with judgeModel when one is configured', async () => {
    const judge = createFakeModel([noFindings()], { modelId: 'judge' })
    const { agent, model } = setup([intakeOf('synthetic-01'), pmOf('synthetic-01')], {
      judgeModel: judge,
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(model.calls).toHaveLength(2)
    expect(judge.calls.map((c) => c.system)).toEqual([CRITIC_SYSTEM_PROMPT])
    expect(result.spec.provenance.modelId).toBe('fake-model')
    const run = await agent.getRun(result.runId)
    expect(run.events.find((e) => e.type === 'critique_recorded')?.modelId).toBe('judge')
  })
})

describe('start(): the critic loop', () => {
  it('lets the PM resolve a high finding in the second round', async () => {
    const { agent, model } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01'),
      findings(finding('high'), finding('low', 'terminology')),
      pmOf('synthetic-01'),
      noFindings(),
    ])
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(result.spec.version).toBe(2)
    expect(model.calls[3]?.prompt).toContain('contradiction の指摘')
    expect(model.calls[3]?.prompt).toContain('Your previous draft is below')
    const run = await agent.getRun(result.runId)
    expect(run.attempts).toEqual({ intake: 1, pm: 2, critic: 2 })
    expect(run.events.filter((e) => e.type === 'spec_revised')).toHaveLength(1)
    expect(run.events.filter((e) => e.type === 'critique_recorded').map((e) => e.payload)).toEqual([
      expect.objectContaining({ round: 1, high: 1, low: 1 }),
      expect.objectContaining({ round: 2, high: 0 }),
    ])
  })

  it('stops after two rounds and calls the gate hook when a high finding remains', async () => {
    const onHumanGate = vi.fn(async () => undefined)
    const { agent, model } = setup(
      [
        intakeOf('synthetic-01'),
        pmOf('synthetic-01'),
        findings(finding('high')),
        pmOf('synthetic-01'),
        findings(finding('high')),
      ],
      { onHumanGate },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    expect(model.remaining).toBe(0)
    expect(model.calls).toHaveLength(5)
    expect(onHumanGate).toHaveBeenCalledOnce()
    expect(onHumanGate).toHaveBeenCalledWith(result.gate, {
      runId: result.runId,
      draft: (await agent.getRun(result.runId)).specDraft,
    })
    expect(result.gate).toMatchObject({
      kind: 'conflict',
      blocking: true,
      options: [
        expect.objectContaining({ id: 'approve', recommended: false }),
        expect.objectContaining({ id: 'revise', recommended: true }),
      ],
      evidence: ['F1'],
    })
    expect(result.gate.question).toContain('CR1: contradiction の指摘')
    const run = await agent.getRun(result.runId)
    expect(run.status).toBe('awaiting_human')
    expect(run.gate).toEqual(result.gate)
    expect(run.decisions).toEqual([])
  })

  it('finalizes when only medium or low findings remain after two rounds', async () => {
    const { agent } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01'),
      findings(finding('medium', 'missing')),
      pmOf('synthetic-01'),
      findings(finding('low', 'terminology')),
    ])
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect((await agent.getRun(result.runId)).critique?.findings).toHaveLength(1)
  })
})

describe('start(): human gates', () => {
  it('fails with no_human_gate_handler instead of approving when no handler is set', async () => {
    const { agent } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01', { inferredAssumption: true }),
      noFindings(),
    ])
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toEqual({
      schemaVersion: '1',
      status: 'failed',
      runId: 'id-1',
      reason: 'no_human_gate_handler',
    })
    const run = await agent.getRun('id-1')
    expect(run.gate?.kind).toBe('decision')
    expect(run.spec).toBeUndefined()
    expect(run.events.map((e) => e.type).slice(-2)).toEqual(['gate_opened', 'run_failed'])
  })

  it('completes through autoApprove and records the decision', async () => {
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { defaultAssumption: true }), noFindings()],
      { onHumanGate: autoApprove() },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(result.spec.assumptions).toEqual([
      expect.objectContaining({
        id: 'A1',
        source: 'stated_by_stakeholder',
        needsConfirmation: false,
      }),
    ])
    const run = await agent.getRun(result.runId)
    expect(run.decisions).toEqual([
      {
        gateId: 'id-2',
        gateKind: 'decision',
        decision: {
          schemaVersion: '1',
          type: 'choose',
          optionId: 'approve',
          decidedBy: 'autoApprove',
        },
        decidedAt: expect.any(String),
        auto: false,
      },
    ])
    expect(run.gate).toBeUndefined()
    const decided = run.events.find((e) => e.type === 'gate_decided')
    expect(decided?.payload).toEqual(run.decisions[0])
    expect(run.events.map((e) => e.type).slice(-4)).toEqual([
      'critique_recorded',
      'gate_opened',
      'gate_decided',
      'run_completed',
    ])
  })

  it('leaves approving an unconfirmed inferred assumption to a human even with autoApprove', async () => {
    const handler = vi.fn(autoApprove())
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { onHumanGate: handler },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    expect(handler).toHaveBeenCalledOnce()
    expect(result.gate).toMatchObject({
      kind: 'decision',
      options: [expect.objectContaining({ id: 'approve', recommended: true }), expect.anything()],
    })
    const run = await agent.getRun(result.runId)
    expect(run.decisions).toEqual([])
    expect(run.specDraft?.assumptions).toEqual([
      expect.objectContaining({ id: 'A1', source: 'inferred', needsConfirmation: true }),
    ])
  })

  it('cancels the run when the handler rejects', async () => {
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { onHumanGate: async () => ({ type: 'reject', reason: '対応しない' }) },
    )
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toEqual({
      schemaVersion: '1',
      status: 'cancelled',
      runId: 'id-1',
      reason: '対応しない',
    })
    const run = await agent.getRun('id-1')
    expect(run).toMatchObject({ status: 'cancelled', cancelReason: '対応しない' })
    expect(run.gate).toBeUndefined()
    expect(run.decisions).toHaveLength(1)
  })

  it.each([
    ['choose revise', { type: 'choose', optionId: 'revise', comment: 'A1 を外して' } as const],
    ['answer', { type: 'answer', text: 'A1 は正しくない' } as const],
  ])('applies a %s decision from the handler right away', async (_, decision) => {
    const { agent, model } = setup(
      [
        intakeOf('synthetic-01'),
        pmOf('synthetic-01', { inferredAssumption: true }),
        noFindings(),
        pmOf('synthetic-01'),
        noFindings(),
      ],
      { onHumanGate: async () => decision },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(result.spec.version).toBe(2)
    expect(model.calls[3]?.prompt).toContain('The product team made these decisions')
    const run = await agent.getRun(result.runId)
    expect(run.decisions.map((d) => [d.gateId, d.decision.type])).toEqual([['id-2', decision.type]])
    expect(run.events.map((e) => e.type).slice(-7)).toEqual([
      'gate_opened',
      'gate_decided',
      'stage_started',
      'spec_revised',
      'stage_started',
      'critique_recorded',
      'run_completed',
    ])
  })

  it('rejects an edit from the handler that is not a valid spec and keeps the checkpoint', async () => {
    const { agent, store } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { onHumanGate: async () => ({ type: 'edit', patch: '{}' }) },
    )
    await expect(agent.start({ feedback: csv().feedback })).rejects.toMatchObject({
      code: 'invalid_human_decision',
    })
    const run = await store.load('id-1')
    expect(run).toMatchObject({ status: 'awaiting_human', decisions: [] })
  })

  it('hands the handler a copy of the gate so that changing it does not change the run', async () => {
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      {
        onHumanGate: async (gate) => {
          gate.options.length = 0
          gate.title = 'changed'
          return undefined
        },
      },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    expect(result.gate.title).toBe('Spec 草案の確認')
    expect((await agent.getRun(result.runId)).gate?.options).toHaveLength(2)
  })

  it('rejects a decision for an option the gate does not have and keeps the checkpoint', async () => {
    const { agent, store } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { onHumanGate: async () => ({ type: 'choose', optionId: 'nope' }) },
    )
    await expect(agent.start({ feedback: csv().feedback })).rejects.toMatchObject({
      code: 'invalid_human_decision',
    })
    expect((await store.load('id-1'))?.status).toBe('awaiting_human')
  })

  it('opens a blocking missing_info gate for blocking open questions and does not offer approval', async () => {
    const s = sample('synthetic-09')
    const intake = s.modelResponse as { unknowns: Record<string, unknown>[] }
    const withoutOptions = {
      ...s.modelResponse,
      unknowns: intake.unknowns.map((u) => ({ ...u, suggestedOptions: [] })),
    }
    const { agent } = setup([{ object: withoutOptions }, pmOf('synthetic-09'), noFindings()], {
      onHumanGate: autoApprove(),
    })
    const result = expectStatus(
      await agent.start({ feedback: sample('synthetic-09').feedback }),
      'awaiting_human',
    )
    expect(result.gate).toMatchObject({ kind: 'missing_info', blocking: true, options: [] })
    expect(result.gate.question).toContain('SCIM')
  })

  it('opens a risk gate that autoApprove does not decide', async () => {
    const s = sample('synthetic-06')
    const handler = vi.fn(autoApprove())
    const { agent } = setup([intakeOf('synthetic-06'), pmOf('synthetic-06'), noFindings()], {
      onHumanGate: handler,
      redactor: createDefaultRedactor(),
    })
    const result = expectStatus(await agent.start({ feedback: s.feedback }), 'awaiting_human')
    expect(result.gate.kind).toBe('risk')
    expect(handler).toHaveBeenCalledOnce()
    expect((await agent.getRun(result.runId)).decisions).toEqual([])
  })

  it('opens a decision gate that recommends revising when intake confidence is low', async () => {
    const s = csv()
    const { agent } = setup(
      [{ object: { ...s.modelResponse, confidence: 0.3 } }, pmOf('synthetic-01'), noFindings()],
      { onHumanGate: async () => undefined },
    )
    const result = expectStatus(await agent.start({ feedback: s.feedback }), 'awaiting_human')
    expect(result.gate.kind).toBe('decision')
    expect(result.gate.options.find((o) => o.recommended)?.id).toBe('revise')
    expect(result.gate.contextSummary).toContain('0.3')
  })
})

describe('start(): insufficient feedback', () => {
  it('opens a missing_info gate and waits in needs_input', async () => {
    const s = sample('synthetic-04')
    const { agent, model } = setup([intakeOf('synthetic-04')], { onHumanGate: autoApprove() })
    const result = expectStatus(await agent.start({ feedback: s.feedback }), 'awaiting_human')
    expect(model.calls).toHaveLength(1)
    expect(result.gate).toMatchObject({ kind: 'missing_info', blocking: true, options: [] })
    expect(result.gate.question).toContain('どの画面・操作で')
    const run = await agent.getRun(result.runId)
    expect(run.status).toBe('needs_input')
    expect(run.triage).toBeUndefined()
    expect(run.attempts).toEqual({ intake: 1, pm: 0, critic: 0 })
  })

  it('fails with no_human_gate_handler when no handler is set', async () => {
    const { agent } = setup([intakeOf('synthetic-10')])
    const result = await agent.start({ feedback: sample('synthetic-10').feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'no_human_gate_handler' })
    expect((await agent.getRun(result.runId)).gate?.kind).toBe('missing_info')
  })

  it('cancels when the human rejects the question', async () => {
    const { agent } = setup([intakeOf('synthetic-04')], {
      onHumanGate: async () => ({ type: 'reject', reason: 'spam' }),
    })
    const result = await agent.start({ feedback: sample('synthetic-04').feedback })
    expect(result).toMatchObject({ status: 'cancelled', reason: 'spam' })
  })

  it('re-runs intake with the answer and continues to the spec', async () => {
    const answer = csv().feedback.text
    const { agent, model } = setup(
      [intakeOf('synthetic-04'), intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()],
      { onHumanGate: async () => ({ type: 'answer', text: answer }) },
    )
    const result = expectStatus(
      await agent.start({ feedback: sample('synthetic-04').feedback }),
      'completed',
    )
    expect(model.calls[1]?.prompt).toContain('なんか使いにくい')
    expect(model.calls[1]?.prompt).toContain('追加情報（人間ゲートでの回答）:')
    expect(model.calls[1]?.prompt).toContain('日本語の列がすべて文字化けします')
    const run = await agent.getRun(result.runId)
    expect(run.attempts).toEqual({ intake: 2, pm: 1, critic: 1 })
    expect(result.spec.provenance.intakeVersion).toBe(2)
    expect(run.triage?.facts.map((f) => f.id)).toEqual(['F1', 'F2', 'F3'])
  })
})

describe('start(): failures', () => {
  it('fails with invalid_model_output when intake output stays invalid', async () => {
    const { agent } = setup([{ object: {} }, { object: {} }])
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'invalid_model_output' })
  })

  it('fails with model_unavailable when the model keeps failing', async () => {
    const unavailable = { error: new KurokoError('model_unavailable', 'down') }
    const { agent } = setup([unavailable, unavailable, unavailable, unavailable])
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'model_unavailable' })
  })

  it('fails when the draft still breaks SpecLint after one regeneration', async () => {
    const vague = pmResponseFor(csv())
    const [ac] = vague.acceptanceCriteria as { then: string }[]
    if (ac) ac.then = '使いやすくなる'
    const { agent } = setup([intakeOf('synthetic-01'), { object: vague }, { object: vague }])
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({
      status: 'failed',
      reason: 'invalid_model_output',
      detail: expect.stringContaining('AC_UNVERIFIABLE'),
    })
  })

  it('sends the previous draft to a gate when the revision cannot be generated', async () => {
    const onHumanGate = vi.fn(async () => undefined)
    const { agent } = setup(
      [
        intakeOf('synthetic-01'),
        pmOf('synthetic-01'),
        findings(finding('medium', 'missing')),
        { object: {} },
        { object: {} },
      ],
      { onHumanGate },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    expect(result.gate).toMatchObject({ kind: 'decision' })
    expect(result.gate.question).toContain('CR1: missing の指摘')
    const run = await agent.getRun(result.runId)
    expect(run.specDraft?.version).toBe(1)
    expect(run.attempts).toEqual({ intake: 1, pm: 2, critic: 1 })
    expect(run.events.map((e) => e.type).slice(-4)).toEqual([
      'critique_recorded',
      'stage_started',
      'stage_completed',
      'gate_opened',
    ])
    expect(run.events.at(-2)?.payload).toMatchObject({
      stage: 'pm',
      round: 1,
      outcome: 'failed',
      reason: 'invalid_model_output',
    })
  })

  it('sends the previous draft to a gate when the revision still fails the checks', async () => {
    const vague = pmResponseFor(csv())
    const [ac] = vague.acceptanceCriteria as { then: string }[]
    if (ac) ac.then = '使いやすくなる'
    const { agent } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01'),
      findings(finding('high')),
      { object: vague },
      { object: vague },
    ])
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'no_human_gate_handler' })
    const run = await agent.getRun(result.runId)
    expect(run.gate?.kind).toBe('conflict')
    expect(run.specDraft?.version).toBe(1)
    const revision = run.events.find((e) => e.payload.outcome === 'rejected')
    expect(revision?.payload).toMatchObject({ issues: ['AC_UNVERIFIABLE'] })
  })

  it('has the PM take out how to build the change when the critic reports it', async () => {
    const draft = pmResponseFor(csv()) as { acceptanceCriteria: { then: string }[] }
    const decidesHow = {
      ...draft,
      acceptanceCriteria: draft.acceptanceCriteria.map((ac) => ({
        ...ac,
        then: `${ac.then}。書き出しは ExportButton コンポーネントに分けて作る`,
      })),
    }
    const { agent, model } = setup([
      intakeOf('synthetic-01'),
      { object: decidesHow },
      {
        object: {
          findings: [
            {
              id: 'x',
              aspect: 'scope_creep',
              severity: 'medium',
              message: 'AC-1 が部品の分け方まで決めている',
              targetIds: ['AC-1'],
            },
          ],
        },
      },
      pmOf('synthetic-01'),
      noFindings(),
    ])
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(model.calls[2]?.system).toBe(CRITIC_SYSTEM_PROMPT)
    expect(model.calls[2]?.prompt).toContain('ExportButton コンポーネント')
    expect(model.calls[3]).toMatchObject({ system: PM_SYSTEM_PROMPT })
    expect(PM_SYSTEM_PROMPT).toContain('Never decide how to build it')
    expect(model.calls[3]?.prompt).toContain('AC-1 が部品の分け方まで決めている')
    expect(result.spec.version).toBe(2)
    expect(JSON.stringify(result.spec.acceptanceCriteria)).not.toContain('ExportButton')
  })

  it('does not revise for low findings only', async () => {
    const { agent, model } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01'),
      findings(finding('low', 'terminology')),
    ])
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(result.spec.version).toBe(1)
    expect(model.calls).toHaveLength(3)
  })

  it('fails when the critic output stays invalid', async () => {
    const { agent } = setup([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01'),
      { object: {} },
      { object: {} },
    ])
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'invalid_model_output' })
    expect((await agent.getRun(result.runId)).specDraft).toBeDefined()
  })

  it('throws invalid_input for malformed feedback without creating a run', async () => {
    const { agent, store } = setup([])
    await expect(
      agent.start({ feedback: { source: { kind: 'chat' }, text: '' } }),
    ).rejects.toMatchObject({ name: 'KurokoError', code: 'invalid_input' })
    expect(await store.list()).toEqual([])
  })

  it('stops with the abort reason and leaves the last checkpoint', async () => {
    const controller = new AbortController()
    const model = createFakeModel([intakeOf('synthetic-01')])
    const wrapped: ModelPort = {
      async generateObject(args) {
        const result = await model.generateObject(args)
        controller.abort(new Error('stop'))
        return result
      },
    }
    const store = inMemoryStore()
    const { agent } = setup([], { model: wrapped, store })
    await expect(
      agent.start({ feedback: csv().feedback, signal: controller.signal }),
    ).rejects.toThrow('stop')
    expect((await store.load('id-1'))?.status).toBe('drafting')
  })

  it('does not create a run when the signal is already aborted', async () => {
    const { agent, store, model } = setup([intakeOf('synthetic-01')])
    await expect(
      agent.start({ feedback: csv().feedback, signal: AbortSignal.abort(new Error('early')) }),
    ).rejects.toThrow('early')
    expect(await store.list()).toEqual([])
    expect(model.calls).toHaveLength(0)
  })

  it.each([
    ['finalizing', {}],
    ['opening a gate', { inferredAssumption: true }],
  ])('stops before %s when the signal is aborted during the last critique', async (_, options) => {
    const controller = new AbortController()
    const model = createFakeModel([
      intakeOf('synthetic-01'),
      pmOf('synthetic-01', options),
      noFindings(),
    ])
    const wrapped: ModelPort = {
      async generateObject(args) {
        const result = await model.generateObject(args)
        if (model.remaining === 0) controller.abort(new Error('stop'))
        return result
      },
    }
    const onHumanGate = vi.fn(async () => undefined)
    const { agent, store } = setup([], { model: wrapped, onHumanGate })
    await expect(
      agent.start({ feedback: csv().feedback, signal: controller.signal }),
    ).rejects.toThrow('stop')
    const run = await store.load('id-1')
    expect(run?.status).toBe('critiquing')
    expect(run?.gate).toBeUndefined()
    expect(onHumanGate).not.toHaveBeenCalled()
  })

  it('passes the abort signal to the gate handler', async () => {
    const controller = new AbortController()
    const onHumanGate = vi.fn(async () => undefined)
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { onHumanGate },
    )
    await agent.start({ feedback: csv().feedback, signal: controller.signal })
    expect(onHumanGate).toHaveBeenCalledWith(expect.anything(), {
      runId: 'id-1',
      draft: expect.objectContaining({ assumptions: [expect.objectContaining({ id: 'A1' })] }),
      signal: controller.signal,
    })
  })
})

describe('start(): concurrent updates', () => {
  it('returns cancelled when the run is cancelled while the handler is deciding', async () => {
    let cancel: (runId: string) => Promise<RunResult> = async () => {
      throw new Error('not wired')
    }
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      {
        onHumanGate: async (_, ctx) => {
          await cancel(ctx.runId)
          return { type: 'choose', optionId: 'approve' }
        },
      },
    )
    cancel = (runId) => agent.cancel({ runId, reason: '別チケットで対応' })
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toEqual({
      schemaVersion: '1',
      status: 'cancelled',
      runId: 'id-1',
      reason: '別チケットで対応',
    })
    const run = await agent.getRun('id-1')
    expect(run.decisions).toEqual([])
    expect(run.spec).toBeUndefined()
  })

  it('returns cancelled when the handler cancels the run and then defers', async () => {
    let cancel: (runId: string) => Promise<RunResult> = async () => {
      throw new Error('not wired')
    }
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      {
        onHumanGate: async (_, ctx) => {
          await cancel(ctx.runId)
          return undefined
        },
      },
    )
    cancel = (runId) => agent.cancel({ runId, reason: '別チケットで対応' })
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toEqual({
      schemaVersion: '1',
      status: 'cancelled',
      runId: 'id-1',
      reason: '別チケットで対応',
    })
    expect((await agent.getRun('id-1')).status).toBe('cancelled')
  })

  it('returns cancelled with unique event seqs when the run is cancelled during intake', async () => {
    let cancel: () => Promise<RunResult> = async () => {
      throw new Error('not wired')
    }
    const model = createFakeModel([intakeOf('synthetic-01')])
    const wrapped: ModelPort = {
      async generateObject(args) {
        await cancel()
        return model.generateObject(args)
      },
    }
    const { agent } = setup([], { model: wrapped })
    cancel = () => agent.cancel({ runId: 'id-1', reason: '取り下げ' })
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'cancelled', reason: '取り下げ' })
    const run = await agent.getRun('id-1')
    expect(run.triage).toBeUndefined()
    expect(run.events.map((e) => [e.seq, e.type])).toEqual([
      [0, 'run_started'],
      [1, 'stage_started'],
      [2, 'run_cancelled'],
    ])
  })

  it('returns the settled run when marking it failed also conflicts', async () => {
    const inner = inMemoryStore()
    let saves = 0
    const store: RunStore = {
      ...inner,
      save: async (snapshot, opts) => {
        saves++
        const current = await inner.load(snapshot.id)
        if (saves === 3 && current) {
          await inner.save(
            { ...current, version: current.version + 1 },
            { expectedVersion: current.version },
          )
        }
        if (snapshot.status === 'failed' && current) {
          const latest = (await inner.load(snapshot.id)) ?? current
          await inner.save(
            { ...latest, status: 'cancelled', version: latest.version + 1 },
            { expectedVersion: latest.version },
          )
          throw new KurokoError('version_conflict', 'busy')
        }
        return inner.save(snapshot, opts)
      },
    }
    const { agent } = setup([intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()], {
      store,
    })
    expect(await agent.start({ feedback: csv().feedback })).toMatchObject({ status: 'cancelled' })
  })

  it('rethrows the conflict when the run is still moving after marking it failed conflicts', async () => {
    const inner = inMemoryStore()
    let saves = 0
    const store: RunStore = {
      ...inner,
      save: async (snapshot, opts) => {
        saves++
        if (saves === 3 || snapshot.status === 'failed') {
          throw new KurokoError('version_conflict', 'busy')
        }
        return inner.save(snapshot, opts)
      },
    }
    const { agent } = setup([intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()], {
      store,
    })
    await expect(agent.start({ feedback: csv().feedback })).rejects.toMatchObject({
      code: 'version_conflict',
    })
  })

  it('fails with concurrent_update when someone else changes a running run', async () => {
    const inner = inMemoryStore()
    let saves = 0
    const store: RunStore = {
      ...inner,
      save: async (snapshot, opts) => {
        saves++
        if (saves === 3) {
          const current = await inner.load(snapshot.id)
          if (current)
            await inner.save(
              { ...current, version: current.version + 1 },
              { expectedVersion: current.version },
            )
        }
        return inner.save(snapshot, opts)
      },
    }
    const { agent } = setup([intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()], {
      store,
    })
    const result = await agent.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'concurrent_update' })
    expect((await agent.getRun('id-1')).status).toBe('failed')
  })
})

describe('cancel() and getRun()', () => {
  it('cancels a waiting run once and returns the same result afterwards', async () => {
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { onHumanGate: async () => undefined },
    )
    const { runId } = await agent.start({ feedback: csv().feedback })
    const cancelled = await agent.cancel({ runId })
    expect(cancelled).toEqual({ schemaVersion: '1', status: 'cancelled', runId })
    expect(await agent.cancel({ runId, reason: 'again' })).toEqual(cancelled)
    const run = await agent.getRun(runId)
    expect(run.status).toBe('cancelled')
    expect(run.events.filter((e) => e.type === 'run_cancelled')).toHaveLength(1)
  })

  it('returns the result of a run that already finished', async () => {
    const { agent } = setup([intakeOf('synthetic-01'), pmOf('synthetic-01'), noFindings()])
    const completed = await agent.start({ feedback: csv().feedback })
    expect(await agent.cancel({ runId: completed.runId })).toEqual(completed)
  })

  it('retries once when the run changes between load and save', async () => {
    const inner = inMemoryStore()
    let conflicts = 1
    const store: RunStore = {
      ...inner,
      save: async (snapshot, opts) => {
        if (snapshot.status === 'cancelled' && conflicts-- > 0) {
          throw new KurokoError('version_conflict', 'busy')
        }
        return inner.save(snapshot, opts)
      },
    }
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { store, onHumanGate: async () => undefined },
    )
    const { runId } = await agent.start({ feedback: csv().feedback })
    expect(await agent.cancel({ runId })).toMatchObject({ status: 'cancelled' })
  })

  it('gives up after a second conflict', async () => {
    const inner = inMemoryStore()
    const store: RunStore = {
      ...inner,
      save: async (snapshot, opts) => {
        if (snapshot.status === 'cancelled') throw new KurokoError('version_conflict', 'busy')
        return inner.save(snapshot, opts)
      },
    }
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { store, onHumanGate: async () => undefined },
    )
    const { runId } = await agent.start({ feedback: csv().feedback })
    await expect(agent.cancel({ runId })).rejects.toMatchObject({ code: 'version_conflict' })
  })

  it('throws run_not_found for an unknown run', async () => {
    const { agent } = setup([])
    await expect(agent.getRun('missing')).rejects.toMatchObject({ code: 'run_not_found' })
    await expect(agent.cancel({ runId: 'missing' })).rejects.toMatchObject({
      code: 'run_not_found',
    })
  })
})

describe('start(): the synthetic feedback samples', () => {
  const expected: Record<string, { status: RunResult['status']; kind?: string }> = {
    'synthetic-01': { status: 'completed' },
    'synthetic-02': { status: 'awaiting_human', kind: 'risk' },
    'synthetic-03': { status: 'completed' },
    'synthetic-04': { status: 'awaiting_human', kind: 'missing_info' },
    'synthetic-05': { status: 'awaiting_human', kind: 'decision' },
    'synthetic-06': { status: 'awaiting_human', kind: 'risk' },
    'synthetic-07': { status: 'completed' },
    'synthetic-08': { status: 'completed' },
    'synthetic-09': { status: 'awaiting_human', kind: 'decision' },
    'synthetic-10': { status: 'awaiting_human', kind: 'missing_info' },
  }

  const runSample = async (s: ReturnType<typeof feedbackSamples>[number]) => {
    const insufficient = s.expected.kind === 'insufficient'
    const responses: FakeModelResponse[] = insufficient
      ? [{ object: s.modelResponse }]
      : [
          { object: s.modelResponse },
          { object: pmResponseFor(s, { defaultAssumption: true }) },
          noFindings(),
        ]
    const { agent, store } = setup(responses, {
      onHumanGate: autoApprove(),
      redactor: createDefaultRedactor(),
    })
    const result = await agent.start({ feedback: s.feedback })
    return { result, run: await store.load(result.runId), agent }
  }

  it('covers all ten samples', () => {
    expect(feedbackSamples().map((s) => s.id)).toEqual(Object.keys(expected))
  })

  it.each(feedbackSamples().map((s) => [s.id, s] as const))(
    '%s: ends in completed or awaiting_human without throwing',
    async (id, s) => {
      const { result, run } = await runSample(s)
      expect(result.status).toBe(expected[id]?.status)
      if (result.status === 'awaiting_human') expect(result.gate.kind).toBe(expected[id]?.kind)
      expect(RunSnapshot.safeParse(run).success).toBe(true)
      if (!run?.triage || !run.specDraft) return

      const draft = run.specDraft
      const factIds = new Set(run.triage.facts.map((f) => f.id))
      expect(
        specLint(draft, { phase: 'draft', triage: run.triage }).filter(
          (i) => i.severity === 'error',
        ),
      ).toEqual([])
      expect(draft.outOfScope.length).toBeGreaterThanOrEqual(1)
      expect(draft.priorityRules.length).toBeGreaterThanOrEqual(3)
      for (const ac of draft.acceptanceCriteria) {
        expect(ac.factIds.length).toBeGreaterThan(0)
        for (const factId of ac.factIds) expect(factIds.has(factId)).toBe(true)
      }
      if (result.status === 'completed') {
        expect(
          validateSpec(result.spec, { triage: run.triage, feedback: { text: s.feedback.text } }).ok,
        ).toBe(true)
        expect(result.spec.provenance.runId).toBe(result.runId)
      }
    },
  )

  it.each([
    ['synthetic-03', '一括承認ボタン'],
    ['synthetic-09', 'Okta SSO'],
  ])(
    '%s: keeps the customer-proposed means out of the requirements with a recorded reason',
    async (id, means) => {
      const { run } = await runSample(sample(id))
      const draft = run?.specDraft
      if (!draft || !run?.triage) throw new Error('no draft')
      expect(run.triage.requestedSolutions.length).toBeGreaterThan(0)
      const requirements = JSON.stringify([draft.goals, draft.acceptanceCriteria])
      expect(requirements).not.toContain(means)
      const rejected = draft.outOfScope.find((o) =>
        o.statement.includes(means.split(' ').at(-1) ?? means),
      )
      expect(rejected?.reason).toBeTruthy()
      const decisions = run.events.find(
        (e) => e.type === 'stage_completed' && e.payload.stage === 'pm',
      )?.payload.requestedSolutionDecisions
      expect(decisions).toEqual([{ solutionId: 'S1', adopted: false, rationaleId: rejected?.id }])
    },
  )

  it('is deterministic: the same input and responses produce the same spec and run', async () => {
    const s = sample('synthetic-03')
    const a = await runSample(s)
    const b = await runSample(s)
    expect(a.result).toEqual(b.result)
    expect(a.run).toEqual(b.run)
    const completed = expectStatus(a.result, 'completed')
    expect(JSON.stringify(completed.spec)).toBe(
      JSON.stringify(expectStatus(b.result, 'completed').spec),
    )
  })

  it('uses the injected id generator for run and gate ids', async () => {
    const ids = createIds()
    const { agent } = setup(
      [intakeOf('synthetic-01'), pmOf('synthetic-01', { inferredAssumption: true }), noFindings()],
      { idGenerator: ids, onHumanGate: async () => undefined },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    expect([result.runId, result.gate.id]).toEqual(['id-1', 'id-2'])
  })
})
