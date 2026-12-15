import { z } from 'zod'
import { checkUniqueIds } from '../contracts/common'
import {
  type DatasetResult,
  judgementReasons,
  type RecordResult,
  type RecordStatus,
} from './dataset'
import type { GoldenSplit } from './golden'
import { round } from './number'

const REGRESSION_MAX_DROP = 0.05
const CASE_REGRESSION_MAX_DROP = 0.1
const CASE_DROP_POINTS = `${(CASE_REGRESSION_MAX_DROP * 100).toFixed(0)} pt`

const BASELINE_CASE_STATUSES = [
  'scored',
  'no_spec',
  'error',
] as const satisfies readonly RecordStatus[]

const EvalBaselineCase = z.object({
  id: z.string().min(1),
  split: z.literal('holdout'),
  status: z.enum(BASELINE_CASE_STATUSES),
  passed: z.boolean(),
  weightedScore: z.number().min(0).max(1).optional(),
  passRate: z.number().min(0).max(1).optional(),
})

export const EvalBaseline = z.object({
  schemaVersion: z.literal('1'),
  rubric: z.object({ id: z.string(), version: z.string() }),
  judge: z.object({ modelIds: z.array(z.string()), promptVersion: z.string() }),
  generator: z.object({ modelIds: z.array(z.string()), promptVersions: z.array(z.string()) }),
  repeats: z.number().int().min(1).optional(),
  holdout: z.object({ average: z.number().min(0).max(1), count: z.number().int().min(1) }),
  dev: z.object({ average: z.number().min(0).max(1).optional(), count: z.number().int().min(0) }),
  dimensions: z.record(z.string(), z.number().min(0).max(4)),
  cases: z
    .array(EvalBaselineCase)
    .superRefine((cases, ctx) => checkUniqueIds(ctx, cases, []))
    .optional(),
})
export type EvalBaseline = z.infer<typeof EvalBaseline>

export type RegressionResult =
  | { status: 'pass' | 'fail'; current: number; baseline: number; delta: number }
  | { status: 'skipped'; reason: string }

export type CaseRegressionMode = 'fail' | 'strict' | 'off'

type ActiveCaseMode = Exclude<CaseRegressionMode, 'off'>

type CaseOutcome = {
  status: RecordStatus
  passed: boolean
  weightedScore?: number | undefined
  passRate?: number | undefined
}

export interface CaseComparison {
  id: string
  change: 'regressed' | 'improved' | 'declined' | 'unchanged' | 'removed' | 'added'
  baseline?: CaseOutcome
  current?: CaseOutcome
  delta?: number
}

export type CaseRegressionResult =
  | { status: 'pass' | 'fail'; mode: ActiveCaseMode; cases: CaseComparison[] }
  | { status: 'skipped'; reason: string; cases?: CaseComparison[] }

export type FlakyMode = 'fail' | 'report'

export interface FlakyResult {
  status: 'pass' | 'fail'
  mode: FlakyMode
  /** pass が 1 回以上 repeats 回未満のケース（dev を含む。ゲートの判定に使うのは holdout だけ） */
  cases: { id: string; split: GoldenSplit; passes: number; repeats: number }[]
}

export interface EvalGateResult {
  passed: boolean
  failures: string[]
  regression: RegressionResult
  caseRegression: CaseRegressionResult
  /** repeats が 2 以上の LLM 採点のときだけ */
  flaky?: FlakyResult
}

export interface EvalReportOptions {
  baseline?: EvalBaseline
  datasets?: readonly string[]
  notes?: readonly string[]
}

