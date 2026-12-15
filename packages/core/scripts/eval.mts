import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createReqPmAgent, defineRubric, isKurokoError, type ModelPort } from '../src'
import { createAiSdkModel } from '../src/adapters/ai-sdk'
import { inMemoryStore } from '../src/adapters/memory'
import {
  type CaseRegressionMode,
  createEvalBaseline,
  defaultRubric,
  EvalBaseline,
  evaluateGate,
  type FlakyMode,
  formatEvalReport,
  type GeneratedSpec,
  type GoldenRecord,
  parseGoldenDataset,
  runDataset,
} from '../src/eval'
import { autoApprove } from '../src/testing'

const USAGE = `Usage: npm run eval -- [options] [dataset...]

  --dataset <glob>        Golden Dataset の JSONL（複数可。位置引数でも渡せる。既定 test/golden/*.jsonl）
  --rubric <id|path>      default-v1（既定）か、defineRubric() に渡せる JSON ファイル
  --deterministic-only    LLM を呼ばず、idealSpec の決定論チェックだけを行う
  --baseline <path>       回帰ゲートの基準（既定 test/golden/baseline.json）
  --base-baseline <path>  base ブランチの baseline。--baseline と違えばレポートの冒頭に書く（ファイルがなければ「なし」）
  --update-baseline       LLM 採点の結果で baseline を書き換える（ゲートが pass で error のレコードがないときだけ。--repeats が 1 以外なら --baseline で別のファイルを指定する）
  --case-regression <mode>
                          ケース単位の回帰ゲート: fail（既定。pass → fail の転落で fail）/ strict（削除と 0.10 以上の低下でも fail）/ off
  --repeats <n>           各レコードを生成から n 回ずつ実行し、pass@n / pass^n を出す（既定 1。LLM 採点のときだけ。コストと所要時間は約 n 倍）
  --flaky <mode>          n 回のうち一部だけ pass したケース: fail（既定。holdout にあれば fail）/ report（不安定なケースそのものでは fail にしない。holdout の pass^n と転落の判定は残る）
  --out <path>            Markdown レポートの出力先（標準出力にも出す）
  --json <path>           結果の JSON の出力先
  --model <id>            生成モデル（既定 KUROKO_EVAL_MODEL か claude-haiku-5-5）
  --judge-model <id>      採点モデル（既定 KUROKO_EVAL_JUDGE_MODEL か --model と同じ）

ANTHROPIC_API_KEY がなければ --deterministic-only として動く。
終了コード: 0 = pass、1 = ゲートで fail、2 = 引数・データセット・baseline の不備`

class UsageError extends Error {}

const DEFAULT_BASELINE = 'test/golden/baseline.json'

const parseCommandLine = () => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        dataset: { type: 'string', multiple: true },
        rubric: { type: 'string', default: 'default-v1' },
        'deterministic-only': { type: 'boolean', default: false },
        baseline: { type: 'string', default: DEFAULT_BASELINE },
        'base-baseline': { type: 'string' },
        'update-baseline': { type: 'boolean', default: false },
        'case-regression': { type: 'string', default: 'fail' },
        repeats: { type: 'string', default: '1' },
        flaky: { type: 'string', default: 'fail' },
        out: { type: 'string' },
        json: { type: 'string' },
        model: { type: 'string' },
        'judge-model': { type: 'string' },
        help: { type: 'boolean', default: false },
      },
    })
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error))
  }
}

const CASE_REGRESSION_MODES: readonly CaseRegressionMode[] = ['fail', 'strict', 'off']

const parseCaseRegression = (value: string): CaseRegressionMode => {
  const mode = CASE_REGRESSION_MODES.find((m) => m === value)
  if (!mode) {
    throw new UsageError(
      `--case-regression must be one of ${CASE_REGRESSION_MODES.join(', ')} (got ${value})`,
    )
  }
  return mode
}

const FLAKY_MODES: readonly FlakyMode[] = ['fail', 'report']

const parseFlaky = (value: string): FlakyMode => {
  const mode = FLAKY_MODES.find((m) => m === value)
  if (!mode) throw new UsageError(`--flaky must be one of ${FLAKY_MODES.join(', ')} (got ${value})`)
  return mode
}

const parseRepeats = (value: string): number => {
  const repeats = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(repeats) || repeats < 1) {
    throw new UsageError(`--repeats must be a positive integer (got ${value})`)
  }
  return repeats
}

