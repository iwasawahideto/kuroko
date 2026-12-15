import { z } from 'zod'
import { buildRepairPrompt, detectLanguage } from '../agents/boundary'
import {
  type CodeFindingInit,
  CodeFindings,
  type DimensionScore,
  type EvalScore,
  FeedbackInput,
  type FeedbackInputInit,
  type Rubric,
  SCHEMA_VERSION,
  type Spec,
  type SpecDraft,
  type Ticket,
  Tickets,
  type TriageResult,
} from '../contracts'
import { KurokoError } from '../errors'
import { generateStructured } from '../pipeline/generate'
import type { Clock, Logger, ModelPort, Redactor } from '../ports'
import { computeInputHash } from '../privacy/hash'
import { resolveRedactor } from '../privacy/redactor'
import { type CheckSpecOptions, checkSpec, type EvalIssue } from './deterministic'
import { GoldenExpectations, type GoldenExpectationsInit } from './golden'
import { round } from './number'
import {
  buildJudgePrompt,
  JUDGE_MAX_OUTPUT_TOKENS,
  JUDGE_PROMPT_VERSION,
  JUDGE_SYSTEM_PROMPT,
  JUDGE_TEMPERATURE,
} from './prompts'
import { defaultRubric, defineRubric } from './rubric'

export interface ScoreSpecOptions {
  /** 採点モデル。生成に使ったモデルと別のモデルを推奨する */
  model: ModelPort
  /** 未指定なら defaultRubric */
  rubric?: Rubric
  phase?: CheckSpecOptions['phase']
  triage?: TriageResult
  /** Spec が codeFindingIds で参照するコードの事実。決定論チェックの照合に使い、採点モデルにも渡す。不正なら invalid_input */
  codeFindings?: readonly CodeFindingInit[]
  /** Spec が relatedTickets で参照する関連チケット。決定論チェックの照合だけに使い、採点モデルには渡さない。不正なら invalid_input */
  tickets?: readonly Ticket[]
  glossary?: readonly string[]
  expectations?: GoldenExpectationsInit
  /** 人手で書いた理想の Spec。採点モデルに参考として渡す（正解として扱わせない） */
  idealSpec?: unknown
  /** 原文（引用の照合の前にも）・expectations・idealSpec・codeFindings を採点モデルへ送る前に適用する。expectations の決定論チェックには適用前の値を使う。未指定なら createDefaultRedactor()、false で無効 */
  redactor?: Redactor | false
  logger?: Logger
  clock?: Clock
  abortSignal?: AbortSignal
}

interface SpecEvaluation {
  score: EvalScore
  issues: EvalIssue[]
}

export const judgeOutputSchema = (rubric: Rubric) => {
  const ids = rubric.dimensions.map((dimension) => dimension.id) as [string, ...string[]]
  return z
    .object({
      dimensions: z.array(
        z.object({
          id: z.enum(ids),
          score: z.number().int().min(0).max(4),
          rationale: z.string().min(1),
          evidence: z.array(z.string()).default([]),
        }),
      ),
    })
    .superRefine((output, ctx) => {
      for (const id of ids) {
        const count = output.dimensions.filter((dimension) => dimension.id === id).length
        if (count !== 1) {
          ctx.addIssue({
            code: 'custom',
            message: `dimension "${id}" must appear exactly once, found ${count}`,
            path: ['dimensions'],
          })
        }
      }
    })
}

export const aggregate = (
  rubric: Rubric,
  dimensions: readonly DimensionScore[],
): { weightedScore: number; maxTotal: number; meetsThreshold: boolean } => {
  const byId = new Map(dimensions.map((dimension) => [dimension.id, dimension.score]))
  const weightedScore = round(
    rubric.dimensions.reduce(
      (sum, dimension) => sum + (dimension.weight * (byId.get(dimension.id) ?? 0)) / 4,
      0,
    ),
  )
  const meetsThreshold =
    weightedScore >= rubric.passThreshold &&
    rubric.dimensions.every(
      (dimension) => (byId.get(dimension.id) ?? 0) >= rubric.minDimensionScore,
    )
  return { weightedScore, maxTotal: rubric.dimensions.length * 4, meetsThreshold }
}

const resolveFeedback = async (
  input: FeedbackInputInit | undefined,
  redactor: Redactor | undefined,
): Promise<FeedbackInput | undefined> => {
  if (input === undefined) return undefined
  const parsed = FeedbackInput.safeParse(input)
  if (!parsed.success) {
    throw new KurokoError('invalid_input', 'feedback is not a valid FeedbackInput', {
      cause: parsed.error,
    })
  }
  return redactor ? { ...parsed.data, text: await redactor.redact(parsed.data.text) } : parsed.data
}

const judgedExpectations = ({
  expectedRelatedTickets: _related,
  expectedHandoffs: _handoffs,
  ...rest
}: GoldenExpectations) => rest

const resolveExpectations = (
  input: GoldenExpectationsInit | undefined,
): GoldenExpectations | undefined => {
  if (input === undefined) return undefined
  const parsed = GoldenExpectations.safeParse(input)
  if (!parsed.success) {
    throw new KurokoError('invalid_input', 'expectations are not valid GoldenExpectations', {
      cause: parsed.error,
    })
  }
  return parsed.data
}

