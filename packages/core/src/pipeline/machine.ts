import type { CodeFinding, RunAttempts, RunStatus, SpecDraft, TriageResult } from '../contracts'
import { codeFindingRefs } from '../contracts/spec-refs'

const TERMINAL: readonly RunStatus[] = ['completed', 'failed', 'cancelled']
const WAITING: readonly RunStatus[] = ['awaiting_human', 'needs_input']

const NEXT: Record<RunStatus, readonly RunStatus[]> = {
  created: ['intaking'],
  intaking: ['needs_input', 'drafting'],
  needs_input: ['intaking'],
  drafting: ['critiquing', 'awaiting_human'],
  critiquing: ['drafting', 'awaiting_human', 'finalizing'],
  awaiting_human: ['drafting', 'finalizing'],
  finalizing: ['completed'],
  completed: [],
  failed: [],
  cancelled: [],
}

export const isTerminal = (status: RunStatus): boolean => TERMINAL.includes(status)

export const isWaiting = (status: RunStatus): boolean => WAITING.includes(status)

export const canTransition = (from: RunStatus, to: RunStatus): boolean => {
  if (isTerminal(from)) return false
  if (to === 'failed' || to === 'cancelled') return true
  return NEXT[from].includes(to)
}

export const assertTransition = (from: RunStatus, to: RunStatus): void => {
  if (from !== to && !canTransition(from, to)) {
    throw new Error(`invalid run transition ${from} → ${to}`)
  }
}

export const assertDecisionAllowed = (status: RunStatus): void => {
  if (!isWaiting(status)) {
    throw new Error(`a human decision can only be applied while waiting at a gate, not ${status}`)
  }
}

export const finalizeBlockers = (
  draft: SpecDraft | undefined,
  triage: TriageResult | undefined,
  codeFindings: readonly CodeFinding[] = [],
): string[] => {
  if (!draft || !triage) return ['the run has no draft or triage to finalize']
  const factIds = new Set(triage.facts.map((fact) => fact.id))
  const acFactIds = new Set(draft.acceptanceCriteria.flatMap((ac) => ac.factIds))
  const traced = new Set(draft.traceability.factIds)
  const codeFindingIds = new Set(codeFindings.map((finding) => finding.id))
  const codeRefs = new Set(codeFindingRefs(draft).map((ref) => ref.id))
  const tracedCode = new Set(draft.traceability.codeFindingIds ?? [])
  return [
    ...draft.openQuestions
      .filter((question) => question.blocking)
      .map((question) => `open question ${question.id} is blocking`),
    ...triage.unknowns
      .filter((unknown) => unknown.blocking)
      .map((unknown) => `intake unknown ${unknown.id} is blocking`),
    ...draft.assumptions
      .filter((assumption) => assumption.needsConfirmation)
      .map((assumption) => `assumption ${assumption.id} needs confirmation`),
    ...draft.acceptanceCriteria
      .filter((ac) => ac.factIds.length === 0)
      .map((ac) => `${ac.id} has no fact`),
    ...[...acFactIds]
      .filter((id) => !factIds.has(id))
      .map((id) => `fact ${id} referenced by an acceptance criterion does not exist`),
    ...[...acFactIds]
      .filter((id) => !traced.has(id))
      .map((id) => `fact ${id} is missing from traceability`),
    ...[...traced]
      .filter((id) => !factIds.has(id))
      .map((id) => `traceability fact ${id} does not exist`),
    ...[...codeRefs]
      .filter((id) => !codeFindingIds.has(id))
      .map((id) => `code finding ${id} referenced by the draft does not exist`),
    ...[...codeRefs]
      .filter((id) => !tracedCode.has(id))
      .map((id) => `code finding ${id} is missing from traceability`),
    ...[...tracedCode]
      .filter((id) => !codeFindingIds.has(id))
      .map((id) => `traceability code finding ${id} does not exist`),
    ...(draft.outOfScope.length === 0 ? ['outOfScope is empty'] : []),
    ...(draft.priorityRules.length === 0 ? ['priorityRules is empty'] : []),
  ]
}

export const assertCanFinalize = (
  draft: SpecDraft | undefined,
  triage: TriageResult | undefined,
  codeFindings?: readonly CodeFinding[],
): void => {
  const blockers = finalizeBlockers(draft, triage, codeFindings)
  if (blockers.length > 0) {
    throw new Error(`cannot enter finalizing: ${blockers.join('; ')}`)
  }
}

export const attemptLimits = (maxHumanGates: number, maxCriticRounds: number): RunAttempts => {
  const passes = maxHumanGates + 1
  return {
    intake: passes,
    pm: passes * maxCriticRounds,
    critic: passes * maxCriticRounds,
  }
}

export const assertWithinAttemptLimits = (attempts: RunAttempts, limits: RunAttempts): void => {
  for (const stage of ['intake', 'pm', 'critic'] as const) {
    if (attempts[stage] > limits[stage]) {
      throw new Error(`${stage} ran ${attempts[stage]} times, more than the limit ${limits[stage]}`)
    }
  }
}