/** LLM 採点の結果から baseline を作る。決定論チェックのみの結果や、holdout の平均がない結果からは作れない（undefined） */
export function createEvalBaseline(result: DatasetResult): EvalBaseline | undefined {
  const holdout = result.summary.splits.holdout
  if (result.mode !== 'llm' || holdout.average === undefined || !result.judge) return undefined
  const dev = result.summary.splits.dev
  return {
    schemaVersion: '1',
    rubric: { id: result.rubric.id, version: result.rubric.version },
    judge: result.judge,
    generator: result.generator,
    ...(result.summary.repeats !== undefined && { repeats: result.summary.repeats }),
    holdout: { average: holdout.average, count: holdout.count },
    dev: { ...(dev.average !== undefined && { average: dev.average }), count: dev.count },
    dimensions: Object.fromEntries(
      result.summary.dimensions.flatMap((d) =>
        d.average === undefined ? [] : [[d.id, d.average]],
      ),
    ),
    cases: result.records.flatMap((r) => {
      const status = BASELINE_CASE_STATUSES.find((s) => s === r.status)
      return r.split === 'holdout' && status
        ? [{ id: r.id, split: 'holdout' as const, ...outcomeOf(r), status }]
        : []
    }),
  }
}

const outcomeOf = (record: RecordResult): CaseOutcome => ({
  status: record.status,
  passed: record.passed === true,
  ...(record.weightedScore !== undefined && { weightedScore: record.weightedScore }),
  ...(record.passRate !== undefined && { passRate: record.passRate }),
})

const scaleMismatch = (result: DatasetResult, baseline: EvalBaseline): string | undefined => {
  const rubric = `${result.rubric.id}@${result.rubric.version}`
  const baseRubric = `${baseline.rubric.id}@${baseline.rubric.version}`
  if (rubric !== baseRubric) return `ルーブリックが baseline と違う（${baseRubric} → ${rubric}）`
  const prompt = result.judge?.promptVersion
  if (prompt !== baseline.judge.promptVersion) {
    return `採点プロンプトの版が baseline と違う（${baseline.judge.promptVersion} → ${prompt ?? 'なし'}）`
  }
  const repeats = result.summary.repeats ?? 1
  const baseRepeats = baseline.repeats ?? 1
  if (repeats !== baseRepeats) {
    return `repeats が baseline と違う（${baseRepeats} → ${repeats}。実行回数が違う平均と合否は比べられない）`
  }
  return undefined
}

const countMismatch = (result: DatasetResult, baseline: EvalBaseline): string | undefined => {
  const count = result.summary.splits.holdout.count
  return count === baseline.holdout.count
    ? undefined
    : `holdout の件数が baseline と違う（${baseline.holdout.count} → ${count}）`
}

const mismatchWith = (result: DatasetResult, baseline: EvalBaseline): string | undefined =>
  scaleMismatch(result, baseline) ?? countMismatch(result, baseline)

/** holdout の平均が baseline から 5 ポイント（0.05）以上下がったら fail。ルーブリック・採点プロンプトの版・repeats・holdout の件数が baseline と違えば比べない（skipped） */
export function checkRegression(
  result: DatasetResult,
  baseline: EvalBaseline | undefined,
): RegressionResult {
  if (result.mode !== 'llm') {
    return { status: 'skipped', reason: 'LLM 採点をしていないため比較しない' }
  }
  if (!baseline) return { status: 'skipped', reason: 'baseline がない' }
  const current = result.summary.splits.holdout.average
  if (current === undefined) return { status: 'skipped', reason: 'holdout の平均がない' }
  const mismatch = mismatchWith(result, baseline)
  if (mismatch) return { status: 'skipped', reason: mismatch }
  const delta = round(current - baseline.holdout.average)
  return {
    status: delta <= -REGRESSION_MAX_DROP ? 'fail' : 'pass',
    current,
    baseline: baseline.holdout.average,
    delta,
  }
}

const compareCase = (
  id: string,
  baseline: CaseOutcome,
  current: CaseOutcome | undefined,
): CaseComparison => {
  if (!current) return { id, change: 'removed', baseline }
  const delta =
    baseline.weightedScore === undefined || current.weightedScore === undefined
      ? undefined
      : round(current.weightedScore - baseline.weightedScore)
  const change: CaseComparison['change'] =
    baseline.passed && !current.passed
      ? 'regressed'
      : !baseline.passed && current.passed
        ? 'improved'
        : delta !== undefined && delta <= -CASE_REGRESSION_MAX_DROP
          ? 'declined'
          : 'unchanged'
  return { id, change, baseline, current, ...(delta !== undefined && { delta }) }
}

