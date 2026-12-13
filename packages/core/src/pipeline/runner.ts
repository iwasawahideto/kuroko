import { detectLanguage, type OutputLanguage } from '../agents/boundary'
import { critiqueSpec } from '../agents/critic'
import { CRITIC_PROMPT_VERSION } from '../agents/critic/prompts'
import { runIntake } from '../agents/intake'
import { draftSpec, type PmOutcome } from '../agents/pm'
import { PM_PROMPT_VERSION } from '../agents/pm/prompts'
import type { DraftIssue } from '../agents/pm/verify'
import {
  type CritiqueReport,
  type DecisionRecord,
  FeedbackInput,
  type FeedbackInputInit,
  HumanDecision,
  HumanGate,
  type RunEvent,
  type RunEventType,
  type RunFailureReason,
  type RunResult,
  type RunSnapshot,
  type RunStatus,
  SCHEMA_VERSION,
  type SpecDraft,
  type TriageResult,
} from '../contracts'
import { isKurokoError, KurokoError } from '../errors'
import { validateSpec } from '../lint/validate'
import type {
  Clock,
  HumanGateContext,
  HumanGateHandler,
  IdGenerator,
  Logger,
  ModelPort,
  Redactor,
  RunStore,
} from '../ports'
import { computeInputHash } from '../privacy/hash'
import {
  APPROVE_OPTION_ID,
  approveDraft,
  type GateCandidate,
  intakeGate,
  isGateBudgetExceeded,
  reviewGate,
} from './gates'
import { formatIssues } from './generate'
import { canTransition, isTerminal } from './machine'

export const MAX_CRITIC_ROUNDS = 2
const TERMINAL_EVENT_ATTEMPTS = 3

export interface RunnerDeps {
  model: ModelPort
  criticModel: ModelPort
  store: RunStore
  onHumanGate?: HumanGateHandler
  redactor?: Redactor
  logger?: Logger
  clock: Clock
  idGenerator: IdGenerator
  maxHumanGates: number
}

export type HumanGateOutcome =
  | { type: 'decided'; decision: HumanDecision }
  | { type: 'deferred' }
  | { type: 'failed'; reason: Extract<RunFailureReason, 'no_human_gate_handler'> }

export async function dispatchHumanGate(
  handler: HumanGateHandler | undefined,
  gate: HumanGate,
  ctx: HumanGateContext,
): Promise<HumanGateOutcome> {
  if (!handler) return { type: 'failed', reason: 'no_human_gate_handler' }
  const returned = await handler(gate, ctx)
  if (returned === undefined) return { type: 'deferred' }
  const parsed = HumanDecision.safeParse(returned)
  if (!parsed.success) {
    throw new KurokoError(
      'invalid_human_decision',
      `onHumanGate returned an invalid decision for gate "${gate.id}"`,
      { cause: parsed.error },
    )
  }
  const decision = parsed.data
  if (decision.type === 'choose' && !gate.options.some((o) => o.id === decision.optionId)) {
    throw new KurokoError(
      'invalid_human_decision',
      `onHumanGate chose option "${decision.optionId}", which gate "${gate.id}" does not have`,
    )
  }
  return { type: 'decided', decision }
}

export const resultOf = (run: RunSnapshot): RunResult => {
  const base = { schemaVersion: SCHEMA_VERSION, runId: run.id }
  if (run.status === 'completed' && run.spec)
    return { ...base, status: 'completed', spec: run.spec }
  if (run.status === 'failed' && run.failure) {
    return {
      ...base,
      status: 'failed',
      reason: run.failure.reason,
      ...(run.failure.detail !== undefined && { detail: run.failure.detail }),
    }
  }
  if (run.status === 'cancelled') {
    return {
      ...base,
      status: 'cancelled',
      ...(run.cancelReason !== undefined && { reason: run.cancelReason }),
    }
  }
  if (run.gate && (run.status === 'awaiting_human' || run.status === 'needs_input')) {
    return { ...base, status: 'awaiting_human', gate: run.gate }
  }
  throw new Error(`run "${run.id}" has no result while it is ${run.status}`)
}