const resolveCodeFindings = (input: readonly CodeFindingInit[] | undefined) => {
  if (input === undefined) return undefined
  const parsed = CodeFindings.safeParse(input)
  if (!parsed.success) {
    throw new KurokoError('invalid_input', 'codeFindings are not valid CodeFindings', {
      cause: parsed.error,
    })
  }
  return parsed.data
}

const resolveTickets = (input: readonly Ticket[] | undefined) => {
  if (input === undefined) return undefined
  const parsed = Tickets.safeParse(input)
  if (!parsed.success) {
    throw new KurokoError('invalid_input', 'tickets are not valid Tickets', {
      cause: parsed.error,
    })
  }
  return parsed.data
}

const forJudge = async (data: unknown, redactor: Redactor | undefined): Promise<string> => {
  const json = JSON.stringify(data, null, 2)
  return redactor ? redactor.redact(json) : json
}

export async function evaluateSpec(
  spec: unknown,
  input: FeedbackInputInit | undefined,
  options: ScoreSpecOptions,
): Promise<SpecEvaluation> {
  const rubric = options.rubric === undefined ? defaultRubric : defineRubric(options.rubric)
  const redactor = resolveRedactor(options.redactor)
  const feedback = await resolveFeedback(input, redactor)
  const expectations = resolveExpectations(options.expectations)
  const codeFindings = resolveCodeFindings(options.codeFindings)
  const tickets = resolveTickets(options.tickets)
  const report = checkSpec(spec, {
    ...(options.phase && { phase: options.phase }),
    ...(feedback && { feedback: { text: feedback.text } }),
    ...(options.triage && { triage: options.triage }),
    ...(codeFindings && { codeFindings }),
    ...(tickets && { tickets }),
    ...(options.glossary && { glossary: options.glossary }),
    ...(expectations && { expectations }),
  })
  const base = {
    schemaVersion: SCHEMA_VERSION,
    specId: report.specId,
    rubricId: rubric.id,
    rubricVersion: rubric.version,
    maxTotal: rubric.dimensions.length * 4,
    deterministic: report.checks,
  }
  if (!report.checks.schemaValid) {
    return {
      score: {
        ...base,
        weightedScore: 0,
        dimensions: [],
        passed: false,
        judge: { modelId: 'none', promptVersion: JUDGE_PROMPT_VERSION },
      },
      issues: report.issues,
    }
  }
  const draft = spec as Spec | SpecDraft
  const inputHash = await computeInputHash(feedback?.text ?? JSON.stringify(draft))
  const logFields = { stage: 'judge', inputHash, promptVersion: JUDGE_PROMPT_VERSION }
  const generated = await generateStructured({
    model: options.model,
    schema: judgeOutputSchema(rubric),
    system: JUDGE_SYSTEM_PROMPT,
    prompt: buildJudgePrompt({
      rubric,
      spec: draft,
      language: detectLanguage(
        feedback?.source.locale,
        feedback?.text ?? `${draft.title}${draft.problemStatement}`,
      ),
      inputHash,
      ...(feedback && { feedbackText: feedback.text }),
      ...(expectations && {
        expectations: await forJudge(judgedExpectations(expectations), redactor),
      }),
      ...(options.idealSpec !== undefined && {
        idealSpec: await forJudge(options.idealSpec, redactor),
      }),
      ...(codeFindings &&
        codeFindings.length > 0 && {
          codeFindings: await forJudge(codeFindings, redactor),
        }),
    }),
    repairPrompt: buildRepairPrompt,
    temperature: JUDGE_TEMPERATURE,
    maxOutputTokens: JUDGE_MAX_OUTPUT_TOKENS,
    ...(options.clock && { clock: options.clock }),
    ...(options.logger && { logger: options.logger }),
    ...(options.abortSignal && { abortSignal: options.abortSignal }),
    logFields,
  })
  if (!generated.ok) {
    options.logger?.error('judge failed', { ...logFields, reason: generated.reason })
    throw new KurokoError(generated.reason, `judge failed: ${generated.detail}`, {
      ...(generated.retryable === false && { retryable: false }),
    })
  }
  const byId = new Map(generated.object.dimensions.map((dimension) => [dimension.id, dimension]))
  const dimensions: DimensionScore[] = rubric.dimensions.map((dimension) => {
    const scored = byId.get(dimension.id) as DimensionScore
    return {
      id: dimension.id,
      score: scored.score,
      rationale: scored.rationale,
      evidence: scored.evidence,
    }
  })
  const { weightedScore, meetsThreshold } = aggregate(rubric, dimensions)
  options.logger?.info('judge scored the spec', {
    ...logFields,
    modelId: generated.modelId,
    modelCalls: generated.calls,
    weightedScore,
  })
  return {
    score: {
      ...base,
      weightedScore,
      dimensions,
      passed: report.passed && meetsThreshold,
      judge: { modelId: generated.modelId, promptVersion: JUDGE_PROMPT_VERSION },
    },
    issues: report.issues,
  }
}

/** 決定論チェックの後に LLM で採点する。決定論の error が1件でもあれば、LLM の点に関係なく passed は false */
export async function scoreSpec(
  spec: Spec | SpecDraft,
  input: FeedbackInputInit | undefined,
  options: ScoreSpecOptions,
): Promise<EvalScore> {
  return (await evaluateSpec(spec, input, options)).score
}
