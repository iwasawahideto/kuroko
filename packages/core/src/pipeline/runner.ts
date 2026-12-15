import { detectLanguage, type OutputLanguage } from '../agents/boundary'
import { critiqueSpec } from '../agents/critic'
import { CRITIC_PROMPT_VERSION } from '../agents/critic/prompts'
import { runIntake } from '../agents/intake'
import { draftSpec, type PmInput, type PmOutcome } from '../agents/pm'
import { PM_PROMPT_VERSION } from '../agents/pm/prompts'
import { SpecBody } from '../agents/pm/schema'
import type { DraftIssue } from '../agents/pm/verify'
import {
  type CodeFinding,
  type CodeFindingInit,
  CodeFindings,
  type CritiqueFinding,
  type CritiqueReport,
  type DecisionRecord,
  FeedbackInput,
  type FeedbackInputInit,
  type HumanDecision,
  type HumanDecisionInit,
  HumanGate,
  type Resolution,
  type RunEvent,
  type RunFailureReason,
  type RunResult,
  type RunSnapshot,
  SCHEMA_VERSION,
  SpecDraft,
  Tickets,
  type TriageResult,
} from '../contracts'
import { isKurokoError, KurokoError } from '../errors'
import { codeFindingTexts } from '../lint/spec-lint'
import { validateSpec } from '../lint/validate'
import type {
  Clock,
  CodeResearchPort,
  HumanGateContext,
  HumanGateHandler,
  IdGenerator,
  Logger,
  ModelPort,
  Redactor,
  RunStore,
  TicketSearchPort,
} from '../ports'
import { computeInputHash } from '../privacy/hash'
import {
  decisionTexts,
  effectiveDecisions,
  focusIds,
  knownGateIds,
  latestRecord,
  parseDecision,
  parseEditPatch,
  pmDecisions,
  proposedResolution,
  sameDecision,
  settledAssumptionIds,
} from './decisions'
import {
  APPROVE_OPTION_ID,
  approveDraft,
  checkGateQuality,
  confirmAssumptions,
  type GateCandidate,
  type GateTimeoutConfig,
  intakeGate,
  isGateBudgetExceeded,
  isPastDeadline,
  isProvisional,
  isRequesterGate,
  PROCEED_OPTION_ID,
  RESOLVE_OPTION_ID,
  resolutionGate,
  resolveUnknowns,
  reviewGate,
  withTimeout,
} from './gates'
import { formatIssues } from './generate'
import { assertDecisionAllowed, attemptLimits, isTerminal, isWaiting } from './machine'
import {
  gatesOpened,
  isSettled,
  isVersionConflict,
  RunRecorder,
  resultOf,
  TERMINAL_EVENT_ATTEMPTS,
} from './recorder'

export const MAX_CRITIC_ROUNDS = 2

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
  gateTimeout?: GateTimeoutConfig
  ticketSearch?: TicketSearchPort
  codeResearch?: CodeResearchPort
}

export type HumanGateOutcome =
  | { type: 'decided'; decision: HumanDecision }
  | { type: 'deferred' }
  | { type: 'failed'; reason: Extract<RunFailureReason, 'no_human_gate_handler'> }

const assertValidChoice = (gate: HumanGate, decision: HumanDecision): void => {
  if (decision.type !== 'choose') return
  const option = gate.options.find((o) => o.id === decision.optionId)
  if (!option) {
    throw new KurokoError(
      'invalid_human_decision',
      `option "${decision.optionId}" does not exist on gate "${gate.id}"`,
    )
  }
  if (option.input === 'required' && !decision.comment?.trim()) {
    throw new KurokoError(
      'invalid_human_decision',
      `option "${option.id}" of gate "${gate.id}" needs a comment`,
    )
  }
}

export async function dispatchHumanGate(
  handler: HumanGateHandler | undefined,
  gate: HumanGate,
  ctx: HumanGateContext,
): Promise<HumanGateOutcome> {
  if (!handler) return { type: 'failed', reason: 'no_human_gate_handler' }
  const returned = await handler(gate, ctx)
  if (returned === undefined) return { type: 'deferred' }
  const decision = parseDecision(returned, gate.id)
  assertValidChoice(gate, decision)
  return { type: 'decided', decision }
}

type RunContext = {
  feedback: FeedbackInput | undefined
  sourceText: string | undefined
  language: OutputLanguage
  signal: AbortSignal | undefined
}

type DraftState = {
  triage: TriageResult
  draft: SpecDraft
  pmModelId: string
}

type PmPrevious = NonNullable<PmInput['revision']>['previous']

type ReviewState = DraftState & {
  output: PmPrevious
  issues: DraftIssue[]
  focusBase?: SpecDraft
}