const withoutGate = ({ gate: _gate, ...rest }: RunSnapshot): RunSnapshot => rest

const isVersionConflict = (error: unknown): boolean =>
  isKurokoError(error) && error.code === 'version_conflict'

const isSettled = (run: RunSnapshot): boolean =>
  isTerminal(run.status) ||
  (run.gate !== undefined && (run.status === 'awaiting_human' || run.status === 'needs_input'))

const gatesOpened = (run: RunSnapshot): number =>
  run.events.filter((event) => event.type === 'gate_opened').length

class RunRecorder {
  constructor(
    private readonly store: RunStore,
    private readonly clock: Clock,
    public snapshot: RunSnapshot,
  ) {}

  now(): string {
    return this.clock.now().toISOString()
  }

  async update(
    patch: Partial<RunSnapshot>,
    status: RunStatus = this.snapshot.status,
    options: { clearGate?: boolean } = {},
  ) {
    if (status !== this.snapshot.status && !canTransition(this.snapshot.status, status)) {
      throw new Error(`invalid run transition ${this.snapshot.status} → ${status}`)
    }
    const expectedVersion = this.snapshot.version
    const merged: RunSnapshot = {
      ...this.snapshot,
      ...patch,
      status,
      version: expectedVersion + 1,
      updatedAt: this.now(),
    }
    const next = options.clearGate ? withoutGate(merged) : merged
    await this.store.save(next, { expectedVersion })
    this.snapshot = next
  }

  async event(
    type: RunEventType,
    payload: Record<string, unknown> = {},
    extra: Pick<RunEvent, 'promptVersion' | 'modelId'> = {},
    attempts = 1,
  ) {
    for (let attempt = 1; ; attempt++) {
      const events = (await this.store.load(this.snapshot.id))?.events ?? this.snapshot.events
      const event: RunEvent = {
        schemaVersion: SCHEMA_VERSION,
        seq: events.length,
        runId: this.snapshot.id,
        at: this.now(),
        type,
        payload,
        ...extra,
        inputHash: this.snapshot.inputHash,
      }
      try {
        await this.store.appendEvent(this.snapshot.id, event)
      } catch (error) {
        if (attempt < attempts && isVersionConflict(error)) continue
        throw error
      }
      this.snapshot = { ...this.snapshot, events: [...events, event] }
      return
    }
  }

  async fail(reason: RunFailureReason, detail?: string): Promise<RunResult> {
    await this.update({ failure: { reason, ...(detail !== undefined && { detail }) } }, 'failed')
    await this.event('run_failed', { reason }, {}, TERMINAL_EVENT_ATTEMPTS)
    return resultOf(this.snapshot)
  }
}

type RunInput = {
  feedback: FeedbackInput
  language: OutputLanguage
  signal: AbortSignal | undefined
}

type DraftState = {
  triage: TriageResult
  draft: SpecDraft
  pmModelId: string
}

const issueCodes = (issues: readonly DraftIssue[]): string =>
  [...new Set(issues.map((issue) => issue.code))].join(', ')

