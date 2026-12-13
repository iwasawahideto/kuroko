import {
  type EvalScore,
  type FeedbackInputInit,
  type HumanDecisionInit,
  Rubric,
  type RunResult,
  type RunSnapshot,
  type Spec,
} from './contracts'
import { KurokoError, notImplemented } from './errors'
import { defaultRubric } from './eval/rubric'
import { scoreSpec } from './eval/score'
import { type SpecValidationResult, validateSpec } from './lint/validate'
import { createRunner } from './pipeline/runner'
import type {
  Clock,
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
  model: ModelPort
  store: RunStore
  /** 採点に使うルーブリック。defineRubric() で作る */
  rubric?: Rubric
  /** 人間ゲートのハンドラ。未指定なら run は failed（no_human_gate_handler）になり、自動承認はしない */
  onHumanGate?: HumanGateHandler
  exporter?: SpecExporter
  redactor?: Redactor
  /** ログ出力先。未指定なら何も出さない */
  logger?: Logger
  clock?: Clock
  idGenerator?: IdGenerator
  /** Spec Critic と採点に使う別モデル。未指定なら model を使う */
  judgeModel?: ModelPort
  /** 1 run あたりに開く人間ゲートの数の上限（既定 3） */
  maxHumanGates?: number
}

export interface ReqPmAgent {
  /** signal で中断すると、モデル呼び出しと待機を止めて中断理由を投げる。run は最後のチェックポイントのまま残る */
  start(input: { feedback: FeedbackInputInit; signal?: AbortSignal }): Promise<RunResult>
  resume(input: { runId: string; gateId: string; decision: HumanDecisionInit }): Promise<RunResult>
  cancel(input: { runId: string; reason?: string }): Promise<RunResult>
  getRun(runId: string): Promise<RunSnapshot>
  score(spec: Spec, input?: FeedbackInputInit): Promise<EvalScore>
  validate(spec: unknown): SpecValidationResult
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

const defaultClock: Clock = { now: () => new Date() }
const defaultIdGenerator: IdGenerator = { next: () => globalThis.crypto.randomUUID() }

export function createReqPmAgent(config: ReqPmConfig): ReqPmAgent {
  assertValidConfig(config)
  const runner = createRunner({
    model: config.model,
    criticModel: config.judgeModel ?? config.model,
    store: config.store,
    clock: config.clock ?? defaultClock,
    idGenerator: config.idGenerator ?? defaultIdGenerator,
    maxHumanGates: config.maxHumanGates ?? DEFAULT_MAX_HUMAN_GATES,
    ...(config.onHumanGate && { onHumanGate: config.onHumanGate }),
    ...(config.redactor && { redactor: config.redactor }),
    ...(config.logger && { logger: config.logger }),
  })
  return {
    start: (input) => runner.start(input),
    resume: pending('resume'),
    cancel: (input) => runner.cancel(input),
    getRun: (runId) => runner.getRun(runId),
    score: (spec, input) =>
      scoreSpec(spec, input, {
        model: config.judgeModel ?? config.model,
        rubric: config.rubric ?? defaultRubric,
        ...(config.redactor && { redactor: config.redactor }),
        ...(config.logger && { logger: config.logger }),
        ...(config.clock && { clock: config.clock }),
      }),
    validate: (spec) => validateSpec(spec),
  }
}