type DraftedPlan = { base: SpecDraft; triage: TriageResult }

type Plan =
  | { type: 'reject'; reason: string }
  | { type: 'resolve'; resolution: Resolution }
  | { type: 'intake'; feedback: FeedbackInput }
  | ({ type: 'approve' } & DraftedPlan)
  | ({ type: 'edit'; draft: SpecDraft } & DraftedPlan)
  | ({ type: 'proceed' } & DraftedPlan)
  | ({ type: 'revise' } & DraftedPlan)

const ANSWER_HEADINGS: Record<OutputLanguage, string> = {
  ja: '追加情報（人間ゲートでの回答）:',
  en: 'Additional information (answers at the human gate):',
}

const issueCodes = (issues: readonly DraftIssue[]): string =>
  [...new Set(issues.map((issue) => issue.code))].join(', ')

const quoteText = (triage: TriageResult | undefined): string =>
  (triage?.facts ?? []).flatMap((fact) => fact.evidence.map((e) => e.quote)).join('\n')

const draftBody = (draft: SpecDraft): SpecBody => SpecBody.parse(draft)

const isIdentifierKey = (key: string | undefined): boolean =>
  key !== undefined &&
  (key === 'id' || key === 'schemaVersion' || key === 'covers' || /Ids?$/.test(key))

const lastPmEvent = (run: RunSnapshot): RunEvent | undefined =>
  run.events.findLast(
    (event) =>
      event.modelId !== undefined &&
      (event.type === 'spec_revised' ||
        (event.type === 'stage_completed' && event.payload.stage === 'pm')),
  )

const previousOutput = (run: RunSnapshot, draft: SpecDraft): PmPrevious => {
  const decisions = lastPmEvent(run)?.payload.requestedSolutionDecisions
  return {
    ...draftBody(draft),
    ...(Array.isArray(decisions) && { requestedSolutionDecisions: decisions }),
  }
}

const openFindings = (critique: CritiqueReport | undefined): CritiqueFinding[] =>
  (critique?.findings ?? []).filter((f) => f.severity !== 'low')

const openedNonBlockingGate = (run: RunSnapshot): boolean =>
  run.events.some((event) => event.type === 'gate_opened' && event.payload.blocking === false)