export function createRunner(deps: RunnerDeps) {
  const { store, clock, idGenerator, logger } = deps

  const agentDeps = (model: ModelPort, signal: AbortSignal | undefined) => ({
    model,
    clock,
    ...(logger && { logger }),
    ...(signal && { abortSignal: signal }),
  })

  const handlePm = async (
    rec: RunRecorder,
    outcome: PmOutcome,
  ): Promise<Extract<PmOutcome, { kind: 'drafted' }> | RunResult> => {
    if (outcome.kind === 'failed') return rec.fail(outcome.reason, outcome.detail)
    if (outcome.kind === 'rejected') {
      return rec.fail(
        'invalid_model_output',
        `the draft still failed checks after one regeneration: ${issueCodes(outcome.issues)}`,
      )
    }
    return outcome
  }

  const finalize = async (
    rec: RunRecorder,
    input: RunInput,
    state: DraftState,
    patch: Partial<RunSnapshot> = {},
  ) => {
    input.signal?.throwIfAborted()
    await rec.update(patch, 'finalizing', { clearGate: true })
    const spec = {
      ...state.draft,
      provenance: {
        runId: rec.snapshot.id,
        intakeVersion: rec.snapshot.attempts.intake,
        modelId: state.pmModelId,
        promptVersion: PM_PROMPT_VERSION,
        createdAt: rec.now(),
      },
    }
    const validation = validateSpec(spec, {
      triage: state.triage,
      feedback: { text: input.feedback.text },
    })
    if (!validation.ok) {
      return rec.fail(
        'invalid_model_output',
        `the spec failed validation: ${[...new Set(validation.issues.map((i) => i.code))].join(', ')}`,
      )
    }
    await rec.update({ spec: validation.spec }, 'completed')
    await rec.event('run_completed', { specId: spec.specId, version: spec.version })
    logger?.info('run completed', { runId: rec.snapshot.id, specId: spec.specId })
    return resultOf(rec.snapshot)
  }

  const openGate = async (
    rec: RunRecorder,
    input: RunInput,
    candidate: GateCandidate,
    status: 'needs_input' | 'awaiting_human',
    state?: DraftState,
  ): Promise<RunResult> => {
    input.signal?.throwIfAborted()
    if (isGateBudgetExceeded(gatesOpened(rec.snapshot), deps.maxHumanGates)) {
      return rec.fail('gate_budget_exceeded')
    }
    const gate = HumanGate.parse({
      schemaVersion: SCHEMA_VERSION,
      id: idGenerator.next(),
      runId: rec.snapshot.id,
      ...candidate,
    })
    await rec.update({ gate }, status)
    await rec.event('gate_opened', { gateId: gate.id, kind: gate.kind, blocking: gate.blocking })
    logger?.info('human gate opened', { runId: gate.runId, gateId: gate.id, kind: gate.kind })

    const outcome = await dispatchHumanGate(deps.onHumanGate, structuredClone(gate), {
      runId: gate.runId,
      ...(input.signal && { signal: input.signal }),
    })
    if (outcome.type === 'failed') return rec.fail(outcome.reason)
    if (outcome.type === 'deferred') {
      const stored = await store.load(gate.runId)
      return resultOf(stored && stored.version !== rec.snapshot.version ? stored : rec.snapshot)
    }

    const record: DecisionRecord = {
      gateId: gate.id,
      gateKind: gate.kind,
      decision: outcome.decision,
      decidedAt: rec.now(),
      auto: false,
    }
    await rec.update({ decisions: [...rec.snapshot.decisions, record] })
    await rec.event('gate_decided', record)

    const { decision } = outcome
    if (decision.type === 'reject') {
      await rec.update({ cancelReason: decision.reason }, 'cancelled', { clearGate: true })
      await rec.event(
        'run_cancelled',
        { reason: decision.reason, gateId: gate.id },
        {},
        TERMINAL_EVENT_ATTEMPTS,
      )
      return resultOf(rec.snapshot)
    }
    if (decision.type === 'choose' && decision.optionId === APPROVE_OPTION_ID && state) {
      const draft = approveDraft(state.draft)
      return finalize(rec, input, { ...state, draft }, { specDraft: draft })
    }
    logger?.info('human decision recorded; applying it is left to resume()', {
      runId: gate.runId,
      gateId: gate.id,
      type: decision.type,
    })
    return resultOf(rec.snapshot)
  }

  const pipeline = async (rec: RunRecorder, input: RunInput): Promise<RunResult> => {
    const { feedback, language, signal } = input
    const inputHash = rec.snapshot.inputHash
    const attempts = () => rec.snapshot.attempts

    await rec.update({ attempts: { ...attempts(), intake: attempts().intake + 1 } }, 'intaking')
    await rec.event('stage_started', { stage: 'intake' })
    const intake = await runIntake(feedback, {
      ...agentDeps(deps.model, signal),
      ...(deps.redactor && { redactor: deps.redactor }),
    })
    if (intake.kind === 'failed') return rec.fail(intake.reason, intake.detail)
    if (intake.kind === 'triaged') {
      await rec.update(
        { triage: intake.triage, attempts: { ...attempts(), pm: attempts().pm + 1 } },
        'drafting',
      )
    }
    await rec.event(
      'stage_completed',
      {
        stage: 'intake',
        kind: intake.kind,
        facts: intake.triage.facts.length,
        problems: intake.triage.problems.length,
        blockingUnknowns: intake.triage.unknowns.filter((u) => u.blocking).length,
        discardedFactIds: intake.meta.discardedFactIds,
        modelCalls: intake.meta.modelCalls,
      },
      { promptVersion: intake.meta.promptVersion, modelId: intake.meta.modelId },
    )
    if (intake.kind === 'insufficient') {
      return openGate(rec, input, intakeGate(intake.triage.unknowns, language), 'needs_input')
    }
    const triage = intake.triage

    const pmInput = {
      triage,
      source: feedback.source,
      feedbackText: feedback.text,
      language,
      inputHash,
    }
    const ids = (version: number) => ({
      specId: `spec_${rec.snapshot.id}`,
      version,
      feedbackIds: [feedback.source.id ?? rec.snapshot.id],
    })
    await rec.event('stage_started', { stage: 'pm' })
    const first = await handlePm(
      rec,
      await draftSpec({ ...pmInput, ids: ids(1) }, agentDeps(deps.model, signal)),
    )
    if (!('kind' in first)) return first
    await rec.update({ specDraft: first.draft })
    await rec.event(
      'stage_completed',
      {
        stage: 'pm',
        version: first.draft.version,
        regenerated: first.meta.regenerated,
        modelCalls: first.meta.modelCalls,
        warnings: first.issues.map((issue) => issue.code),
        requestedSolutionDecisions: first.output.requestedSolutionDecisions,
      },
      { promptVersion: first.meta.promptVersion, modelId: first.meta.modelId },
    )

    let draft = first.draft
    let output = first.output
    let issues = first.issues
    let pmModelId = first.meta.modelId
    let critique: CritiqueReport | undefined
    let revisionFailed = false
    for (let round = 1; ; round++) {
      await rec.update({ attempts: { ...attempts(), critic: attempts().critic + 1 } }, 'critiquing')
      await rec.event('stage_started', { stage: 'critic', round })
      const reviewed = await critiqueSpec(
        { draft, triage, hints: issues, language, inputHash },
        agentDeps(deps.criticModel, signal),
      )
      if (reviewed.kind === 'failed') return rec.fail(reviewed.reason, reviewed.detail)
      const report = reviewed.report
      critique = report
      await rec.update({ critique: report })
      const count = (severity: string) =>
        report.findings.filter((f) => f.severity === severity).length
      await rec.event(
        'critique_recorded',
        {
          round,
          high: count('high'),
          medium: count('medium'),
          low: count('low'),
          findingIds: report.findings.map((f) => f.id),
          modelCalls: reviewed.meta.modelCalls,
        },
        { promptVersion: CRITIC_PROMPT_VERSION, modelId: reviewed.meta.modelId },
      )
      const needsRevision = report.findings.some((f) => f.severity !== 'low')
      if (!needsRevision || round >= MAX_CRITIC_ROUNDS) break

      await rec.update({ attempts: { ...attempts(), pm: attempts().pm + 1 } }, 'drafting')
      await rec.event('stage_started', { stage: 'pm', round })
      const revised = await draftSpec(
        {
          ...pmInput,
          ids: ids(draft.version + 1),
          revision: { previous: output, findings: report.findings },
        },
        agentDeps(deps.model, signal),
      )
      if (revised.kind !== 'drafted') {
        await rec.event(
          'stage_completed',
          {
            stage: 'pm',
            round,
            outcome: revised.kind,
            modelCalls: revised.meta.modelCalls,
            ...(revised.kind === 'rejected'
              ? { issues: revised.issues.map((issue) => issue.code) }
              : { reason: revised.reason }),
          },
          { promptVersion: revised.meta.promptVersion },
        )
        logger?.warn('revision failed; the previous draft goes to review', {
          runId: rec.snapshot.id,
          round,
          outcome: revised.kind,
        })
        revisionFailed = true
        break
      }
      draft = revised.draft
      output = revised.output
      issues = revised.issues
      pmModelId = revised.meta.modelId
      await rec.update({ specDraft: draft })
      await rec.event(
        'spec_revised',
        {
          round,
          version: draft.version,
          regenerated: revised.meta.regenerated,
          modelCalls: revised.meta.modelCalls,
          warnings: issues.map((issue) => issue.code),
          requestedSolutionDecisions: output.requestedSolutionDecisions,
        },
        { promptVersion: revised.meta.promptVersion, modelId: revised.meta.modelId },
      )
    }

    const state: DraftState = { triage, draft, pmModelId }
    const candidate = reviewGate({ draft, triage, critique, language, revisionFailed })
    if (!candidate) return finalize(rec, input, state)
    return openGate(rec, input, candidate, 'awaiting_human', state)
  }

  const loadRun = async (runId: string): Promise<RunSnapshot> => {
    const run = await store.load(runId)
    if (!run) throw new KurokoError('run_not_found', `run "${runId}" does not exist`)
    return run
  }

  const recoverFromConflict = async (runId: string): Promise<RunResult> => {
    const stored = await loadRun(runId)
    if (isTerminal(stored.status)) return resultOf(stored)
    const rec = new RunRecorder(store, clock, stored)
    try {
      return await rec.fail(
        'concurrent_update',
        'the run was updated by someone else while it was running',
      )
    } catch (error) {
      if (!isVersionConflict(error)) throw error
      const latest = await loadRun(runId)
      if (isSettled(latest)) return resultOf(latest)
      throw error
    }
  }

  return {
    async start(args: { feedback: FeedbackInputInit; signal?: AbortSignal }): Promise<RunResult> {
      const parsed = FeedbackInput.safeParse(args.feedback)
      if (!parsed.success) {
        throw new KurokoError(
          'invalid_input',
          `feedback is invalid:\n${formatIssues(parsed.error.issues)}`,
          { cause: parsed.error },
        )
      }
      const feedback = parsed.data
      const runId = idGenerator.next()
      const inputHash = await computeInputHash(feedback.text)
      const now = clock.now().toISOString()
      const started: RunEvent = {
        schemaVersion: SCHEMA_VERSION,
        seq: 0,
        runId,
        at: now,
        type: 'run_started',
        payload: { sourceKind: feedback.source.kind },
        inputHash,
      }
      const snapshot: RunSnapshot = {
        schemaVersion: SCHEMA_VERSION,
        id: runId,
        version: 1,
        status: 'created',
        input: { source: feedback.source, attachments: feedback.attachments },
        inputHash,
        decisions: [],
        events: [started],
        attempts: { intake: 0, pm: 0, critic: 0 },
        createdAt: now,
        updatedAt: now,
      }
      args.signal?.throwIfAborted()
      await store.create(snapshot)
      logger?.info('run started', { runId, inputHash })
      const rec = new RunRecorder(store, clock, snapshot)
      const input: RunInput = {
        feedback,
        language: detectLanguage(feedback.source.locale, feedback.text),
        signal: args.signal,
      }
      try {
        return await pipeline(rec, input)
      } catch (error) {
        if (isVersionConflict(error)) return recoverFromConflict(runId)
        throw error
      }
    },

    getRun: loadRun,

    async cancel(args: { runId: string; reason?: string }): Promise<RunResult> {
      for (let attempt = 0; ; attempt++) {
        const run = await loadRun(args.runId)
        if (isTerminal(run.status)) return resultOf(run)
        const rec = new RunRecorder(store, clock, run)
        try {
          await rec.update(
            args.reason === undefined ? {} : { cancelReason: args.reason },
            'cancelled',
          )
        } catch (error) {
          if (attempt === 0 && isVersionConflict(error)) continue
          throw error
        }
        await rec.event(
          'run_cancelled',
          args.reason === undefined ? {} : { reason: args.reason },
          {},
          TERMINAL_EVENT_ATTEMPTS,
        )
        return resultOf(rec.snapshot)
      }
    },
  }
}
