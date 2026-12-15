import { resolve } from 'node:path'
import {
  type CodeFindingInit,
  createReqPmAgent,
  defineRubric,
  type FeedbackInputInit,
  type HumanDecisionInit,
  type HumanGate,
  isKurokoError,
  type ReqPmAgent,
  type Rubric,
  type RunResult,
  type Spec,
  type SpecIssue,
  Spec as SpecSchema,
  validateSpec,
} from '@wasao/kuroko'
import { createFileRunStore } from '@wasao/kuroko/adapters/file'
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'
import type { CommandValues, OutputFormat } from './args'
import {
  createGateHandler,
  createLineReader,
  DECIDED_BY_HUMAN,
  type LineReader,
  requesterConfirmation,
} from './gate'
import { readFeedback, readJson, readText } from './input'
import { CliError, ExitCode, type Io } from './io'
import { resolveModel } from './model'
import {
  createUi,
  existingFiles,
  type OutputTarget,
  planSpecOutput,
  type Ui,
  writeFile,
  writeSpec,
} from './output'
import { prepareStoreDir } from './store'

const str = (values: CommandValues, name: string): string | undefined => {
  const value = values[name]
  return typeof value === 'string' ? value : undefined
}

const required = (values: CommandValues, name: string): string => {
  const value = str(values, name)
  if (value === undefined) throw new Error(`--${name} is required`)
  return value
}