export function createRunner(deps: RunnerDeps) {
  const { store, clock, idGenerator, logger } = deps
  const handedOff = new WeakSet<RunRecorder>()

  const recorder = (run: RunSnapshot) =>
    new RunRecorder(
      store,
      clock,
      run,
      attemptLimits(Math.max(deps.maxHumanGates, gatesOpened(run)), MAX_CRITIC_ROUNDS),
    )

  const agentDeps = (model: ModelPort, signal: AbortSignal | undefined) => ({
    model,
    clock,
    ...(logger && { logger }),
    ...(signal && { abortSignal: signal }),
  })

  const numberSource = (rec: RunRecorder, ctx: RunContext): string =>
    [
      ctx.sourceText ?? quoteText(rec.snapshot.triage),
      ...decisionTexts(rec.snapshot),
      ...codeFindingTexts(rec.snapshot.codeFindings),
    ]
      .filter((text) => text !== '')
      .join('\n')

  const redact = async (text: string): Promise<string> =>
    deps.redactor ? deps.redactor.redact(text) : text

  const redactStrings = async (value: unknown, key?: string): Promise<unknown> => {
    if (typeof value === 'string') return isIdentifierKey(key) ? value : redact(value)
    if (Array.isArray(value)) return Promise.all(value.map((item) => redactStrings(item, key)))
    if (value === null || typeof value !== 'object') return value
    const entries = await Promise.all(
      Object.entries(value).map(async ([k, v]) => [k, await redactStrings(v, k)] as const),
    )
    return Object.fromEntries(entries)
  }

  const redactDraft = async (draft: SpecDraft): Promise<SpecDraft> =>
    deps.redactor ? SpecDraft.parse(await redactStrings(draft)) : draft

  const redactReturned = async (value: unknown): Promise<unknown> =>
    deps.redactor ? redactStrings(value) : value

  const redactDecision = async (decision: HumanDecision): Promise<HumanDecision> => {
    if (decision.type === 'answer') return { ...decision, text: await redact(decision.text) }
    if (decision.type !== 'choose' || decision.comment === undefined) return decision
    return { ...decision, comment: await redact(decision.comment) }
  }

  const pmInput = async (
    rec: RunRecorder,
    ctx: RunContext,
    triage: TriageResult,
    version: number,
  ) => {
    const run = rec.snapshot
    const decisions = await Promise.all(
      pmDecisions(run).map(async (record) => ({
        ...record,
        decision: await redactDecision(record.decision),
      })),
    )
    const settled = settledAssumptionIds(run)
    return {
      triage,
      source: run.input.source,
      feedbackText: numberSource(rec, ctx),
      language: ctx.language,
      inputHash: run.inputHash,
      ids: {
        specId: `spec_${run.id}`,
        version,
        feedbackIds: [run.input.source.id ?? run.id],
      },
      ...(run.codeFindings && { codeFindings: run.codeFindings }),
      ...(run.tickets && { tickets: run.tickets }),
      ...(decisions.length > 0 && { decisions }),
      ...(settled.length > 0 && { settledAssumptionIds: settled }),
    }
  }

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

  const completeSpec = async (rec: RunRecorder, ctx: RunContext, state: DraftState) => {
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
      codeFindings: rec.snapshot.codeFindings ?? [],
      tickets: rec.snapshot.tickets ?? [],
      feedback: { text: numberSource(rec, ctx) },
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

  const finalize = async (rec: RunRecorder, ctx: RunContext, state: DraftState) => {
    ctx.signal?.throwIfAborted()
    await rec.update({ specDraft: state.draft }, 'finalizing', { clearGate: true })
    return completeSpec(rec, ctx, state)
  }

  const expireGate = async (rec: RunRecorder, ctx: RunContext): Promise<RunResult> => {
    const gate = rec.snapshot.gate as HumanGate
    const fallback =
      gate.kind === 'risk'
        ? undefined
        : gate.options.find((option) => option.id === gate.defaultOnTimeout?.optionId)
    if (fallback) {
      logger?.warn('human gate timed out; applying defaultOnTimeout', {
        runId: gate.runId,
        gateId: gate.id,
        optionId: fallback.id,
      })
      const record: DecisionRecord = {
        gateId: gate.id,
        gateKind: gate.kind,
        decision: { schemaVersion: SCHEMA_VERSION, type: 'choose', optionId: fallback.id },
        decidedAt: rec.now(),
        auto: true,
      }
      return applyDecision(rec, ctx, record)
    }
    logger?.warn('human gate timed out', { runId: gate.runId, gateId: gate.id })
    return rec.fail('gate_timeout', `gate "${gate.id}" passed its deadline ${gate.deadlineAt}`, {
      gateId: gate.id,
    })
  }

  const openGate = async (
    rec: RunRecorder,
    ctx: RunContext,
    candidate: GateCandidate,
    status: 'needs_input' | 'awaiting_human',
    state?: DraftState,
    payload: Record<string, unknown> = {},
  ): Promise<RunResult> => {
    ctx.signal?.throwIfAborted()
    const overBudget = isGateBudgetExceeded(gatesOpened(rec.snapshot), deps.maxHumanGates)
    if (!candidate.blocking && state && (overBudget || !deps.onHumanGate)) {
      return finalize(rec, ctx, state)
    }
    if (overBudget) return rec.fail('gate_budget_exceeded')
    const gate = HumanGate.parse({
      schemaVersion: SCHEMA_VERSION,
      id: idGenerator.next(),
      runId: rec.snapshot.id,
      ...withTimeout(candidate, clock.now(), deps.gateTimeout, state?.draft),
    })
    const problems = checkGateQuality(gate)
    if (problems.length > 0) throw new Error(`gate does not meet §7.3: ${problems.join('; ')}`)
    await rec.update({ gate }, status)
    await rec.event('gate_opened', {
      gateId: gate.id,
      kind: gate.kind,
      blocking: gate.blocking,
      gate,
      ...payload,
    })
    logger?.info('human gate opened', { runId: gate.runId, gateId: gate.id, kind: gate.kind })
    handedOff.add(rec)

    const outcome = await dispatchHumanGate(deps.onHumanGate, structuredClone(gate), {
      runId: gate.runId,
      ...(state && { draft: structuredClone(state.draft) }),
      ...(ctx.signal && { signal: ctx.signal }),
    })
    if (outcome.type === 'failed') return rec.fail(outcome.reason)
    if (outcome.type === 'decided') {
      return resumeWith({ runId: gate.runId, gateId: gate.id, decision: outcome.decision, ctx })
    }
    const stored = await loadRun(gate.runId)
    if (stored.version === rec.snapshot.version) return resultOf(rec.snapshot)
    if (isSettled(stored)) return resultOf(stored)
    throw stillApplying(stored, gate.id)
  }

  const review = async (rec: RunRecorder, ctx: RunContext, start: ReviewState) => {
    const { triage } = start
    const attempts = () => rec.snapshot.attempts
    let { draft, output, issues, pmModelId } = start
    let critique: CritiqueReport | undefined
    let revisionFailed = false
    for (let round = 1; ; round++) {
      const focus = start.focusBase ? focusIds(start.focusBase, draft) : undefined
      if (focus?.length === 0) {
        critique = { schemaVersion: SCHEMA_VERSION, findings: [] }
        await rec.update({ critique }, 'critiquing')
        await rec.event('stage_completed', { stage: 'critic', round, outcome: 'skipped' })
        break
      }
      await rec.update({ attempts: { ...attempts(), critic: attempts().critic + 1 } }, 'critiquing')
      await rec.event('stage_started', {
        stage: 'critic',
        round,
        ...(focus && { focusIds: focus }),
      })
      const reviewed = await critiqueSpec(
        {
          draft: await redactDraft(draft),
          triage,
          hints: issues,
          language: ctx.language,
          inputHash: rec.snapshot.inputHash,
          ...(rec.snapshot.codeFindings && { codeFindings: rec.snapshot.codeFindings }),
          ...(rec.snapshot.tickets && { tickets: rec.snapshot.tickets }),
          ...(focus && { focusIds: focus }),
        },
        agentDeps(deps.criticModel, ctx.signal),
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
          ...(reviewed.meta.outsideFocus !== undefined && {
            outsideFocus: reviewed.meta.outsideFocus,
          }),
        },
        { promptVersion: CRITIC_PROMPT_VERSION, modelId: reviewed.meta.modelId },
      )
      const needsRevision = report.findings.some((f) => f.severity !== 'low')
      if (!needsRevision || round >= MAX_CRITIC_ROUNDS) break

      await rec.update({ attempts: { ...attempts(), pm: attempts().pm + 1 } }, 'drafting')
      await rec.event('stage_started', { stage: 'pm', round })
      const revised = await draftSpec(
        {
          ...(await pmInput(rec, ctx, triage, draft.version + 1)),
          revision: { previous: output, findings: report.findings },
        },
        agentDeps(deps.model, ctx.signal),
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
          requestedSolutionDecisions: revised.output.requestedSolutionDecisions,
        },
        { promptVersion: revised.meta.promptVersion, modelId: revised.meta.modelId },
      )
    }

    const state: DraftState = { triage, draft, pmModelId }
    const candidate = reviewGate({
      draft,
      triage,
      critique,
      language: ctx.language,
      revisionFailed,
      allowNonBlocking: !openedNonBlockingGate(rec.snapshot),
      hasCodeFindings: (rec.snapshot.codeFindings?.length ?? 0) > 0,
    })
    if (!candidate) return finalize(rec, ctx, state)
    return openGate(rec, ctx, candidate, 'awaiting_human', state)
  }

  const resolutionGateSkipReason = (run: RunSnapshot) => {
    if (!deps.onHumanGate) return 'no_human_gate_handler'
    if (isGateBudgetExceeded(gatesOpened(run) + 1, deps.maxHumanGates)) return 'gate_budget'
    return undefined
  }

  const researchCode = async (
    rec: RunRecorder,
    ctx: RunContext,
    triage: TriageResult,
  ): Promise<RunResult | undefined> => {
    const research = deps.codeResearch
    if (!research || rec.snapshot.codeFindings !== undefined) return
    await rec.event('stage_started', { stage: 'code_research' })
    let returned: unknown
    try {
      returned = await research.research({
        runId: rec.snapshot.id,
        triage: structuredClone(triage),
        ...(ctx.signal && { signal: ctx.signal }),
      })
    } catch (error) {
      ctx.signal?.throwIfAborted()
      if (
        !isKurokoError(error) ||
        (error.code !== 'model_unavailable' && error.code !== 'invalid_model_output')
      ) {
        throw error
      }
      return rec.fail(error.code, `code research failed: ${error.message}`)
    }
    const parsed = CodeFindings.safeParse(await redactReturned(returned))
    if (!parsed.success) {
      return rec.fail(
        'invalid_model_output',
        `code research returned invalid code findings:\n${formatIssues(parsed.error.issues)}`,
      )
    }
    const codeFindings = parsed.data
    await rec.update({ codeFindings })
    await rec.event('stage_completed', {
      stage: 'code_research',
      codeFindings: codeFindings.length,
    })
  }

  const searchTickets = async (rec: RunRecorder, ctx: RunContext, triage: TriageResult) => {
    const search = deps.ticketSearch
    if (!search) return
    const { source } = rec.snapshot.input
    await rec.event('stage_started', { stage: 'ticket_search' })
    let returned: unknown
    try {
      returned = await search.search({
        triage: structuredClone(triage),
        source: structuredClone(source),
        ...(ctx.signal && { signal: ctx.signal }),
      })
    } catch (error) {
      ctx.signal?.throwIfAborted()
      logger?.warn('ticket search failed; drafting without related tickets', {
        runId: rec.snapshot.id,
        error: error instanceof Error ? error.message : String(error),
      })
      await rec.event('stage_completed', {
        stage: 'ticket_search',
        outcome: 'failed',
        reason: isKurokoError(error) ? error.code : 'error',
      })
      return
    }
    const parsed = Tickets.safeParse(await redactReturned(returned))
    if (!parsed.success) {
      logger?.warn('ticket search returned invalid tickets; drafting without them', {
        runId: rec.snapshot.id,
        issues: formatIssues(parsed.error.issues),
      })
      await rec.event('stage_completed', {
        stage: 'ticket_search',
        outcome: 'failed',
        reason: 'invalid_result',
      })
      return
    }
    const tickets = parsed.data.filter((ticket) => ticket.id !== source.id)
    await rec.update({ tickets })
    await rec.event('stage_completed', { stage: 'ticket_search', tickets: tickets.length })
  }

  const intakeAndDraft = async (rec: RunRecorder, ctx: RunContext, feedback: FeedbackInput) => {
    const attempts = () => rec.snapshot.attempts
    await rec.event('stage_started', { stage: 'intake' })
    const intake = await runIntake(feedback, {
      ...agentDeps(deps.model, ctx.signal),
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
      return openGate(rec, ctx, intakeGate(intake.triage.unknowns, ctx.language), 'needs_input')
    }
    const triage = intake.triage
    const failed = await researchCode(rec, ctx, triage)
    if (failed) return failed
    await searchTickets(rec, ctx, triage)

    await rec.event('stage_started', { stage: 'pm' })
    const version = (rec.snapshot.specDraft?.version ?? 0) + 1
    const first = await handlePm(
      rec,
      await draftSpec(await pmInput(rec, ctx, triage, version), agentDeps(deps.model, ctx.signal)),
    )
    if (!('kind' in first)) return first
    await rec.update({ specDraft: first.draft })
    const notAsked = first.resolution && resolutionGateSkipReason(rec.snapshot)
    if (first.resolution && notAsked) {
      logger?.warn('resolution was not asked at a gate; building the spec', {
        runId: rec.snapshot.id,
        reason: notAsked,
        resolution: first.resolution,
      })
    }
    const dropped =
      first.meta.droppedResolution ??
      (first.resolution && notAsked && { reason: notAsked, resolution: first.resolution })
    await rec.event(
      'stage_completed',
      {
        stage: 'pm',
        version: first.draft.version,
        regenerated: first.meta.regenerated,
        modelCalls: first.meta.modelCalls,
        warnings: first.issues.map((issue) => issue.code),
        requestedSolutionDecisions: first.output.requestedSolutionDecisions,
        ...(first.resolution && !notAsked && { resolution: first.resolution.kind }),
        ...(dropped && { droppedResolution: dropped }),
      },
      { promptVersion: first.meta.promptVersion, modelId: first.meta.modelId },
    )
    if (first.resolution && !notAsked) {
      return openGate(
        rec,
        ctx,
        resolutionGate(first.resolution, ctx.language),
        'awaiting_human',
        { triage, draft: first.draft, pmModelId: first.meta.modelId },
        { resolution: first.resolution },
      )
    }
    return review(rec, ctx, {
      triage,
      draft: first.draft,
      output: first.output,
      issues: first.issues,
      pmModelId: first.meta.modelId,
    })
  }

  const planFor = (
    run: RunSnapshot,
    gate: HumanGate,
    decision: HumanDecision,
    ctx: RunContext,
  ): Plan => {
    assertValidChoice(gate, decision)
    if (decision.type === 'reject') return { type: 'reject', reason: decision.reason }
    if (run.status === 'needs_input') {
      if (decision.type !== 'answer') {
        throw new KurokoError(
          'invalid_human_decision',
          `gate "${gate.id}" waits for an answer before there is a draft; send an answer or a reject`,
        )
      }
      if (!ctx.feedback) {
        throw new KurokoError(
          'invalid_input',
          `gate "${gate.id}" re-runs intake with the answer, so resume() needs the original feedback, which the run does not store`,
        )
      }
      return { type: 'intake', feedback: ctx.feedback }
    }
    const base = run.specDraft
    const triage = run.triage
    if (!base || !triage) {
      throw new Error(`run "${run.id}" waits at gate "${gate.id}" without a draft`)
    }
    if (decision.type === 'edit') {
      const draft = parseEditPatch(decision.patch, {
        gateId: gate.id,
        base,
        triage,
        codeFindings: run.codeFindings,
        tickets: run.tickets,
      })
      return { type: 'edit', draft, base, triage }
    }
    if (decision.type === 'choose' && decision.optionId === APPROVE_OPTION_ID) {
      return { type: 'approve', base, triage }
    }
    if (decision.type === 'choose' && decision.optionId === RESOLVE_OPTION_ID) {
      return { type: 'resolve', resolution: proposedResolution(run, gate.id) }
    }
    if (decision.type === 'choose' && decision.optionId === PROCEED_OPTION_ID) {
      return { type: 'proceed', base, triage }
    }
    return { type: 'revise', base, triage }
  }

  const applyDecision = async (
    rec: RunRecorder,
    ctx: RunContext,
    record: DecisionRecord,
  ): Promise<RunResult> => {
    const run = rec.snapshot
    assertDecisionAllowed(run.status)
    const gate = run.gate
    if (!gate || gate.id !== record.gateId) {
      throw new Error(`run "${run.id}" is not waiting at gate "${record.gateId}"`)
    }
    const plan = planFor(run, gate, record.decision, ctx)
    const decisions = [...run.decisions, record]
    const attempts = run.attempts
    const recordEvent = () => rec.event('gate_decided', record)
    const applied = { runId: run.id, gateId: gate.id, plan: plan.type, auto: record.auto }

    if (plan.type === 'reject' || plan.type === 'resolve') {
      const reason = plan.type === 'reject' ? plan.reason : plan.resolution.statement
      const resolution = plan.type === 'resolve' ? { resolution: plan.resolution } : {}
      await rec.update({ decisions, cancelReason: reason, ...resolution }, 'cancelled', {
        clearGate: true,
      })
      await recordEvent()
      await rec.event(
        'run_cancelled',
        { reason, gateId: gate.id, ...resolution },
        {},
        TERMINAL_EVENT_ATTEMPTS,
      )
      logger?.info('human decision applied', applied)
      return resultOf(rec.snapshot)
    }

    if (plan.type === 'intake') {
      await rec.update(
        { decisions, attempts: { ...attempts, intake: attempts.intake + 1 } },
        'intaking',
        { clearGate: true },
      )
      await recordEvent()
      logger?.info('human decision applied', applied)
      const answers = effectiveDecisions(rec.snapshot).flatMap(({ decision }) =>
        decision.type === 'answer' ? [decision.text] : [],
      )
      const text = `${plan.feedback.text}\n\n${ANSWER_HEADINGS[ctx.language]}\n${answers.join('\n')}`
      ctx.sourceText = text
      return intakeAndDraft(rec, ctx, {
        ...plan.feedback,
        source: run.input.source,
        attachments: run.input.attachments,
        text,
      })
    }

    const { triage, base } = plan
    const pmModelId = lastPmEvent(run)?.modelId ?? 'unknown'

    if (plan.type === 'approve') {
      const draft = approveDraft(base, { auto: record.auto })
      ctx.signal?.throwIfAborted()
      await rec.update({ decisions, specDraft: draft }, 'finalizing', { clearGate: true })
      await recordEvent()
      logger?.info('human decision applied', applied)
      return completeSpec(rec, ctx, { triage, draft, pmModelId })
    }

    if (plan.type === 'proceed') {
      await rec.update({ decisions }, 'drafting', { clearGate: true })
      await recordEvent()
      logger?.info('human decision applied', applied)
      return review(rec, ctx, {
        triage,
        draft: base,
        output: previousOutput(run, await redactDraft(base)),
        issues: [],
        pmModelId,
      })
    }

    if (plan.type === 'edit') {
      const byRequester = isRequesterGate(gate)
      const provisionalIds = new Set(
        byRequester ? base.assumptions.filter(isProvisional).map((a) => a.id) : [],
      )
      const draft = confirmAssumptions(plan.draft, provisionalIds)
      await rec.update({ decisions, specDraft: draft }, 'drafting', { clearGate: true })
      await recordEvent()
      await rec.event('spec_revised', {
        version: draft.version,
        gateId: gate.id,
        source: 'human',
        ...(byRequester && {
          confirmedAssumptionIds: plan.draft.assumptions
            .filter((a) => a.needsConfirmation && provisionalIds.has(a.id))
            .map((a) => a.id),
        }),
      })
      logger?.info('human decision applied', applied)
      return review(rec, ctx, {
        triage,
        draft,
        output: draftBody(await redactDraft(draft)),
        issues: [],
        pmModelId,
        ...(byRequester && { focusBase: confirmAssumptions(base, provisionalIds) }),
      })
    }

    const resolved = resolveUnknowns(triage, gate)
    await rec.update(
      { decisions, triage: resolved.triage, attempts: { ...attempts, pm: attempts.pm + 1 } },
      'drafting',
      { clearGate: true },
    )
    await recordEvent()
    logger?.info('human decision applied', applied)
    await rec.event('stage_started', {
      stage: 'pm',
      gateId: gate.id,
      resolvedUnknownIds: resolved.resolved,
    })
    const revised = await handlePm(
      rec,
      await draftSpec(
        {
          ...(await pmInput(rec, ctx, resolved.triage, base.version + 1)),
          revision: {
            previous: previousOutput(run, await redactDraft(base)),
            findings: openFindings(run.critique),
          },
        },
        agentDeps(deps.model, ctx.signal),
      ),
    )
    if (!('kind' in revised)) return revised
    await rec.update({ specDraft: revised.draft })
    await rec.event(
      'spec_revised',
      {
        version: revised.draft.version,
        gateId: gate.id,
        source: 'pm',
        regenerated: revised.meta.regenerated,
        modelCalls: revised.meta.modelCalls,
        warnings: revised.issues.map((issue) => issue.code),
        requestedSolutionDecisions: revised.output.requestedSolutionDecisions,
      },
      { promptVersion: revised.meta.promptVersion, modelId: revised.meta.modelId },
    )
    return review(rec, ctx, {
      triage: resolved.triage,
      draft: revised.draft,
      output: revised.output,
      issues: revised.issues,
      pmModelId: revised.meta.modelId,
    })
  }

  const loadRun = async (runId: string): Promise<RunSnapshot> => {
    const run = await store.load(runId)
    if (!run) throw new KurokoError('run_not_found', `run "${runId}" does not exist`)
    return run
  }

  const stillApplying = (run: RunSnapshot, gateId: string | undefined) =>
    new KurokoError(
      'version_conflict',
      `${gateId === undefined ? 'a decision' : `the decision for gate "${gateId}"`} is still being applied (run is ${run.status}); read it again with getRun(), and if the process applying it is no longer running, clean the run up with cancel()`,
    )

  const recoverFromConflict = async (runId: string, owner: RunRecorder): Promise<RunResult> => {
    const stored = await loadRun(runId)
    if (isTerminal(stored.status)) return resultOf(stored)
    if (handedOff.has(owner)) {
      if (isSettled(stored)) return resultOf(stored)
      throw stillApplying(stored, owner.snapshot.gate?.id)
    }
    const rec = recorder(stored)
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

  const parseCodeFindings = (init: unknown): CodeFinding[] => {
    const parsed = CodeFindings.safeParse(init)
    if (!parsed.success) {
      throw new KurokoError(
        'invalid_input',
        `codeFindings are invalid:\n${formatIssues(parsed.error.issues)}`,
        { cause: parsed.error },
      )
    }
    return parsed.data
  }

  const parseFeedback = (init: FeedbackInputInit): FeedbackInput => {
    const parsed = FeedbackInput.safeParse(init)
    if (!parsed.success) {
      throw new KurokoError(
        'invalid_input',
        `feedback is invalid:\n${formatIssues(parsed.error.issues)}`,
        { cause: parsed.error },
      )
    }
    return parsed.data
  }

  const contextFor = (
    run: RunSnapshot,
    feedback: FeedbackInput | undefined,
    signal: AbortSignal | undefined,
  ): RunContext => ({
    feedback,
    sourceText: feedback?.text,
    language: detectLanguage(
      run.input.source.locale,
      feedback?.text ?? [quoteText(run.triage), run.gate?.question ?? ''].join('\n'),
    ),
    signal,
  })

  type Step =
    | { type: 'result'; result: RunResult }
    | { type: 'expire' }
    | { type: 'apply'; record: DecisionRecord }

  const classify = (run: RunSnapshot, gateId: string, decision: HumanDecision): Step => {
    const gate = run.gate
    if (!gate || gate.id !== gateId || !isWaiting(run.status)) {
      if (!knownGateIds(run).has(gateId)) {
        throw new KurokoError('invalid_input', `run "${run.id}" has no gate "${gateId}"`)
      }
      const recorded = latestRecord(run, gateId)
      if (recorded && sameDecision(recorded.decision, decision)) {
        if (isSettled(run)) return { type: 'result', result: resultOf(run) }
        throw stillApplying(run, gateId)
      }
      throw new KurokoError(
        'version_conflict',
        recorded
          ? `gate "${gateId}" was already decided with a different decision; read it again with getRun()`
          : `run "${run.id}" is ${run.status}, so gate "${gateId}" can no longer be decided`,
      )
    }
    const now = clock.now()
    if (isPastDeadline(gate, now)) return { type: 'expire' }
    return {
      type: 'apply',
      record: {
        gateId,
        gateKind: gate.kind,
        decision,
        decidedAt: now.toISOString(),
        auto: false,
      },
    }
  }

  const withRetry = async (
    runId: string,
    attemptOnce: () => Promise<
      { rec: RunRecorder; run: RunSnapshot; result: () => Promise<RunResult> } | RunResult
    >,
  ): Promise<RunResult> => {
    for (let attempt = 0; ; attempt++) {
      const step = await attemptOnce()
      if (!('rec' in step)) return step
      try {
        return await step.result()
      } catch (error) {
        if (!isVersionConflict(error)) throw error
        const claimed = step.rec.snapshot.version !== step.run.version
        if (claimed) return recoverFromConflict(runId, step.rec)
        if (attempt === 0) continue
        throw error
      }
    }
  }

  const resumeWith = (args: {
    runId: string
    gateId: string
    decision: HumanDecision
    ctx: RunContext
  }): Promise<RunResult> =>
    withRetry(args.runId, async () => {
      const run = await loadRun(args.runId)
      args.ctx.signal?.throwIfAborted()
      const step = classify(run, args.gateId, args.decision)
      if (step.type === 'result') return step.result
      const rec = recorder(run)
      return {
        rec,
        run,
        result: () =>
          step.type === 'expire'
            ? expireGate(rec, args.ctx)
            : applyDecision(rec, args.ctx, step.record),
      }
    })

  return {
    async start(args: {
      feedback: FeedbackInputInit
      codeFindings?: CodeFindingInit[]
      signal?: AbortSignal
    }): Promise<RunResult> {
      const feedback = parseFeedback(args.feedback)
      const codeFindings =
        args.codeFindings === undefined
          ? undefined
          : parseCodeFindings(await redactReturned(args.codeFindings))
      const runId = idGenerator.next()
      const inputHash = await computeInputHash(feedback.text)
      const now = clock.now().toISOString()
      const started: RunEvent = {
        schemaVersion: SCHEMA_VERSION,
        seq: 0,
        runId,
        at: now,
        type: 'run_started',
        payload: {
          sourceKind: feedback.source.kind,
          ...(codeFindings && { codeFindings: codeFindings.length }),
        },
        inputHash,
      }
      const snapshot: RunSnapshot = {
        schemaVersion: SCHEMA_VERSION,
        id: runId,
        version: 1,
        status: 'created',
        input: { source: feedback.source, attachments: feedback.attachments },
        inputHash,
        ...(codeFindings && { codeFindings }),
        decisions: [],
        events: [started],
        attempts: { intake: 0, pm: 0, critic: 0 },
        createdAt: now,
        updatedAt: now,
      }
      args.signal?.throwIfAborted()
      await store.create(snapshot)
      logger?.info('run started', { runId, inputHash })
      const rec = recorder(snapshot)
      const ctx: RunContext = {
        feedback,
        sourceText: feedback.text,
        language: detectLanguage(feedback.source.locale, feedback.text),
        signal: args.signal,
      }
      try {
        await rec.update({ attempts: { ...snapshot.attempts, intake: 1 } }, 'intaking')
        return await intakeAndDraft(rec, ctx, feedback)
      } catch (error) {
        if (isVersionConflict(error)) return recoverFromConflict(runId, rec)
        throw error
      }
    },

    async resume(args: {
      runId: string
      gateId: string
      decision: HumanDecisionInit
      feedback?: FeedbackInputInit
      signal?: AbortSignal
    }): Promise<RunResult> {
      const decision = parseDecision(args.decision, args.gateId)
      const feedback = args.feedback === undefined ? undefined : parseFeedback(args.feedback)
      const run = await loadRun(args.runId)
      if (feedback && (await computeInputHash(feedback.text)) !== run.inputHash) {
        throw new KurokoError(
          'invalid_input',
          `feedback does not match the input of run "${run.id}" (inputHash differs)`,
        )
      }
      const ctx = contextFor(run, feedback, args.signal)
      return resumeWith({ runId: args.runId, gateId: args.gateId, decision, ctx })
    },

    async expire(args: { runId: string; signal?: AbortSignal }): Promise<RunResult> {
      return withRetry(args.runId, async () => {
        const run = await loadRun(args.runId)
        if (isTerminal(run.status)) return resultOf(run)
        const gate = run.gate
        if (!gate || !isWaiting(run.status)) {
          throw new KurokoError(
            'version_conflict',
            `run "${run.id}" is ${run.status}, not waiting at a gate`,
          )
        }
        if (!isPastDeadline(gate, clock.now())) return resultOf(run)
        args.signal?.throwIfAborted()
        const rec = recorder(run)
        const ctx = contextFor(run, undefined, args.signal)
        return { rec, run, result: () => expireGate(rec, ctx) }
      })
    },

    getRun: loadRun,

    async cancel(args: { runId: string; reason?: string }): Promise<RunResult> {
      for (let attempt = 0; ; attempt++) {
        const run = await loadRun(args.runId)
        if (isTerminal(run.status)) return resultOf(run)
        const rec = recorder(run)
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
