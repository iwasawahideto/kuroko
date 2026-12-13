import { type DeterministicChecks, type EvalScore, Rubric, type TriageResult } from '../contracts'
import { KurokoError } from '../errors'
import type { Clock, Logger, ModelPort, Redactor } from '../ports'
import { checkSpec, type EvalIssue } from './deterministic'
import type { GoldenRecord, GoldenSplit } from './golden'
import { JUDGE_PROMPT_VERSION } from './prompts'
import { defaultRubric } from './rubric'
import { evaluateSpec } from './score'

export type GeneratedSpec =
  | {
      kind: 'spec'
      spec: unknown
      /** 'draft' は完了しなかった run の草案（SpecDraft）を採点するとき */
      phase: 'finalize' | 'draft'
      triage?: TriageResult
      generator?: { modelId?: string; promptVersion?: string }
      note?: string
    }
  | { kind: 'none'; reason: string }

export interface RunDatasetOptions {
  records: readonly GoldenRecord[]
  rubric?: Rubric
  /** 採点モデル。未指定なら決定論チェックだけを行う */
  model?: ModelPort
  /** Spec の作り方。未指定なら各レコードの idealSpec を SpecDraft として扱う */
  generate?: (record: GoldenRecord) => Promise<GeneratedSpec>
  glossary?: readonly string[]
  redactor?: Redactor
  logger?: Logger
  clock?: Clock
  abortSignal?: AbortSignal
}

export type EvalMode = 'llm' | 'deterministic'

export type RecordStatus = 'scored' | 'checked' | 'no_spec' | 'skipped' | 'error'

export interface RecordResult {
  id: string
  split: GoldenSplit
  tags: string[]
  status: RecordStatus
  /** scored / checked のときだけ。no_spec（LLM 採点時）は不合格 */
  passed?: boolean
  /** 平均に入れる重み付きスコア。LLM 採点で Spec が作れなかった場合は 0 */
  weightedScore?: number
  score?: EvalScore
  deterministic?: DeterministicChecks
  issues: EvalIssue[]
  /** no_spec / skipped / error の理由、または生成時の注記 */
  notes: string[]
  generator?: { modelId?: string; promptVersion?: string }
}

export interface SplitSummary {
  count: number
  scored: number
  passed: number
  average?: number
}

export interface DimensionSummary {
  id: string
  name: string
  weight: number
  average?: number
  belowMin: number
}

export interface DatasetSummary {
  total: number
  passed: number
  failed: number
  skipped: number
  errored: number
  overall: SplitSummary
  splits: Record<GoldenSplit, SplitSummary>
  dimensions: DimensionSummary[]
}

export interface DatasetResult {
  mode: EvalMode
  rubric: Rubric
  judge?: { modelIds: string[]; promptVersion: string }
  generator: { modelIds: string[]; promptVersions: string[] }
  records: RecordResult[]
  summary: DatasetSummary
}

const round = (value: number): number => Math.round(value * 10_000) / 10_000

const average = (values: readonly number[]): number | undefined =>
  values.length === 0 ? undefined : round(values.reduce((a, b) => a + b, 0) / values.length)

const errorMessage = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

const unique = (values: readonly (string | undefined)[]): string[] =>
  [...new Set(values.filter((value): value is string => value !== undefined))].sort()

const fromIdealSpec = (record: GoldenRecord): GeneratedSpec =>
  record.idealSpec === undefined
    ? { kind: 'none', reason: 'idealSpec がなく、Spec を生成していない' }
    : { kind: 'spec', spec: record.idealSpec, phase: 'draft' }

