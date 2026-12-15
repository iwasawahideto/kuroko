import type {
  CodeFinding,
  CritiqueFinding,
  FeedbackSource,
  SpecDraft,
  Ticket,
  TriageResult,
} from '../../contracts'
import { generateStructured, type ModelFailureReason } from '../../pipeline/generate'
import type { Clock, Logger, ModelPort } from '../../ports'
import { buildRepairPrompt, type OutputLanguage } from '../boundary'
import {
  buildPmPrompt,
  PM_MAX_OUTPUT_TOKENS,
  PM_PROMPT_VERSION,
  PM_SYSTEM_PROMPT,
  PM_TEMPERATURE,
  type PmDecision,
  type PmRevision,
} from './prompts'
import { PmModelOutput, type SpecBody } from './schema'
import {
  assembleDraft,
  checkDraft,
  type DraftIds,
  type DraftIssue,
  isBlockingDraftIssue,
} from './verify'

export interface PmDeps {
  model: ModelPort
  logger?: Logger
  clock?: Clock
  abortSignal?: AbortSignal
}

export interface PmInput {
  triage: TriageResult
  source: Pick<FeedbackSource, 'kind'>
  feedbackText: string
  language: OutputLanguage
  inputHash: string
  ids: DraftIds
  codeFindings?: readonly CodeFinding[]
  tickets?: readonly Ticket[]
  decisions?: readonly PmDecision[]
  revision?: {
    previous: SpecBody & Partial<Pick<PmModelOutput, 'requestedSolutionDecisions'>>
    findings: readonly CritiqueFinding[]
  }
}

export interface PmMeta {
  promptVersion: string
  modelCalls: number
  regenerated: boolean
}

export type PmOutcome =
  | {
      kind: 'drafted'
      draft: SpecDraft
      output: PmModelOutput
      issues: DraftIssue[]
      meta: PmMeta & { modelId: string }
    }
  | { kind: 'rejected'; issues: DraftIssue[]; meta: PmMeta & { modelId: string } }
  | { kind: 'failed'; reason: ModelFailureReason; detail: string; meta: PmMeta }

export async function draftSpec(input: PmInput, deps: PmDeps): Promise<PmOutcome> {
  const { model, logger, clock, abortSignal } = deps
  const logFields = { stage: 'pm', inputHash: input.inputHash, promptVersion: PM_PROMPT_VERSION }
  let modelCalls = 0

  const generate = async (revision: PmRevision | undefined) => {
    const generated = await generateStructured({
      model,
      schema: PmModelOutput,
      system: PM_SYSTEM_PROMPT,
      prompt: buildPmPrompt({
        triage: input.triage,
        source: input.source,
        language: input.language,
        inputHash: input.inputHash,
        ...(input.codeFindings && { codeFindings: input.codeFindings }),
        ...(input.tickets && { tickets: input.tickets }),
        ...(input.decisions && { decisions: input.decisions }),
        ...(revision && { revision }),
      }),
      repairPrompt: buildRepairPrompt,
      temperature: PM_TEMPERATURE,
      maxOutputTokens: PM_MAX_OUTPUT_TOKENS,
      ...(clock && { clock }),
      ...(logger && { logger }),
      ...(abortSignal && { abortSignal }),
      logFields,
    })
    modelCalls += generated.calls
    if (!generated.ok) return generated
    const output = generated.object
    const draft = assembleDraft(output, input.ids)
    const issues = checkDraft(draft, output.requestedSolutionDecisions, input)
    return { ...generated, output, draft, issues }
  }

  const first = await generate(input.revision)
  const meta = (regenerated: boolean): PmMeta => ({
    promptVersion: PM_PROMPT_VERSION,
    modelCalls,
    regenerated,
  })
  if (!first.ok) {
    logger?.error('pm failed', { ...logFields, reason: first.reason, modelCalls })
    return { kind: 'failed', reason: first.reason, detail: first.detail, meta: meta(false) }
  }
  let result = first
  const blocking = first.issues.filter(isBlockingDraftIssue)
  if (blocking.length > 0) {
    logger?.warn('pm draft failed checks; regenerating once', {
      ...logFields,
      codes: blocking.map((issue) => issue.code),
    })
    const second = await generate({
      previous: first.output,
      ...(input.revision && { findings: input.revision.findings }),
      issues: blocking,
    })
    if (!second.ok) {
      logger?.error('pm failed', { ...logFields, reason: second.reason, modelCalls })
      return { kind: 'failed', reason: second.reason, detail: second.detail, meta: meta(true) }
    }
    result = second
  }
  const regenerated = result !== first
  const remaining = result.issues.filter(isBlockingDraftIssue)
  if (remaining.length > 0) {
    logger?.error('pm draft still fails checks after regeneration', {
      ...logFields,
      codes: remaining.map((issue) => issue.code),
      modelCalls,
    })
    return {
      kind: 'rejected',
      issues: remaining,
      meta: { ...meta(regenerated), modelId: result.modelId },
    }
  }
  logger?.info('pm drafted a spec', {
    ...logFields,
    modelId: result.modelId,
    modelCalls,
    regenerated,
    acceptanceCriteria: result.draft.acceptanceCriteria.length,
    warnings: result.issues.length,
  })
  return {
    kind: 'drafted',
    draft: result.draft,
    output: result.output,
    issues: result.issues,
    meta: { ...meta(regenerated), modelId: result.modelId },
  }
}
