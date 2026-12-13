import {
  type EvalScore,
  type FeedbackInputInit,
  HumanDecision,
  type HumanDecisionInit,
  type HumanGate,
  Rubric,
  type RunFailureReason,
  type RunResult,
  type RunSnapshot,
  type Spec,
} from './contracts'
import { KurokoError, notImplemented } from './errors'
import { type SpecValidationResult, validateSpec } from './lint/validate'
import type {
  Clock,
  HumanGateContext,
  HumanGateHandler,
  IdGenerator,
  Logger,
  ModelPort,
  Redactor,
  RunStore,
  SpecExporter,
} from './ports'

export const DEFAULT_MAX_HUMAN_GATES = 3

export interface ReqPmConfig {
  /** 構造化出力を返すモデル（必須） */
  model: ModelPort
  /** run のチェックポイント保存先（必須） */
  store: RunStore
  /** 採点に使うルーブリック。defineRubric() で作る */
  rubric?: Rubric
  /** 人間ゲートのハンドラ。未指定なら run は failed（no_human_gate_handler）になり、自動承認はしない */
  onHumanGate?: HumanGateHandler
  /** 確定した Spec の出力先 */
  exporter?: SpecExporter
  /** 保存・ログ・モデル送信の前に PII を除去する */
  redactor?: Redactor
  /** ログ出力先。未指定なら何も出さない */
  logger?: Logger
  /** 時刻の取得元 */
  clock?: Clock
  /** run・ゲート・イベントの ID 生成元 */
  idGenerator?: IdGenerator
  /** 採点用のモデル。未指定なら model を使う */
  judgeModel?: ModelPort
  /** 1 run あたりの人間ゲートの上限（既定 3） */
  maxHumanGates?: number
}

export interface ReqPmAgent {
  start(input: { feedback: FeedbackInputInit }): Promise<RunResult>
  resume(input: { runId: string; gateId: string; decision: HumanDecisionInit }): Promise<RunResult>
  cancel(input: { runId: string; reason?: string }): Promise<RunResult>
  getRun(runId: string): Promise<RunSnapshot>
  score(spec: Spec, input?: FeedbackInputInit): Promise<EvalScore>
  validate(spec: unknown): SpecValidationResult
}

export type HumanGateOutcome =
  | { type: 'decided'; decision: HumanDecision }
  | { type: 'failed'; reason: Extract<RunFailureReason, 'no_human_gate_handler'> }

export async function dispatchHumanGate(
  handler: HumanGateHandler | undefined,
  gate: HumanGate,
  ctx: HumanGateContext,
): Promise<HumanGateOutcome> {
  if (!handler) return { type: 'failed', reason: 'no_human_gate_handler' }
  const parsed = HumanDecision.safeParse(await handler(gate, ctx))
  if (!parsed.success) {
    throw new KurokoError(
      'invalid_human_decision',
      `onHumanGate returned an invalid decision for gate "${gate.id}"`,
      { cause: parsed.error },
    )
  }
  return { type: 'decided', decision: parsed.data }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const hasMethods = (value: unknown, methods: readonly string[]): boolean =>
  isObject(value) && methods.every((method) => typeof value[method] === 'function')

const OPTIONAL_PORTS = {
  exporter: ['export'],
  redactor: ['redact'],
  logger: ['debug', 'info', 'warn', 'error'],
  clock: ['now'],
  idGenerator: ['next'],
  judgeModel: ['generateObject'],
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
  if (c.rubric !== undefined && !Rubric.safeParse(c.rubric).success) {
    fail('config.rubric is invalid; build it with defineRubric()')
  }
}

const pending = (method: string) => async (): Promise<never> => {
  throw notImplemented(`ReqPmAgent.${method}()`)
}

export function createReqPmAgent(config: ReqPmConfig): ReqPmAgent {
  assertValidConfig(config)
  return {
    start: pending('start'),
    resume: pending('resume'),
    cancel: pending('cancel'),
    getRun: pending('getRun'),
    score: pending('score'),
    validate: (spec) => validateSpec(spec),
  }
}
