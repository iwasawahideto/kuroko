import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createAnthropic } from '@ai-sdk/anthropic'
import {
  createDefaultRedactor,
  createReqPmAgent,
  defineRubric,
  isKurokoError,
  type ModelPort,
} from '../src'
import { createAiSdkModel } from '../src/adapters/ai-sdk'
import { inMemoryStore } from '../src/adapters/memory'
import {
  createEvalBaseline,
  defaultRubric,
  EvalBaseline,
  evaluateGate,
  formatEvalReport,
  type GeneratedSpec,
  type GoldenRecord,
  parseGoldenDataset,
  runDataset,
} from '../src/eval'
import { autoApprove } from '../src/testing'

const USAGE = `Usage: npm run eval -- [options]

  --dataset <glob>        Golden Dataset の JSONL（複数可。既定 test/golden/*.jsonl）
  --rubric <id|path>      default-v1（既定）か、defineRubric() に渡せる JSON ファイル
  --deterministic-only    LLM を呼ばず、idealSpec の決定論チェックだけを行う
  --baseline <path>       回帰ゲートの基準（既定 test/golden/baseline.json）
  --update-baseline       LLM 採点の結果で baseline を書き換える
  --out <path>            Markdown レポートの出力先（標準出力にも出す）
  --json <path>           結果の JSON の出力先
  --model <id>            生成モデル（既定 KUROKO_EVAL_MODEL か claude-haiku-5-5）
  --judge-model <id>      採点モデル（既定 KUROKO_EVAL_JUDGE_MODEL か --model と同じ）

ANTHROPIC_API_KEY がなければ --deterministic-only として動く。
終了コード: 0 = pass、1 = ゲートで fail、2 = 引数・データセット・baseline の不備`

class UsageError extends Error {}

const { values: args } = parseArgs({
  options: {
    dataset: { type: 'string', multiple: true },
    rubric: { type: 'string', default: 'default-v1' },
    'deterministic-only': { type: 'boolean', default: false },
    baseline: { type: 'string', default: 'test/golden/baseline.json' },
    'update-baseline': { type: 'boolean', default: false },
    out: { type: 'string' },
    json: { type: 'string' },
    model: { type: 'string' },
    'judge-model': { type: 'string' },
    help: { type: 'boolean', default: false },
  },
})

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
    files.map((file) => ({ name: display(file), text: readFileSync(file, 'utf8') })),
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
  const parsed = EvalBaseline.safeParse(JSON.parse(text))
  if (!parsed.success) throw new UsageError(`invalid baseline ${display(path)}`)
  return parsed.data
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
      redactor: createDefaultRedactor(),
      onHumanGate: autoApprove({ decidedBy: 'eval' }),
    })
    const result = await agent.start({ feedback: record.feedback })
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
    return { kind: 'none', reason: `run は ${status} で止まり、草案もない` }
  }

async function main(): Promise<number> {
  if (args.help) {
    process.stdout.write(`${USAGE}\n`)
    return 0
  }
  const files = resolveDatasets(args.dataset ?? ['test/golden/*.jsonl'])
  const records = loadRecords(files)
  const rubric = loadRubric(args.rubric)
  const baselinePath = resolve(args.baseline)
  const baseline = loadBaseline(baselinePath)
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  const notes: string[] = []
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
    redactor: createDefaultRedactor(),
    ...(model && { model }),
    ...(generate && { generate }),
  })
  const gate = evaluateGate(result, baseline ? { baseline } : {})
  const report = formatEvalReport(result, gate, {
    ...(baseline && { baseline }),
    datasets: files.map(display),
    notes,
  })
  process.stdout.write(report)
  if (args.out) writeFileSync(resolve(args.out), report)
  if (args.json) writeFileSync(resolve(args.json), `${JSON.stringify(result, null, 2)}\n`)
  if (args['update-baseline']) {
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