const caseFails = (comparison: CaseComparison, mode: ActiveCaseMode): boolean =>
  comparison.change === 'regressed' ||
  (mode === 'strict' && (comparison.change === 'removed' || comparison.change === 'declined'))

/** holdout の各ケースを baseline の cases と ID で突き合わせる。fail（既定）は pass → fail の転落で、strict はさらに削除と 0.10 以上の低下でも fail。holdout の件数が違えば、fail では比較結果を参考に付けた skipped、strict では ID が一致するケースを比べる */
export function checkCaseRegression(
  result: DatasetResult,
  baseline: EvalBaseline | undefined,
  mode: CaseRegressionMode = 'fail',
): CaseRegressionResult {
  if (mode === 'off') return { status: 'skipped', reason: 'ケース単位の比較を off にしている' }
  if (result.mode !== 'llm') {
    return { status: 'skipped', reason: 'LLM 採点をしていないため比較しない' }
  }
  if (!baseline) return { status: 'skipped', reason: 'baseline がない' }
  const holdout = result.records.filter((r) => r.split === 'holdout')
  if (holdout.length === 0) return { status: 'skipped', reason: 'holdout のレコードがない' }
  const mismatch = scaleMismatch(result, baseline)
  if (mismatch) return { status: 'skipped', reason: mismatch }
  if (!baseline.cases) {
    return {
      status: 'skipped',
      reason: 'baseline に cases がない（古い baseline。createEvalBaseline で作り直す）',
    }
  }
  const current = new Map(holdout.map((r) => [r.id, outcomeOf(r)]))
  const known = new Set(baseline.cases.map((c) => c.id))
  const cases = [
    ...baseline.cases.map(({ id, split: _split, ...outcome }) =>
      compareCase(id, outcome, current.get(id)),
    ),
    ...holdout
      .filter((r) => !known.has(r.id))
      .map((r): CaseComparison => ({ id: r.id, change: 'added', current: outcomeOf(r) })),
  ]
  const countDiffers = countMismatch(result, baseline)
  if (countDiffers && mode === 'fail') {
    return {
      status: 'skipped',
      reason: `${countDiffers}。strict なら ID が一致するケースを比べる`,
      cases,
    }
  }
  return { status: cases.some((c) => caseFails(c, mode)) ? 'fail' : 'pass', mode, cases }
}

const points = (delta: number): string =>
  `${delta > 0 ? '+' : delta < 0 ? '-' : '±'}${Math.abs(delta * 100).toFixed(1)} pt`

const score3 = (value: number | undefined): string => (value === undefined ? '—' : value.toFixed(3))

const caseFailure = (comparison: CaseComparison): string => {
  const before = score3(comparison.baseline?.weightedScore)
  const after = score3(comparison.current?.weightedScore)
  switch (comparison.change) {
    case 'regressed':
      return `${comparison.id} が前回の pass から fail に転落した（${before} → ${after}）`
    case 'removed':
      return `${comparison.id} が baseline にあって今回の holdout にない（削除か改名）`
    default:
      return `${comparison.id} のスコアが前回の ${before} から ${after} に下がった（${points(comparison.delta ?? 0)}。strict では ${CASE_DROP_POINTS} 以上の低下で fail）`
  }
}

const passesOf = (passRate: number, repeats: number): number => Math.round(passRate * repeats)

const passCount = (passRate: number | undefined, repeats: number): string | undefined =>
  passRate === undefined ? undefined : `${passesOf(passRate, repeats)}/${repeats}`

const checkFlaky = (result: DatasetResult, mode: FlakyMode, repeats: number): FlakyResult => {
  const cases = result.records.flatMap((r): FlakyResult['cases'] =>
    r.passRate !== undefined && r.passRate > 0 && r.passRate < 1
      ? [{ id: r.id, split: r.split, passes: passesOf(r.passRate, repeats), repeats }]
      : [],
  )
  const failing = mode === 'fail' && cases.some((c) => c.split === 'holdout')
  return { status: failing ? 'fail' : 'pass', mode, cases }
}