const parseJson = (text: string, label: string): unknown => {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new UsageError(
      `${label} is not valid JSON: ${error instanceof Error ? error.message : error}`,
    )
  }
}

const display = (path: string) => relative(process.cwd(), path) || path

const resolveDatasets = (patterns: readonly string[]): string[] => {
  const files = patterns.flatMap((pattern) =>
    /[*?[{]/.test(pattern)
      ? globSync(pattern, { cwd: process.cwd() }).map((file) => resolve(file))
      : [resolve(pattern)],
  )
  const unique = [...new Set(files)].sort()
  if (unique.length === 0) throw new UsageError(`no dataset matches ${patterns.join(', ')}`)
  return unique
}

const loadRecords = (files: readonly string[]): GoldenRecord[] => {
  const { records, errors } = parseGoldenDataset(
    files.map((file) => {
      const split = basename(file, '.jsonl')
      return {
        name: display(file),
        text: readFileSync(file, 'utf8'),
        ...((split === 'dev' || split === 'holdout') && { split }),
      }
    }),
  )
  if (errors.length > 0) {
    throw new UsageError(
      `invalid Golden Dataset:\n${errors.map((e) => `  ${e.source}:${e.line}: ${e.message}`).join('\n')}`,
    )
  }
  return records
}

const loadRubric = (value: string) => {
  if (value === defaultRubric.id) return defaultRubric
  const path = isAbsolute(value) ? value : resolve(value)
  try {
    return defineRubric(JSON.parse(readFileSync(path, 'utf8')))
  } catch (error) {
    throw new UsageError(
      `cannot load rubric ${value}: ${error instanceof Error ? error.message : error}`,
    )
  }
}

const loadBaseline = (path: string): EvalBaseline | undefined => {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  const parsed = EvalBaseline.safeParse(parseJson(text, `baseline ${display(path)}`))
  if (!parsed.success) throw new UsageError(`invalid baseline ${display(path)}`)
  return parsed.data
}

const describeBaseline = (baseline: EvalBaseline | undefined): string =>
  baseline
    ? `holdout ${baseline.holdout.average.toFixed(3)}（${baseline.holdout.count} 件、${baseline.rubric.id}@${baseline.rubric.version}、${baseline.judge.promptVersion}、${baseline.repeats === undefined ? '' : `repeats ${baseline.repeats}、`}${baseline.cases ? `ケース単位の結果 ${baseline.cases.length} 件` : 'ケース単位の結果なし'}）`
    : 'なし'

const baselineChange = (path: string, current: EvalBaseline | undefined): string | undefined => {
  let base: EvalBaseline | undefined
  try {
    base = loadBaseline(path)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    return `base ブランチの baseline（${display(path)}）を読めないため、baseline の変更を確かめていない。`
  }
  if (JSON.stringify(base) === JSON.stringify(current)) return undefined
  return `この PR は baseline を「${describeBaseline(base)}」から「${describeBaseline(current)}」に変更している。`
}

const anthropicModel = (apiKey: string, modelId: string): ModelPort =>
  createAiSdkModel({
    model: createAnthropic({ apiKey })(modelId),
    providerOptions: {
      anthropic: { thinking: { type: 'disabled' }, structuredOutputMode: 'outputFormat' },
    },
  })

const generator =
  (model: ModelPort, judgeModel: ModelPort) =>
  async (record: GoldenRecord): Promise<GeneratedSpec> => {
    const agent = createReqPmAgent({
      model,
      judgeModel,
      store: inMemoryStore(),
      onHumanGate: autoApprove({ decidedBy: 'eval' }),
      ...(record.tickets && { ticketSearch: { search: async () => record.tickets ?? [] } }),
    })
    const result = await agent.start({
      feedback: record.feedback,
      ...(record.codeFindings && { codeFindings: record.codeFindings }),
    })
    const snapshot = await agent.getRun(result.runId)
    const triage = snapshot.triage && { triage: snapshot.triage }
    if (result.status === 'completed') {
      const { modelId, promptVersion } = result.spec.provenance
      return {
        kind: 'spec',
        spec: result.spec,
        phase: 'finalize',
        ...triage,
        generator: { modelId, promptVersion },
      }
    }
    const status = result.status === 'failed' ? `failed (${result.reason})` : result.status
    if (snapshot.specDraft) {
      return {
        kind: 'spec',
        spec: snapshot.specDraft,
        phase: 'draft',
        ...triage,
        note: `run は ${status} で止まったため草案を採点した`,
      }
    }
    if (result.status === 'failed' && result.reason === 'model_unavailable') {
      throw new Error(
        `model unavailable while generating the spec (run ${result.runId}): ${result.detail ?? ''}`,
      )
    }
    return { kind: 'none', reason: `run は ${status} で止まり、草案もない` }
  }

async function main(): Promise<number> {
  const { values: args, positionals } = parseCommandLine()
  if (args.help) {
    process.stdout.write(`${USAGE}\n`)
    return 0
  }
  const caseRegression = parseCaseRegression(args['case-regression'])
  const repeats = parseRepeats(args.repeats)
  const flaky = parseFlaky(args.flaky)
  const patterns = [...(args.dataset ?? []), ...positionals]
  const files = resolveDatasets(patterns.length > 0 ? patterns : ['test/golden/*.jsonl'])
  const records = loadRecords(files)
  const rubric = loadRubric(args.rubric)
  const baselinePath = resolve(args.baseline)
  if (args['update-baseline'] && repeats !== 1 && baselinePath === resolve(DEFAULT_BASELINE)) {
    throw new UsageError(
      `--update-baseline with --repeats ${repeats} would overwrite the default baseline used by CI (repeats 1); write a baseline with repeats other than 1 to another file with --baseline`,
    )
  }
  const baseline = loadBaseline(baselinePath)
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  const notes: string[] = []
  const change = args['base-baseline'] && baselineChange(resolve(args['base-baseline']), baseline)
  if (change) notes.push(change)
  const deterministicOnly = args['deterministic-only'] || !apiKey
  if (deterministicOnly) {
    notes.push(
      args['deterministic-only']
        ? '--deterministic-only のため、LLM による生成と採点をせず、idealSpec の決定論チェックだけを行った。'
        : 'ANTHROPIC_API_KEY が設定されていないため、LLM による生成と採点をせず、idealSpec の決定論チェックだけを行った。',
    )
  }
  if (!baseline)
    notes.push(`baseline（${display(baselinePath)}）がないため、回帰ゲートは比較しない。`)
  if (baseline && !baseline.cases) {
    notes.push(
      `baseline（${display(baselinePath)}）にケース単位の結果（cases）がないため、ケース単位の回帰ゲートは比較しない。\`npm run eval -- --update-baseline\` で作り直す。`,
    )
  }

  let model: ModelPort | undefined
  let generate: ((record: GoldenRecord) => Promise<GeneratedSpec>) | undefined
  if (!deterministicOnly && apiKey) {
    const modelId = args.model ?? process.env.KUROKO_EVAL_MODEL ?? 'claude-haiku-5-5'
    const judgeModelId = args['judge-model'] ?? process.env.KUROKO_EVAL_JUDGE_MODEL ?? modelId
    if (judgeModelId === modelId) {
      notes.push(
        `生成と採点に同じモデル（${modelId}）を使っている。採点プロンプトの注意書きで自己採点の甘さを抑えている。`,
      )
    }
    model = anthropicModel(apiKey, judgeModelId)
    generate = generator(anthropicModel(apiKey, modelId), model)
  }

  const result = await runDataset({
    records,
    rubric,
    ...(model && { model }),
    ...(generate && { generate }),
    repeats,
  })
  const gate = evaluateGate(result, { ...(baseline && { baseline }), caseRegression, flaky })
  const report = formatEvalReport(result, gate, {
    ...(baseline && { baseline }),
    datasets: files.map(display),
    notes,
  })
  process.stdout.write(report)
  if (args.out) writeFileSync(resolve(args.out), report)
  if (args.json) writeFileSync(resolve(args.json), `${JSON.stringify(result, null, 2)}\n`)
  if (args['update-baseline']) {
    if (!gate.passed || result.summary.errored > 0) {
      throw new UsageError(
        'baseline can only be updated from a run that passes the gate without errored records',
      )
    }
    const next = createEvalBaseline(result)
    if (!next)
      throw new UsageError(
        'baseline can only be updated from an LLM-scored run with holdout records',
      )
    writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`)
    process.stderr.write(`baseline updated: ${display(baselinePath)}\n`)
  }
  return gate.passed ? 0 : 1
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n\n${USAGE}\n`)
      process.exitCode = 2
      return
    }
    process.stderr.write(
      `${isKurokoError(error) ? `KurokoError(${error.code}): ` : ''}${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    )
    process.exitCode = 1
  },
)