async function evaluateRecord(
  record: GoldenRecord,
  rubric: Rubric,
  options: RunDatasetOptions,
): Promise<RecordResult> {
  const base = { id: record.id, split: record.split, tags: record.tags, issues: [], notes: [] }
  let generated: GeneratedSpec
  try {
    generated = options.generate ? await options.generate(record) : fromIdealSpec(record)
  } catch (error) {
    return { ...base, status: 'error', notes: [`生成に失敗: ${errorMessage(error)}`] }
  }
  if (generated.kind === 'none') {
    return options.model
      ? { ...base, status: 'no_spec', passed: false, weightedScore: 0, notes: [generated.reason] }
      : { ...base, status: 'skipped', notes: [generated.reason] }
  }
  const notes = generated.note === undefined ? [] : [generated.note]
  const generator = generated.generator && { generator: generated.generator }
  const context = {
    phase: generated.phase,
    expectations: record.expectations,
    ...(generated.triage && { triage: generated.triage }),
    ...(options.glossary && { glossary: options.glossary }),
  }
  if (!options.model) {
    const text = options.redactor
      ? await options.redactor.redact(record.feedback.text)
      : record.feedback.text
    const report = checkSpec(generated.spec, { ...context, feedback: { text } })
    return {
      ...base,
      ...generator,
      status: 'checked',
      passed: report.passed,
      deterministic: report.checks,
      issues: report.issues,
      notes,
    }
  }
  try {
    const { score, issues } = await evaluateSpec(generated.spec, record.feedback, {
      ...context,
      model: options.model,
      rubric,
      ...(options.generate && record.idealSpec !== undefined && { idealSpec: record.idealSpec }),
      ...(options.redactor && { redactor: options.redactor }),
      ...(options.logger && { logger: options.logger }),
      ...(options.clock && { clock: options.clock }),
      ...(options.abortSignal && { abortSignal: options.abortSignal }),
    })
    return {
      ...base,
      ...generator,
      status: 'scored',
      passed: score.passed,
      weightedScore: score.weightedScore,
      score,
      deterministic: score.deterministic,
      issues,
      notes,
    }
  } catch (error) {
    return {
      ...base,
      ...generator,
      status: 'error',
      notes: [...notes, `採点に失敗: ${errorMessage(error)}`],
    }
  }
}

const summarizeSplit = (records: readonly RecordResult[]): SplitSummary => {
  const scores = records.flatMap((r) => (r.weightedScore === undefined ? [] : [r.weightedScore]))
  const avg = average(scores)
  return {
    count: records.length,
    scored: records.filter((r) => r.status === 'scored' || r.status === 'checked').length,
    passed: records.filter((r) => r.passed === true).length,
    ...(avg !== undefined && { average: avg }),
  }
}

export const summarize = (rubric: Rubric, records: readonly RecordResult[]): DatasetSummary => ({
  total: records.length,
  passed: records.filter((r) => r.passed === true).length,
  failed: records.filter((r) => r.passed === false).length,
  skipped: records.filter((r) => r.status === 'skipped').length,
  errored: records.filter((r) => r.status === 'error').length,
  overall: summarizeSplit(records),
  splits: {
    dev: summarizeSplit(records.filter((r) => r.split === 'dev')),
    holdout: summarizeSplit(records.filter((r) => r.split === 'holdout')),
  },
  dimensions: rubric.dimensions.map((dimension) => {
    const scores = records.flatMap((r) =>
      (r.score?.dimensions ?? []).filter((d) => d.id === dimension.id).map((d) => d.score),
    )
    const avg = average(scores)
    return {
      id: dimension.id,
      name: dimension.name,
      weight: dimension.weight,
      ...(avg !== undefined && { average: avg }),
      belowMin: scores.filter((score) => score < rubric.minDimensionScore).length,
    }
  }),
})

/** Golden Dataset の各レコードで Spec を用意し、決定論チェックと（model があれば）LLM 採点を行う。レコードは順に処理する */
export async function runDataset(options: RunDatasetOptions): Promise<DatasetResult> {
  const parsedRubric = Rubric.safeParse(options.rubric ?? defaultRubric)
  if (!parsedRubric.success) {
    throw new KurokoError('invalid_rubric', 'rubric is invalid; build it with defineRubric()', {
      cause: parsedRubric.error,
    })
  }
  const rubric = parsedRubric.data
  const records: RecordResult[] = []
  for (const record of options.records) {
    options.abortSignal?.throwIfAborted()
    const result = await evaluateRecord(record, rubric, options)
    options.logger?.info('eval record finished', {
      stage: 'eval',
      recordId: record.id,
      status: result.status,
      ...(result.weightedScore !== undefined && { weightedScore: result.weightedScore }),
    })
    records.push(result)
  }
  const mode: EvalMode = options.model ? 'llm' : 'deterministic'
  return {
    mode,
    rubric,
    ...(mode === 'llm' && {
      judge: {
        modelIds: unique(
          records.map((r) => (r.score?.dimensions.length ? r.score.judge.modelId : undefined)),
        ),
        promptVersion: JUDGE_PROMPT_VERSION,
      },
    }),
    generator: {
      modelIds: unique(records.map((r) => r.generator?.modelId)),
      promptVersions: unique(records.map((r) => r.generator?.promptVersion)),
    },
    records,
    summary: summarize(rubric, records),
  }
}
