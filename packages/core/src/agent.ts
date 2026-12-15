import {
  type CodeFindingInit,
  type EvalScore,
  type FeedbackInputInit,
  type HumanDecisionInit,
  Rubric,
  type RunResult,
  type RunSnapshot,
  type Spec,
} from './contracts'
import { KurokoError } from './errors'
import { defaultRubric } from './eval/rubric'
import { scoreSpec } from './eval/score'
import { type SpecValidationResult, validateSpec } from './lint/validate'
import type { GateTimeoutConfig } from './pipeline/gates'
import { createRunner } from './pipeline/runner'
import type {
  Clock,
  CodeResearchPort,
  HumanGateHandler,
  IdGenerator,
  Logger,
  ModelPort,
  Redactor,
  RunStore,
  SpecExporter,
  TicketSearchPort,
} from './ports'
import { resolveRedactor } from './privacy/redactor'

export const DEFAULT_MAX_HUMAN_GATES = 3

export interface ReqPmConfig {
  model: ModelPort
  store: RunStore
  /** 採点に使うルーブリック。defineRubric() で作る */
  rubric?: Rubric
  /** 人間ゲートのハンドラ。未指定なら run は failed（no_human_gate_handler）になり、自動承認はしない。決定を後から resume() で渡すなら deferHumanGates() */
  onHumanGate?: HumanGateHandler
  exporter?: SpecExporter
  /** モデルへ送る前に適用する。未指定なら createDefaultRedactor()、false で無効。保存・ログに何が残るかは docs/architecture.md §10.1 */
  redactor?: Redactor | false
  /** ログ出力先。未指定なら何も出さない */
  logger?: Logger
  clock?: Clock
  idGenerator?: IdGenerator
  /** Spec Critic と採点に使う別モデル。未指定なら model を使う */
  judgeModel?: ModelPort
  /** 関連チケット（重複・関連）を探す。Intake の後、PM の前に呼ぶ。未指定なら探さない */
  ticketSearch?: TicketSearchPort
  /** 既存コードを調べる。Intake の後、関連チケットの検索と PM の前に1回呼ぶ。未指定か、start() に codeFindings を渡した run では呼ばない */
  codeResearch?: CodeResearchPort
  /** 1 run あたりに開く人間ゲートの数の上限（既定 3） */
  maxHumanGates?: number
  /** ゲートの回答期限。未指定なら期限なし。blocking なゲートの期限切れは failed（gate_timeout）で、defaultOnTimeout: 'recommended' のときだけ推奨を自動で選ぶ（risk ゲートは選ばない）。non-blocking なゲートは期限切れで推奨を選ぶ */
  gateTimeout?: GateTimeoutConfig
}

export type { GateTimeoutConfig }

/** すべてのゲートを保留するハンドラ。start() / resume() はゲートで awaiting_human を返し、決定は後から resume() で渡す */
export function deferHumanGates(): HumanGateHandler {
  return async () => undefined
}

export interface ResumeInput {
  runId: string
  gateId: string
  decision: HumanDecisionInit
  /** 元のフィードバック。needs_input のゲートに回答するとき（再 Intake）は必須。inputHash が一致しなければ invalid_input */
  feedback?: FeedbackInputInit
  signal?: AbortSignal
}

export interface StartInput {
  feedback: FeedbackInputInit
  /** 既存コードを調べた事実。Redactor を通して run に保存し、PM と Critic の根拠にする */
  codeFindings?: CodeFindingInit[]
  signal?: AbortSignal
}

