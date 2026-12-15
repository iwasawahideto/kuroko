import type { DeterministicChecks, EvalScore, Rubric, TriageResult } from '../contracts'
import { KurokoError } from '../errors'
import type { Clock, Logger, ModelPort, Redactor } from '../ports'
import { resolveRedactor } from '../privacy/redactor'
import { checkSpec, type EvalIssue } from './deterministic'
import type { GoldenRecord, GoldenSplit } from './golden'
import { round } from './number'
import { JUDGE_PROMPT_VERSION } from './prompts'
import { defaultRubric, defineRubric } from './rubric'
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
  /** 原文の引用照合と採点モデルへの送信の前に適用する。未指定なら createDefaultRedactor()、false で無効。Spec を作った agent と同じ設定にする */
  redactor?: Redactor | false
  logger?: Logger
  clock?: Clock
  abortSignal?: AbortSignal
  /** LLM 採点のとき、各レコードを生成から何回ずつ独立に実行するか（既定 1）。決定論チェックのみでは 1 回だけ実行し、その旨を notes に書く */
  repeats?: number
}

export type EvalMode = 'llm' | 'deterministic'

export type RecordStatus = 'scored' | 'checked' | 'no_spec' | 'skipped' | 'error'

export interface RecordRun {
  status: Extract<RecordStatus, 'scored' | 'no_spec' | 'error'>
  passed?: boolean
  weightedScore?: number
  score?: EvalScore
  issues: EvalIssue[]
  notes: string[]
  generator?: { modelId?: string; promptVersion?: string }
  /** 不合格・エラーの理由。pass なら空 */
  reasons: string[]
}

export interface ScoreStats {
  min: number
  max: number
  /** 母標準偏差 */
  stdev: number
}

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
  /** 成功回数 / repeats。repeats が 2 以上で error でないときだけ */
  passRate?: number
  /** 全 repeats 回が pass。repeats が 2 以上で error でないときだけ */
  passAll?: boolean
  /** repeats 回の重み付きスコアの最小・最大・標準偏差。repeats が 2 以上で error でないときだけ */
  scoreStats?: ScoreStats
  /** 各回の結果。repeats が 2 以上のときだけ */
  runs?: RecordRun[]
}

export interface SplitSummary {
  count: number
  scored: number
  passed: number
  average?: number
  /** 1 回でも pass したケースの割合（error を除く）。repeats が 2 以上のときだけ */
  passAtK?: number
  /** 全 repeats 回 pass したケースの割合（error を除く）。repeats が 2 以上のときだけ */
  passHatK?: number
}

export interface DimensionSummary {
  id: string
  name: string
  weight: number
  average?: number
  belowMin: number
}

export interface DatasetSummary {
  /** 各レコードの実行回数。2 以上のときだけ（ないときは 1） */
  repeats?: number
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
  /** repeats の扱いなど、実行についての注記。あるときだけ */
  notes?: string[]
  records: RecordResult[]
  summary: DatasetSummary
}

const average = (values: readonly number[]): number | undefined =>
  values.length === 0 ? undefined : round(values.reduce((a, b) => a + b, 0) / values.length)

const errorMessage = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

const unique = (values: readonly (string | undefined)[]): string[] =>
  [...new Set(values.filter((value): value is string => value !== undefined))].sort()

const scoreStats = (values: readonly number[]): ScoreStats => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return { min: Math.min(...values), max: Math.max(...values), stdev: round(Math.sqrt(variance)) }
}

