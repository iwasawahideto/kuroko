import {
  type CodeFinding,
  type CritiqueReport,
  type ProposalAlternative,
  SCHEMA_VERSION,
  type SpecDraft,
  type Ticket,
  type TriageResult,
} from '../../contracts'
import { PROPOSAL_MAX_ALTERNATIVES } from '../../contracts/limits'
import { isProvisional, REQUESTER_MAX_DECISIONS } from '../../pipeline/gates'
import { generateStructured, type ModelFailureReason } from '../../pipeline/generate'
import type { Clock, Logger, ModelPort } from '../../ports'
import { buildRepairPrompt, type IssueLike, type OutputLanguage } from '../boundary'
import {
  buildCriticPrompt,
  CRITIC_MAX_OUTPUT_TOKENS,
  CRITIC_PROMPT_VERSION,
  CRITIC_SYSTEM_PROMPT,
  CRITIC_TEMPERATURE,
} from './prompts'
import { CriticModelOutput } from './schema'

export interface CriticDeps {
  model: ModelPort
  logger?: Logger
  clock?: Clock
  abortSignal?: AbortSignal
}

export interface CriticInput {
  draft: SpecDraft
  triage: TriageResult
  hints: readonly IssueLike[]
  language: OutputLanguage
  inputHash: string
  codeFindings?: readonly CodeFinding[]
  tickets?: readonly Ticket[]
  focusIds?: readonly string[]
}

export interface CriticMeta {
  promptVersion: string
  modelCalls: number
  outsideFocus?: number
}

export type CriticOutcome =
  | { kind: 'reviewed'; report: CritiqueReport; meta: CriticMeta & { modelId: string } }
  | { kind: 'failed'; reason: ModelFailureReason; detail: string; meta: CriticMeta }

export async function critiqueSpec(input: CriticInput, deps: CriticDeps): Promise<CriticOutcome> {
  const { model, logger, clock, abortSignal } = deps
  const logFields = {
    stage: 'critic',
    inputHash: input.inputHash,
    promptVersion: CRITIC_PROMPT_VERSION,
  }
  const generated = await generateStructured({
    model,
    schema: CriticModelOutput,
    system: CRITIC_SYSTEM_PROMPT,
    prompt: buildCriticPrompt(input),
    repairPrompt: buildRepairPrompt,
    temperature: CRITIC_TEMPERATURE,
    maxOutputTokens: CRITIC_MAX_OUTPUT_TOKENS,
    ...(clock && { clock }),
    ...(logger && { logger }),
    ...(abortSignal && { abortSignal }),
    logFields,
  })
  const meta = { promptVersion: CRITIC_PROMPT_VERSION, modelCalls: generated.calls }
  if (!generated.ok) {
    logger?.error('critic failed', {
      ...logFields,
      reason: generated.reason,
      modelCalls: generated.calls,
    })
    return { kind: 'failed', reason: generated.reason, detail: generated.detail, meta }
  }
  const focus = input.focusIds && input.focusIds.length > 0 ? new Set(input.focusIds) : undefined
  const kept = focus
    ? generated.object.findings.filter(
        (finding) =>
          finding.targetIds.length === 0 || finding.targetIds.some((id) => focus.has(id)),
      )
    : generated.object.findings
  const known = new Set((input.codeFindings ?? []).map((finding) => finding.id))
  const provisional = input.draft.assumptions.filter(isProvisional)
  const hasRoom = (targetIds: readonly string[]): boolean => {
    const settled = input.draft.assumptions.some(
      (assumption) =>
        assumption.proposal && !assumption.needsConfirmation && targetIds.includes(assumption.id),
    )
    if (settled) return false
    const targeted = provisional.filter((assumption) => targetIds.includes(assumption.id))
    return targeted.length > 0
      ? targeted.some(
          (assumption) =>
            (assumption.proposal?.alternatives.length ?? 0) < PROPOSAL_MAX_ALTERNATIVES,
        )
      : provisional.length < REQUESTER_MAX_DECISIONS
  }
  const offersAlternative = ({ codeFindingIds = [] }: ProposalAlternative, targetIds: string[]) =>
    codeFindingIds.length > 0 && codeFindingIds.every((id) => known.has(id)) && hasRoom(targetIds)
  let droppedAlternatives = 0
  const reviewed = kept.flatMap(({ alternative, ...finding }) => {
    if (!alternative || finding.aspect !== 'missing') return [finding]
    if (offersAlternative(alternative, finding.targetIds)) return [{ ...finding, alternative }]
    droppedAlternatives++
    return []
  })
  const report: CritiqueReport = {
    schemaVersion: SCHEMA_VERSION,
    findings: reviewed.map((finding, i) => ({ ...finding, id: `CR${i + 1}` })),
  }
  const count = (severity: string) => report.findings.filter((f) => f.severity === severity).length
  logger?.info('critic reviewed the draft', {
    ...logFields,
    modelId: generated.modelId,
    modelCalls: generated.calls,
    high: count('high'),
    medium: count('medium'),
    low: count('low'),
    ...(droppedAlternatives > 0 && { droppedAlternatives }),
  })
  return {
    kind: 'reviewed',
    report,
    meta: {
      ...meta,
      modelId: generated.modelId,
      ...(focus && { outsideFocus: generated.object.findings.length - kept.length }),
    },
  }
}