const shellQuote = (value: string): string =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`

async function loadRubric(path: string | undefined, io: Io): Promise<Rubric | undefined> {
  if (path === undefined) return undefined
  const json = await readJson(path, io, 'ルーブリック')
  try {
    return defineRubric(json as Parameters<typeof defineRubric>[0])
  } catch (error) {
    if (isKurokoError(error))
      throw new CliError(`ルーブリックが不正です（invalid rubric）: ${error.message}`)
    throw error
  }
}

async function confirmOverwrite(paths: string[], interactive: boolean, reader: LineReader) {
  if (paths.length === 0 || !interactive) return
  const answer = await reader.read(`${paths.join(', ')} は既にあります。上書きしますか？ [y/N]: `)
  if (!/^y(es)?$/i.test(answer?.trim() ?? '')) {
    throw new CliError('書き出しを中止しました。--out で別の出力先を指定してください')
  }
}

function formatIssues(issues: readonly SpecIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? ` ${issue.path.join('.')}` : ''
      return `  ${issue.severity} ${issue.code}${path}: ${issue.message}`
    })
    .join('\n')
}

type Pipeline = {
  agent: ReqPmAgent
  ui: Ui
  io: Io
  reader: LineReader
  target: OutputTarget
  storeDir: string
  values: CommandValues
  reportIntake: (runId: string) => Promise<void>
}

async function openPipeline(
  values: CommandValues,
  io: Io,
  options: { stdinConsumed: boolean; reportIntake: boolean },
): Promise<Pipeline> {
  const ui = createUi(io)
  const format = (str(values, 'format') ?? 'both') as OutputFormat
  const target = planSpecOutput(format, str(values, 'out'), io.cwd)
  const interactive = values.interactive
    ? true
    : values['non-interactive']
      ? false
      : io.stdinIsTTY && !options.stdinConsumed
  const store = str(values, 'store')
  const storeDir = prepareStoreDir(store === undefined ? undefined : resolve(io.cwd, store))
  const maxGates = str(values, 'max-gates')
  const reader = createLineReader(io, options.stdinConsumed)
  try {
    if (interactive && options.stdinConsumed) reader.open()
    const model = await resolveModel(str(values, 'model'), io)
    const rubric = await loadRubric(str(values, 'rubric'), io)
    await confirmOverwrite(existingFiles(target), interactive, reader)
    const runStore = createFileRunStore({ dir: storeDir })
    const loadRun = async (runId: string) => (await runStore.load(runId)) ?? undefined
    let intakePending = options.reportIntake
    const reportIntake = async (runId: string) => {
      if (!intakePending) return
      intakePending = false
      const triage = (await loadRun(runId))?.triage
      if (!triage) return
      ui.ok(
        `Intake 完了: 事実 ${triage.facts.length} / 課題 ${triage.problems.length} / 不明点 ${triage.unknowns.length}`,
      )
    }
    const handleGate = createGateHandler({
      interactive,
      yesRecommended: values['yes-recommended'] === true,
      reader,
      ui,
      loadRun,
    })
    const agent = createReqPmAgent({
      model,
      store: runStore,
      onHumanGate: async (gate, ctx) => {
        await reportIntake(ctx.runId)
        return handleGate(gate, ctx)
      },
      ...(rubric && { rubric }),
      ...(maxGates !== undefined && { maxHumanGates: Number(maxGates) }),
    })
    return { agent, ui, io, reader, target, storeDir, values, reportIntake }
  } catch (error) {
    reader.close()
    throw error
  }
}

const DECISION_PLACEHOLDER = '{"type":"choose","optionId":"<選択肢の ID>"}'
const DECISION_WITH_COMMENT_PLACEHOLDER =
  '{"type":"choose","optionId":"<選択肢の ID>","comment":"<内容>"}'
const ANSWER_PLACEHOLDER = '{"type":"answer","text":"<回答>"}'

async function reportAwaiting(pipeline: Pipeline, runId: string, gate: HumanGate) {
  const { agent, ui, values, storeDir } = pipeline
  const run = await agent.getRun(runId)
  const input = str(values, 'in')
  const needsComment = gate.options.some((option) => option.input === 'required')
  const decisionPlaceholder =
    gate.options.length === 0
      ? ANSWER_PLACEHOLDER
      : needsComment
        ? DECISION_WITH_COMMENT_PLACEHOLDER
        : DECISION_PLACEHOLDER
  const carried = (['format', 'out', 'rubric', 'max-gates', 'model'] as const).flatMap((name) => {
    const value = str(values, name)
    return value === undefined ? [] : [`--${name} ${shellQuote(value)}`]
  })
  const command = [
    'kuroko resume',
    `--run ${shellQuote(runId)}`,
    `--gate ${shellQuote(gate.id)}`,
    `--decision ${shellQuote(decisionPlaceholder)}`,
    `--store ${shellQuote(storeDir)}`,
    ...(run.status === 'needs_input'
      ? [`--in ${input && input !== '-' ? shellQuote(input) : '<元のフィードバックのファイル>'}`]
      : []),
    ...carried,
  ].join(' ')
  ui.warn(
    `人間の判断待ちで止まりました: ${gate.title} [${gate.kind}${gate.blocking ? '' : ', non-blocking'}]`,
  )
  ui.line(gate.contextSummary.replace(/^/gm, '  '))
  const confirmation = requesterConfirmation(gate, run)
  if (confirmation) {
    for (const line of confirmation) ui.line(line)
  }
  ui.line(`  質問: ${gate.question}`)
  for (const option of gate.options) {
    ui.line(
      `  - ${option.id}: ${option.label} — ${option.consequences}${option.recommended ? '（推奨）' : ''}${option.input === 'required' ? '（comment が必要）' : ''}`,
    )
  }
  ui.line(`  run を保存しました: ${storeDir}`)
  const choose = needsComment
    ? '{"type":"choose","optionId":"...","comment":"..."}'
    : '{"type":"choose","optionId":"..."}'
  ui.line(
    `  再開するには（--decision は ${choose} / {"type":"answer","text":"..."} / {"type":"reject","reason":"..."}）:`,
  )
  ui.line(`    ${command}`)
  if (confirmation) {
    ui.line(
      '  起票者が行を直したときは、直した草案を {"type":"edit","patch":"<草案の JSON>"} で送ると、直した行だけをもう一度確かめます',
    )
  }
  ui.line(`人間の判断待ち（run ${runId} / gate ${gate.id}）`)
}

async function reportCompleted(
  pipeline: Pipeline,
  runId: string,
  spec: Spec,
  feedback: FeedbackInputInit | undefined,
) {
  const { agent, ui, io, target } = pipeline
  const written = writeSpec(spec, target, io)
  if (written.length > 0) ui.info(`${written.join(', ')} を書き出しました`)
  let score = 'スコア 未採点'
  try {
    const { codeFindings } = await agent.getRun(runId)
    const result = await agent.score(spec, feedback, codeFindings && { codeFindings })
    score = `スコア ${result.weightedScore.toFixed(2)}（${result.passed ? '合格' : '不合格'}, ${result.rubricId}）`
  } catch (error) {
    ui.warn(`採点できませんでした: ${(error as Error).message}`)
  }
  ui.ok(
    `Spec を確定しました: AC ${spec.acceptanceCriteria.length}件 / 非対象 ${spec.outOfScope.length}件 / 優先ルール ${spec.priorityRules.length}件 / ${score}`,
  )
}

async function finish(
  pipeline: Pipeline,
  result: RunResult,
  feedback: FeedbackInputInit | undefined,
): Promise<ExitCode> {
  await pipeline.reportIntake(result.runId)
  switch (result.status) {
    case 'completed':
      await reportCompleted(pipeline, result.runId, result.spec, feedback)
      return ExitCode.ok
    case 'awaiting_human':
      await reportAwaiting(pipeline, result.runId, result.gate)
      return ExitCode.awaitingHuman
    case 'failed':
      pipeline.ui.error(
        `実行に失敗しました（run ${result.runId}）: ${result.reason}${result.detail ? ` — ${result.detail}` : ''}`,
      )
      return ExitCode.failure
    case 'cancelled':
      if (result.resolution) {
        const refs = [
          ...(result.resolution.ticketIds ?? []),
          ...(result.resolution.codeFindingIds ?? []),
        ]
        pipeline.ui.warn(
          `仕様を作らずに片付けました（run ${result.runId}）: [${result.resolution.kind}] ${result.resolution.statement}${refs.length > 0 ? `（${refs.join(', ')}）` : ''}`,
        )
        return ExitCode.failure
      }
      pipeline.ui.error(
        `run は中止されました（run ${result.runId}）${result.reason ? `: ${result.reason}` : ''}`,
      )
      return ExitCode.failure
  }
}

export async function specCommand(values: CommandValues, io: Io): Promise<ExitCode> {
  const input = required(values, 'in')
  const feedback = await readFeedback(input, io)
  const findingsSource = str(values, 'code-findings')
  const codeFindings = await readCodeFindings(findingsSource, io)
  const pipeline = await openPipeline(values, io, {
    stdinConsumed: input === '-' || findingsSource === '-',
    reportIntake: true,
  })
  try {
    const result = await pipeline.agent.start({
      feedback,
      ...(codeFindings !== undefined && { codeFindings }),
    })
    return await finish(pipeline, result, feedback)
  } finally {
    pipeline.reader.close()
  }
}

async function readDecision(source: string, io: Io): Promise<unknown> {
  const text = source === '-' ? await readText('-', io) : source
  let decision: unknown
  try {
    decision = JSON.parse(text)
  } catch (error) {
    throw new CliError(
      `--decision を JSON として読めません（invalid JSON）: ${(error as Error).message}`,
    )
  }
  if (typeof decision !== 'object' || decision === null || Array.isArray(decision)) {
    throw new CliError('--decision は {"type": ...} の形の JSON オブジェクトにしてください')
  }
  return 'decidedBy' in decision ? decision : { ...decision, decidedBy: DECIDED_BY_HUMAN }
}

export async function resumeCommand(values: CommandValues, io: Io): Promise<ExitCode> {
  const decisionSource = required(values, 'decision')
  const decision = await readDecision(decisionSource, io)
  const input = str(values, 'in')
  const feedback = input === undefined ? undefined : await readFeedback(input, io)
  const pipeline = await openPipeline(values, io, {
    stdinConsumed: input === '-' || decisionSource === '-',
    reportIntake: false,
  })
  const runId = required(values, 'run')
  try {
    const result = await pipeline.agent.resume({
      runId,
      gateId: required(values, 'gate'),
      decision: decision as HumanDecisionInit,
      ...(feedback && { feedback }),
    })
    return await finish(pipeline, result, feedback)
  } catch (error) {
    if (
      isKurokoError(error) &&
      error.code === 'invalid_input' &&
      feedback === undefined &&
      (await pipeline.agent.getRun(runId)).status === 'needs_input'
    ) {
      throw new CliError(
        `${error.code}: ${error.message}\nIntake 段階のゲート（needs_input）に回答するときは、--in で元のフィードバックを渡してください`,
      )
    }
    throw error
  } finally {
    pipeline.reader.close()
  }
}

async function readCodeFindings(
  source: string | undefined,
  io: Io,
): Promise<CodeFindingInit[] | undefined> {
  if (source === undefined) return undefined
  return (await readJson(source, io, 'コードの事実')) as CodeFindingInit[]
}

async function readSpec(source: string, io: Io): Promise<unknown> {
  return readJson(source, io, 'Spec ')
}

export async function validateCommand(values: CommandValues, io: Io): Promise<ExitCode> {
  const ui = createUi(io)
  const result = validateSpec(await readSpec(required(values, 'spec'), io))
  if (result.ok) {
    ui.ok(`Spec は有効です（${result.spec.specId} v${result.spec.version}）`)
    return ExitCode.ok
  }
  ui.error(`Spec の検証に失敗しました（${result.issues.length}件）`)
  ui.line(formatIssues(result.issues))
  return ExitCode.validation
}

export async function scoreCommand(values: CommandValues, io: Io): Promise<ExitCode> {
  const ui = createUi(io)
  const json = await readSpec(required(values, 'spec'), io)
  const parsed = SpecSchema.safeParse(json)
  if (!parsed.success) {
    const result = validateSpec(json)
    ui.error('Spec のスキーマが不正なため採点できません')
    if (!result.ok) ui.line(formatIssues(result.issues))
    return ExitCode.validation
  }
  const input = str(values, 'in')
  const feedback = input === undefined ? undefined : await readFeedback(input, io)
  const codeFindings = await readCodeFindings(str(values, 'code-findings'), io)
  const model = await resolveModel(str(values, 'model'), io)
  const rubric = await loadRubric(str(values, 'rubric'), io)
  const outFlag = str(values, 'out')
  const out = outFlag === undefined ? undefined : resolve(io.cwd, outFlag)
  const agent = createReqPmAgent({
    model,
    store: inMemoryStore(),
    ...(rubric && { rubric }),
  })
  const score = await agent.score(
    parsed.data,
    feedback,
    codeFindings !== undefined ? { codeFindings } : undefined,
  )
  const content = `${JSON.stringify(score, null, 2)}\n`
  if (out) {
    writeFile(out, content)
    ui.info(`${outFlag} を書き出しました`)
  } else {
    io.stdout(content)
  }
  ui.ok(
    `スコア ${score.weightedScore.toFixed(2)}（${score.passed ? '合格' : '不合格'}, ${score.rubricId} v${score.rubricVersion}）`,
  )
  return ExitCode.ok
}