/** CI の合否。採点エラー・決定論 error のあるレコード・holdout の平均が passThreshold 未満・平均の回帰・ケース単位の回帰（caseRegression。既定 fail）のいずれかで fail。repeats が 2 以上なら、holdout の pass^k が passThreshold 未満と、holdout の不安定なケース（flaky。既定 fail、report で判定に使わない）でも fail */
export function evaluateGate(
  result: DatasetResult,
  options: {
    baseline?: EvalBaseline
    caseRegression?: CaseRegressionMode
    flaky?: FlakyMode
  } = {},
): EvalGateResult {
  const failures: string[] = []
  const { summary, rubric } = result
  const repeats = summary.repeats ?? 1
  if (summary.errored > 0) failures.push(`${summary.errored} 件で生成または採点に失敗した`)
  let flaky: FlakyResult | undefined
  if (result.mode === 'llm') {
    const holdout = summary.splits.holdout.average
    if (holdout === undefined) failures.push('holdout のレコードがない')
    else if (holdout < rubric.passThreshold) {
      failures.push(
        `holdout の平均 ${score3(holdout)} が合格基準 ${rubric.passThreshold.toFixed(2)} を下回った`,
      )
    }
    if (repeats > 1) {
      const passHatK = summary.splits.holdout.passHatK
      if (passHatK !== undefined && passHatK < rubric.passThreshold) {
        failures.push(
          `holdout の pass^${repeats} ${score3(passHatK)} が合格基準 ${rubric.passThreshold.toFixed(2)} を下回った（${repeats} 回すべて pass したケースの割合）`,
        )
      }
      flaky = checkFlaky(result, options.flaky ?? 'fail', repeats)
      if (flaky.status === 'fail') {
        const holdoutCases = flaky.cases.filter((c) => c.split === 'holdout')
        failures.push(
          `holdout に不安定なケースがある（${repeats} 回のうち一部だけ pass）: ${holdoutCases.map((c) => `${c.id}（${c.passes}/${c.repeats}）`).join(', ')}`,
        )
      }
    }
  }
  const broken = result.records.filter((r) => r.issues.some((issue) => issue.severity === 'error'))
  if (broken.length > 0) {
    failures.push(`決定論チェックの error がある: ${broken.map((r) => r.id).join(', ')}`)
  }
  const regression = checkRegression(result, options.baseline)
  if (regression.status === 'fail') {
    failures.push(
      `holdout の平均が前回の ${score3(regression.baseline)} から ${score3(regression.current)} に下がった（${points(regression.delta)}。${(REGRESSION_MAX_DROP * 100).toFixed(0)} pt 以上の低下で fail）`,
    )
  }
  const caseRegression = checkCaseRegression(result, options.baseline, options.caseRegression)
  if (caseRegression.status === 'fail') {
    const { mode } = caseRegression
    failures.push(...caseRegression.cases.filter((c) => caseFails(c, mode)).map(caseFailure))
  }
  return {
    passed: failures.length === 0,
    failures,
    regression,
    caseRegression,
    ...(flaky && { flaky }),
  }
}

const cell = (text: string): string =>
  text.replace(/</g, '&lt;').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

