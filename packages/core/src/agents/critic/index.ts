import {
  type CodeFinding,
  type CritiqueReport,
  SCHEMA_VERSION,
  type SpecDraft,
  type TriageResult,
} from '../../contracts'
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
}

export interface CriticMeta {
  promptVersion: string
  modelCalls: number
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
  const report: CritiqueReport = {
    schemaVersion: SCHEMA_VERSION,
    findings: generated.object.findings.map((finding, i) => ({ ...finding, id: `CR${i + 1}` })),
  }
  const count = (severity: string) => report.findings.filter((f) => f.severity === severity).length
  logger?.info('critic reviewed the draft', {
    ...logFields,
    modelId: generated.modelId,
    modelCalls: generated.calls,
    high: count('high'),
    medium: count('medium'),
    low: count('low'),
  })
  return { kind: 'reviewed', report, meta: { ...meta, modelId: generated.modelId } }
}
