import { type FeedbackInput, SCHEMA_VERSION, TriageResult, type Unknown } from '../../contracts'
import { generateStructured, type ModelFailureReason } from '../../pipeline/generate'
import type { Clock, Logger, ModelPort, Redactor } from '../../ports'
import { computeInputHash } from '../../privacy/hash'
import { buildRepairPrompt, detectLanguage } from '../boundary'
import {
  buildIntakePrompt,
  feedbackTagFor,
  INTAKE_MAX_OUTPUT_TOKENS,
  INTAKE_MESSAGES,
  INTAKE_PROMPT_VERSION,
  INTAKE_SYSTEM_PROMPT,
  INTAKE_TEMPERATURE,
} from './prompts'
import { IncompleteTriage, IntakeModelOutput } from './schema'
import { nextUnknownId, pruneReferences, verifyFacts } from './verify'

export const DISCARDED_FACTS_CONFIDENCE_CAP = 0.59

export interface IntakeDeps {
  model: ModelPort
  redactor?: Redactor
  logger?: Logger
  clock?: Clock
  abortSignal?: AbortSignal
}

export interface IntakeMeta {
  inputHash: string
  promptVersion: string
  modelCalls: number
  discardedFactIds: string[]
}

export type IntakeOutcome =
  | { kind: 'triaged'; triage: TriageResult; meta: IntakeMeta & { modelId: string } }
  | { kind: 'insufficient'; triage: IncompleteTriage; meta: IntakeMeta & { modelId: string } }
  | { kind: 'failed'; reason: ModelFailureReason; detail: string; meta: IntakeMeta }

export async function runIntake(input: FeedbackInput, deps: IntakeDeps): Promise<IntakeOutcome> {
  const { model, redactor, logger, clock, abortSignal } = deps
  const inputHash = await computeInputHash(input.text)
  const text = redactor ? await redactor.redact(input.text) : input.text
  const logFields = { stage: 'intake', inputHash, promptVersion: INTAKE_PROMPT_VERSION }

  const generated = await generateStructured({
    model,
    schema: IntakeModelOutput,
    system: INTAKE_SYSTEM_PROMPT,
    prompt: buildIntakePrompt({ text, source: input.source, tag: feedbackTagFor(inputHash) }),
    repairPrompt: buildRepairPrompt,
    temperature: INTAKE_TEMPERATURE,
    maxOutputTokens: INTAKE_MAX_OUTPUT_TOKENS,
    ...(clock && { clock }),
    ...(logger && { logger }),
    ...(abortSignal && { abortSignal }),
    logFields,
  })
  const baseMeta = { inputHash, promptVersion: INTAKE_PROMPT_VERSION, modelCalls: generated.calls }
  if (!generated.ok) {
    logger?.error('intake failed', {
      ...logFields,
      reason: generated.reason,
      modelCalls: generated.calls,
    })
    return {
      kind: 'failed',
      reason: generated.reason,
      detail: generated.detail,
      meta: { ...baseMeta, discardedFactIds: [] },
    }
  }

  const output = generated.object
  const { kept, discarded } = verifyFacts(output.facts, text)
  const discardedFactIds = discarded.map((fact) => fact.id)
  if (discarded.length > 0) {
    logger?.warn('intake discarded facts whose quotes are not in the feedback', {
      ...logFields,
      count: discarded.length,
      factIds: discardedFactIds,
    })
  }
  const pruned = pruneReferences(output, new Set(kept.map((fact) => fact.id)))

  const messages = INTAKE_MESSAGES[detectLanguage(input.source.locale, text)]
  const unknowns: Unknown[] = [...output.unknowns]
  const addUnknown = (
    generatedUnknown: { question: string; whyItMatters: string },
    blocking: boolean,
  ) => {
    unknowns.push({
      id: nextUnknownId(unknowns),
      ...generatedUnknown,
      blocking,
      suggestedOptions: [],
    })
  }
  const missingProblem = pruned.problems.length === 0
  const missingOutcome = pruned.expectedOutcomes.length === 0
  if (discarded.length > 0) addUnknown(messages.unverifiedFacts(discardedFactIds), false)
  if (missingProblem) addUnknown(messages.missingProblem, true)
  if (missingOutcome) addUnknown(messages.missingOutcome, true)

  const confidence =
    discarded.length > 0
      ? Math.min(output.confidence, DISCARDED_FACTS_CONFIDENCE_CAP)
      : output.confidence
  const draft = {
    schemaVersion: SCHEMA_VERSION,
    ...output,
    ...pruned,
    facts: kept,
    unknowns,
    confidence,
  }
  const meta = { ...baseMeta, modelId: generated.modelId, discardedFactIds }
  const outcome: IntakeOutcome =
    !missingProblem && !missingOutcome
      ? { kind: 'triaged', triage: TriageResult.parse(draft), meta }
      : { kind: 'insufficient', triage: IncompleteTriage.parse(draft), meta }
  logger?.info('intake completed', {
    ...logFields,
    kind: outcome.kind,
    modelId: generated.modelId,
    modelCalls: generated.calls,
    facts: kept.length,
    problems: pruned.problems.length,
    unknowns: unknowns.length,
    blockingUnknowns: unknowns.filter((unknown) => unknown.blocking).length,
    discardedFacts: discarded.length,
  })
  return outcome
}