const table = (header: readonly string[], rows: readonly (readonly string[])[]): string =>
  [
    `| ${header.join(' | ')} |`,
    `|${header.map(() => '---').join('|')}|`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n')

const STATUS_LABELS: Record<RecordResult['status'], string> = {
  scored: '採点済み',
  checked: '決定論のみ',
  no_spec: 'Spec なし',
  skipped: 'スキップ',
  error: 'エラー',
}

const verdict = (record: RecordResult): string =>
  record.passed === undefined ? '—' : record.passed ? 'pass' : 'fail'

const failureReasons = (result: DatasetResult, record: RecordResult): string[] =>
  record.runs
    ? record.runs.flatMap((run, i) => run.reasons.map((reason) => `${i + 1} 回目: ${reason}`))
    : judgementReasons(result.rubric, record)

const passRateCell = (record: RecordResult, repeats: number): string =>
  passCount(record.passRate, repeats) ?? '—'

const rangeCell = (record: RecordResult): string =>
  record.scoreStats ? `${score3(record.scoreStats.min)}〜${score3(record.scoreStats.max)}` : '—'

const diffRow = (
  label: string,
  before: number | undefined,
  after: number | undefined,
  scale: 'ratio' | 'dimension',
): string[] => {
  const show = (value: number | undefined) =>
    value === undefined ? '—' : scale === 'ratio' ? score3(value) : value.toFixed(2)
  const delta =
    before === undefined || after === undefined
      ? '—'
      : scale === 'ratio'
        ? points(round(after - before))
        : `${after - before >= 0 ? '+' : ''}${(after - before).toFixed(2)}`
  return [label, show(before), show(after), delta]
}

const listOrNone = (values: readonly string[]): string =>
  values.length === 0 ? '—' : values.join(', ')

const CASE_CHANGE_LABELS: Record<CaseComparison['change'], string> = {
  regressed: '転落（pass → fail）',
  improved: '改善（fail → pass）',
  declined: `低下（${CASE_DROP_POINTS} 以上）`,
  unchanged: '判定は同じ',
  removed: '削除（baseline のみ）',
  added: '追加（今回のみ）',
}

const outcomeCell = (outcome: CaseOutcome | undefined, repeats: number): string => {
  if (!outcome) return '—'
  const label =
    outcome.status === 'scored' || outcome.status === 'checked'
      ? outcome.passed
        ? 'pass'
        : 'fail'
      : STATUS_LABELS[outcome.status]
  const rate = passCount(outcome.passRate, repeats)
  return `${score3(outcome.weightedScore)}（${label}${rate === undefined ? '' : `、${rate}`}）`
}

const CASE_MODE_RULES: Record<ActiveCaseMode, string> = {
  fail: 'pass から fail への転落で fail',
  strict: `pass から fail への転落・削除・${CASE_DROP_POINTS} 以上の低下で fail`,
}

const caseRegressionSection = (result: DatasetResult, gate: EvalGateResult): string[] => {
  const caseRegression = gate.caseRegression
  const lines = [
    caseRegression.status === 'skipped'
      ? `ケース単位の回帰ゲート: skipped（${caseRegression.reason}）`
      : `ケース単位の回帰ゲート: ${caseRegression.status}（モード ${caseRegression.mode}。${CASE_MODE_RULES[caseRegression.mode]}）`,
  ]
  const { cases } = caseRegression
  if (!cases) return lines
  const reference = caseRegression.status === 'skipped'
  if (reference) lines.push('参考: 次の表はゲートの判定には使っていない。')
  lines.push(
    table(
      ['ID', '前回', '今回', '差分', '変化'],
      cases.map((c) => [
        c.id,
        outcomeCell(c.baseline, result.summary.repeats ?? 1),
        outcomeCell(c.current, result.summary.repeats ?? 1),
        c.delta === undefined ? '—' : points(c.delta),
        CASE_CHANGE_LABELS[c.change],
      ]),
    ),
  )
  const removed = cases.filter((c) => c.change === 'removed').map((c) => c.id)
  const strict = !reference && caseRegression.mode === 'strict'
  if (removed.length > 0 && !strict) {
    lines.push(
      `警告: baseline にあって今回の holdout にない ID（削除か改名）: ${removed.join(', ')}。holdout を変えたら baseline を作り直す。`,
    )
  }
  for (const c of cases.filter((c) => c.change === 'regressed')) {
    const record = result.records.find((r) => r.id === c.id)
    const reasons = record ? failureReasons(result, record) : []
    lines.push(
      [
        `### ${cell(c.id)} が転落した理由${reference ? '（参考）' : ''}（${score3(c.baseline?.weightedScore)} → ${score3(c.current?.weightedScore)}）`,
        ...reasons.map((reason) => `- ${cell(reason)}`),
      ].join('\n'),
    )
  }
  return lines
}

const FLAKY_MODE_RULES: Record<FlakyMode, string> = {
  fail: 'holdout の不安定なケースで fail。dev は一覧に出すだけ',
  report: '不安定なケースそのものでは fail にしない。holdout の pass^k と転落の判定は残る',
}

const flakySection = (result: DatasetResult, flaky: FlakyResult): string => {
  const repeats = result.summary.repeats ?? 1
  const records = flaky.cases.flatMap((c) => result.records.filter((r) => r.id === c.id))
  return [
    `## 不安定なケース（${repeats} 回のうち一部だけ pass）`,
    `不安定なケースのゲート: ${flaky.status}（モード ${flaky.mode}。${FLAKY_MODE_RULES[flaky.mode]}）`,
    records.length === 0
      ? 'なし'
      : table(
          ['ID', '分割', 'passRate', '最小〜最大', '各回'],
          records.map((r) => [
            r.id,
            r.split,
            passRateCell(r, repeats),
            rangeCell(r),
            (r.runs ?? [])
              .map(
                (run, i) =>
                  `${i + 1}: ${score3(run.weightedScore)} ${run.passed === true ? 'pass' : 'fail'}`,
              )
              .join(' / '),
          ]),
        ),
  ].join('\n\n')
}

export function formatEvalReport(
  result: DatasetResult,
  gate: EvalGateResult,
  options: EvalReportOptions = {},
): string {
  const { summary, rubric } = result
  const repeats = summary.repeats ?? 1
  const repeated = repeats > 1
  const sections: string[] = ['<!-- kuroko-eval-report -->', '# kuroko eval レポート']

  sections.push(
    table(
      ['項目', '値'],
      [
        ['モード', result.mode === 'llm' ? 'LLM 採点' : '決定論チェックのみ'],
        ['ルーブリック', `${rubric.id}（version ${rubric.version}）`],
        ['採点モデル', listOrNone(result.judge?.modelIds ?? [])],
        ['採点プロンプト', result.judge?.promptVersion ?? '—'],
        ['生成モデル', listOrNone(result.generator.modelIds)],
        ['生成プロンプト', listOrNone(result.generator.promptVersions)],
        ['データセット', listOrNone(options.datasets ?? [])],
        ...(repeated ? [['repeats', String(repeats)]] : []),
      ],
    ),
  )
  const notes = [...(options.notes ?? []), ...(result.notes ?? [])]
  if (notes.length > 0) {
    sections.push(notes.map((note) => `> ${note}`).join('\n>\n'))
  }

  sections.push(
    [
      `## 判定: ${gate.passed ? 'PASS' : 'FAIL'}`,
      ...(gate.failures.length === 0
        ? ['すべてのゲートを通過した。']
        : gate.failures.map((failure) => `- ${failure}`)),
    ].join('\n\n'),
  )

  const splitRow = (label: string, split: typeof summary.overall) => [
    label,
    String(split.count),
    String(split.scored),
    String(split.passed),
    score3(split.average),
    ...(repeated ? [score3(split.passAtK), score3(split.passHatK)] : []),
  ]
  sections.push(
    [
      '## 全体スコア',
      table(
        [
          '分割',
          '件数',
          '評価済み',
          '合格',
          '平均',
          ...(repeated ? [`pass@${repeats}`, `pass^${repeats}`] : []),
        ],
        [
          splitRow('dev', summary.splits.dev),
          splitRow('holdout', summary.splits.holdout),
          splitRow('全体', summary.overall),
        ],
      ),
      result.mode === 'llm'
        ? `合格基準: 重み付きスコア ${rubric.passThreshold.toFixed(2)} 以上かつ全軸 ${rubric.minDimensionScore} 点以上、決定論チェックの error なし。Spec を作れなかったレコードは 0 点として平均に入れる。`
        : '決定論チェックのみ: error がなければ pass。idealSpec のないレコードはスキップする。',
      ...(repeated
        ? [
            `repeats ${repeats}: レコードのスコアは ${repeats} 回の平均、合格は ${repeats} 回すべて pass。pass@${repeats} は 1 回でも pass したケース、pass^${repeats} は ${repeats} 回すべて pass したケースの割合（エラーのレコードを除く）。holdout は pass^${repeats} にも合格基準 ${rubric.passThreshold.toFixed(2)} を当てる。軸別スコアは全 ${repeats} 回の平均で、最低点未満は回数で数える。`,
          ]
        : []),
    ].join('\n\n'),
  )

  const scoredDimensions = summary.dimensions.filter((d) => d.average !== undefined)
  const weakest = scoredDimensions.reduce<(typeof scoredDimensions)[number] | undefined>(
    (low, d) => (low === undefined || (d.average ?? 0) < (low.average ?? 0) ? d : low),
    undefined,
  )
  sections.push(
    [
      '## 軸別スコア',
      scoredDimensions.length === 0
        ? 'LLM 採点をしていないため、軸別スコアはない。'
        : table(
            ['軸', '重み', '平均（0〜4）', `${rubric.minDimensionScore} 点未満`, ''],
            summary.dimensions.map((d) => [
              d.name,
              d.weight.toFixed(2),
              d.average === undefined ? '—' : d.average.toFixed(2),
              String(d.belowMin),
              d.id === weakest?.id ? '最も弱い' : '',
            ]),
          ),
    ].join('\n\n'),
  )

  sections.push(
    [
      '## レコード',
      table(
        [
          'ID',
          '分割',
          '状態',
          'スコア',
          ...(repeated ? ['passRate', '最小〜最大'] : []),
          '判定',
          '備考',
        ],
        result.records.map((r) => [
          r.id,
          r.split,
          STATUS_LABELS[r.status],
          score3(r.weightedScore),
          ...(repeated ? [passRateCell(r, repeats), rangeCell(r)] : []),
          verdict(r),
          r.notes.join(' / '),
        ]),
      ),
    ].join('\n\n'),
  )

  if (gate.flaky) sections.push(flakySection(result, gate.flaky))

  const failed = result.records.filter((r) => r.passed === false || r.status === 'error')
  sections.push(
    [
      '## 失敗した Spec',
      failed.length === 0
        ? 'なし'
        : failed
            .map((r) =>
              [
                `### ${cell(r.id)}（${r.split}、${score3(r.weightedScore)}${r.passRate === undefined ? '' : `、pass ${passRateCell(r, repeats)}`}）`,
                ...failureReasons(result, r).map((reason) => `- ${cell(reason)}`),
              ].join('\n'),
            )
            .join('\n\n'),
    ].join('\n\n'),
  )

  const { baseline } = options
  const regression = gate.regression
  const diffRows = baseline
    ? [
        diffRow('holdout 平均', baseline.holdout.average, summary.splits.holdout.average, 'ratio'),
        diffRow('dev 平均', baseline.dev.average, summary.splits.dev.average, 'ratio'),
        ...summary.dimensions.map((d) =>
          diffRow(`${d.name}（0〜4）`, baseline.dimensions[d.id], d.average, 'dimension'),
        ),
      ]
    : []
  sections.push(
    [
      '## 前回との差分',
      regression.status === 'skipped'
        ? `回帰ゲート: skipped（${regression.reason}）`
        : `回帰ゲート: ${regression.status}（holdout 平均 ${score3(regression.baseline)} → ${score3(regression.current)}、${points(regression.delta)}）`,
      ...(baseline
        ? [
            `前回: ルーブリック ${baseline.rubric.id}（version ${baseline.rubric.version}）、採点 ${listOrNone(baseline.judge.modelIds)} / ${baseline.judge.promptVersion}、生成 ${listOrNone(baseline.generator.modelIds)} / ${listOrNone(baseline.generator.promptVersions)}${baseline.repeats === undefined ? '' : `、repeats ${baseline.repeats}`}`,
            table(['指標', '前回', '今回', '差分'], diffRows),
          ]
        : []),
      ...caseRegressionSection(result, gate),
    ].join('\n\n'),
  )

  const warnings = result.records.flatMap((r) =>
    r.issues
      .filter((issue) => issue.severity === 'warning')
      .map((issue) => `- ${cell(r.id)}: ${issue.code}: ${cell(issue.message)}`),
  )
  if (warnings.length > 0) {
    sections.push(
      [
        `## 警告（${warnings.length} 件）`,
        '<details><summary>一覧</summary>',
        warnings.join('\n'),
        '</details>',
      ].join('\n\n'),
    )
  }

  return `${sections.join('\n\n')}\n`
}