const uniqueIssues = (issues: readonly EvalIssue[]): EvalIssue[] => {
  const seen = new Set<string>()
  return issues.filter((issue) => {
    const key = JSON.stringify([issue.severity, issue.code, issue.message, issue.path])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

interface Judged {
  status: RecordStatus
  notes: readonly string[]
  issues: readonly EvalIssue[]
  score?: EvalScore | undefined
}

export const judgementReasons = (rubric: Rubric, judged: Judged): string[] => {
  const reasons = judged.status === 'error' || judged.status === 'no_spec' ? [...judged.notes] : []
  for (const issue of judged.issues) {
    if (issue.severity === 'error') reasons.push(`${issue.code}: ${issue.message}`)
  }
  if (judged.score && judged.score.dimensions.length > 0) {
    for (const dimension of judged.score.dimensions) {
      if (dimension.score < rubric.minDimensionScore) {
        const name = rubric.dimensions.find((d) => d.id === dimension.id)?.name ?? dimension.id
        reasons.push(
          `${name} が ${dimension.score} 点（最低 ${rubric.minDimensionScore} 点）: ${dimension.rationale}`,
        )
      }
    }
    if (judged.score.weightedScore < rubric.passThreshold) {
      reasons.push(
        `重み付きスコア ${judged.score.weightedScore.toFixed(3)} が ${rubric.passThreshold.toFixed(2)} 未満`,
      )
    }
  }
  return reasons
}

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
  const redactor = resolveRedactor(options.redactor)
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
    ...(record.codeFindings && { codeFindings: record.codeFindings }),
    ...(generated.triage && { triage: generated.triage }),
    ...(options.glossary && { glossary: options.glossary }),
  }
  if (!options.model) {
    const text = redactor ? await redactor.redact(record.feedback.text) : record.feedback.text
    const report = checkSpec(generated.spec, {
      ...context,
      ...(record.tickets && { tickets: record.tickets }),
      feedback: { text },
    })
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
      redactor: redactor ?? false,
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

const attemptsOf = (record: RecordResult): readonly (RecordResult | RecordRun)[] =>
  record.runs ?? [record]

const ratio = (records: readonly RecordResult[], predicate: (r: RecordResult) => boolean) =>
  round(records.filter(predicate).length / records.length)

const summarizeSplit = (records: readonly RecordResult[]): SplitSummary => {
  const scores = records.flatMap((r) => (r.weightedScore === undefined ? [] : [r.weightedScore]))
  const avg = average(scores)
  const rated = records.filter((r) => r.passRate !== undefined)
  return {
    count: records.length,
    scored: records.filter((r) => r.status === 'scored' || r.status === 'checked').length,
    passed: records.filter((r) => r.passed === true).length,
    ...(avg !== undefined && { average: avg }),
    ...(rated.length > 0 && {
      passAtK: ratio(rated, (r) => (r.passRate ?? 0) > 0),
      passHatK: ratio(rated, (r) => r.passAll === true),
    }),
  }
}

const summarize = (
  rubric: Rubric,
  records: readonly RecordResult[],
  repeats: number,
): DatasetSummary => ({
  ...(repeats > 1 && { repeats }),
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
    const scores = records
      .filter((r) => r.status !== 'error')
      .flatMap((r) =>
        attemptsOf(r).flatMap((a) =>
          (a.score?.dimensions ?? []).filter((d) => d.id === dimension.id).map((d) => d.score),
        ),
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

const toRun = (rubric: Rubric, result: RecordResult): RecordRun => ({
  status: result.status === 'scored' || result.status === 'no_spec' ? result.status : 'error',
  ...(result.passed !== undefined && { passed: result.passed }),
  ...(result.weightedScore !== undefined && { weightedScore: result.weightedScore }),
  ...(result.score && { score: result.score }),
  issues: result.issues,
  notes: result.notes,
  ...(result.generator && { generator: result.generator }),
  reasons: judgementReasons(rubric, result),
})

const aggregateRuns = (
  record: GoldenRecord,
  rubric: Rubric,
  results: readonly RecordResult[],
): RecordResult => {
  const generator = results.find((r) => r.generator)?.generator
  const common = {
    issues: uniqueIssues(results.flatMap((r) => r.issues)),
    notes: results.flatMap((r, i) => r.notes.map((note) => `${i + 1} 回目: ${note}`)),
    ...(generator && { generator }),
    runs: results.map((r) => toRun(rubric, r)),
  }
  const base = { id: record.id, split: record.split, tags: record.tags }
  if (results.some((r) => r.status === 'error')) return { ...base, status: 'error', ...common }
  const scores = results.map((r) => r.weightedScore ?? 0)
  const passes = results.filter((r) => r.passed === true).length
  const passAll = passes === results.length
  return {
    ...base,
    status: results.some((r) => r.status === 'scored') ? 'scored' : 'no_spec',
    passed: passAll,
    weightedScore: average(scores) ?? 0,
    passRate: round(passes / results.length),
    passAll,
    scoreStats: scoreStats(scores),
    ...common,
  }
}

async function repeatRecord(
  record: GoldenRecord,
  rubric: Rubric,
  options: RunDatasetOptions,
  repeats: number,
): Promise<RecordResult> {
  const results: RecordResult[] = []
  for (let run = 1; run <= repeats; run++) {
    if (run > 1) options.abortSignal?.throwIfAborted()
    const result = await evaluateRecord(record, rubric, options)
    options.logger?.info('eval run finished', {
      stage: 'eval',
      recordId: record.id,
      run,
      repeats,
      status: result.status,
      ...(result.weightedScore !== undefined && { weightedScore: result.weightedScore }),
    })
    results.push(result)
    if (result.status === 'error') break
  }
  return aggregateRuns(record, rubric, results)
}

const resolveRepeats = (options: RunDatasetOptions): { repeats: number; notes: string[] } => {
  const requested = options.repeats ?? 1
  if (!Number.isInteger(requested) || requested < 1) {
    throw new KurokoError('invalid_input', `repeats must be a positive integer (got ${requested})`)
  }
  if (requested === 1) return { repeats: 1, notes: [] }
  if (!options.model) {
    return {
      repeats: 1,
      notes: [
        `決定論チェックのみのため、repeats ${requested} を指定しても各レコードを 1 回だけ実行した（同じ入力なら結果が変わらない）。`,
      ],
    }
  }
  return {
    repeats: requested,
    notes: [
      `repeats ${requested}: 各レコードを生成から ${requested} 回ずつ独立に実行した。生成と採点の回数が ${requested} 倍になるため、コストと所要時間も約 ${requested} 倍になる。`,
    ],
  }
}

/** Golden Dataset の各レコードで Spec を用意し、決定論チェックと（model があれば）LLM 採点を行う。レコードは順に処理する。repeats が 2 以上なら LLM 採点のときだけ各レコードを repeats 回実行する */
export async function runDataset(options: RunDatasetOptions): Promise<DatasetResult> {
  const rubric = defineRubric(options.rubric ?? defaultRubric)
  const { repeats, notes } = resolveRepeats(options)
  const records: RecordResult[] = []
  for (const record of options.records) {
    options.abortSignal?.throwIfAborted()
    const result =
      repeats === 1
        ? await evaluateRecord(record, rubric, options)
        : await repeatRecord(record, rubric, options, repeats)
    options.logger?.info('eval record finished', {
      stage: 'eval',
      recordId: record.id,
      status: result.status,
      ...(result.weightedScore !== undefined && { weightedScore: result.weightedScore }),
      ...(result.runs && { runs: result.runs.length, repeats }),
      ...(result.passRate !== undefined && { passRate: result.passRate }),
    })
    records.push(result)
  }
  const mode: EvalMode = options.model ? 'llm' : 'deterministic'
  const attempts = records.flatMap(attemptsOf)
  return {
    mode,
    rubric,
    ...(mode === 'llm' && {
      judge: {
        modelIds: unique(
          attempts.map((a) => (a.score?.dimensions.length ? a.score.judge.modelId : undefined)),
        ),
        promptVersion: JUDGE_PROMPT_VERSION,
      },
    }),
    generator: {
      modelIds: unique(attempts.map((a) => a.generator?.modelId)),
      promptVersions: unique(attempts.map((a) => a.generator?.promptVersion)),
    },
    ...(notes.length > 0 && { notes }),
    records,
    summary: summarize(rubric, records, repeats),
  }
}