export interface ReqPmAgent {
  /** signal で中断すると、モデル呼び出しと待機を止めて中断理由を投げる。run は最後のチェックポイントのまま残る */
  start(input: StartInput): Promise<RunResult>
  /** 同じ gateId に同じ決定を何度送っても1回だけ適用する。適用済みのゲートへの異なる決定と、終了した run への決定は version_conflict */
  resume(input: ResumeInput): Promise<RunResult>
  /** 回答期限を過ぎたゲートを処理する。期限前・期限なしなら何もせず現在の結果を返す */
  expire(input: { runId: string; signal?: AbortSignal }): Promise<RunResult>
  cancel(input: { runId: string; reason?: string }): Promise<RunResult>
  getRun(runId: string): Promise<RunSnapshot>
  /** options.codeFindings は Spec が codeFindingIds で参照するコードの事実（run の codeFindings など）。照合と採点に使う */
  score(
    spec: Spec,
    input?: FeedbackInputInit,
    options?: { codeFindings?: readonly CodeFindingInit[] },
  ): Promise<EvalScore>
  validate(spec: unknown): SpecValidationResult
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const hasMethods = (value: unknown, methods: readonly string[]): boolean =>
  isObject(value) && methods.every((method) => typeof value[method] === 'function')

const OPTIONAL_PORTS = {
  exporter: ['export'],
  logger: ['debug', 'info', 'warn', 'error'],
  clock: ['now'],
  idGenerator: ['next'],
  judgeModel: ['generateObject'],
  ticketSearch: ['search'],
  codeResearch: ['research'],
} as const

function assertValidConfig(config: unknown): asserts config is ReqPmConfig {
  const fail = (message: string): never => {
    throw new KurokoError('invalid_config', message)
  }
  if (!isObject(config)) fail('config must be an object')
  const c = config as Record<string, unknown>
  if (!hasMethods(c.model, ['generateObject'])) {
    fail('config.model is required and must implement generateObject()')
  }
  if (!hasMethods(c.store, ['create', 'load', 'save', 'appendEvent', 'list'])) {
    fail('config.store is required and must implement create/load/save/appendEvent/list')
  }
  if (c.onHumanGate !== undefined && typeof c.onHumanGate !== 'function') {
    fail('config.onHumanGate must be a function')
  }
  if (c.redactor !== undefined && c.redactor !== false && !hasMethods(c.redactor, ['redact'])) {
    fail('config.redactor must implement redact() or be false')
  }
  for (const [key, methods] of Object.entries(OPTIONAL_PORTS)) {
    if (c[key] !== undefined && !hasMethods(c[key], methods)) {
      fail(`config.${key} must implement ${methods.join('/')}()`)
    }
  }
  if (
    c.maxHumanGates !== undefined &&
    !(Number.isInteger(c.maxHumanGates) && (c.maxHumanGates as number) >= 1)
  ) {
    fail('config.maxHumanGates must be a positive integer')
  }
  if (c.gateTimeout !== undefined) {
    const timeout = c.gateTimeout as Record<string, unknown>
    if (
      !isObject(timeout) ||
      !(Number.isInteger(timeout.afterMs) && (timeout.afterMs as number) > 0) ||
      (timeout.defaultOnTimeout !== undefined && timeout.defaultOnTimeout !== 'recommended')
    ) {
      fail(
        "config.gateTimeout must be { afterMs: positive integer, defaultOnTimeout?: 'recommended' }",
      )
    }
  }
  if (c.rubric !== undefined && !Rubric.safeParse(c.rubric).success) {
    fail('config.rubric is invalid; build it with defineRubric()')
  }
}

const defaultClock: Clock = { now: () => new Date() }
const defaultIdGenerator: IdGenerator = { next: () => globalThis.crypto.randomUUID() }

export function createReqPmAgent(config: ReqPmConfig): ReqPmAgent {
  assertValidConfig(config)
  const redactor = resolveRedactor(config.redactor)
  const runner = createRunner({
    model: config.model,
    criticModel: config.judgeModel ?? config.model,
    store: config.store,
    clock: config.clock ?? defaultClock,
    idGenerator: config.idGenerator ?? defaultIdGenerator,
    maxHumanGates: config.maxHumanGates ?? DEFAULT_MAX_HUMAN_GATES,
    ...(config.onHumanGate && { onHumanGate: config.onHumanGate }),
    ...(redactor && { redactor }),
    ...(config.logger && { logger: config.logger }),
    ...(config.gateTimeout && { gateTimeout: config.gateTimeout }),
    ...(config.ticketSearch && { ticketSearch: config.ticketSearch }),
    ...(config.codeResearch && { codeResearch: config.codeResearch }),
  })
  return {
    start: (input) => runner.start(input),
    resume: (input) => runner.resume(input),
    expire: (input) => runner.expire(input),
    cancel: (input) => runner.cancel(input),
    getRun: (runId) => runner.getRun(runId),
    score: (spec, input, options) =>
      scoreSpec(spec, input, {
        ...(options?.codeFindings && { codeFindings: options.codeFindings }),
        model: config.judgeModel ?? config.model,
        rubric: config.rubric ?? defaultRubric,
        redactor: redactor ?? false,
        ...(config.logger && { logger: config.logger }),
        ...(config.clock && { clock: config.clock }),
      }),
    validate: (spec) => validateSpec(spec),
  }
}
