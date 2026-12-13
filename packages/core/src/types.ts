import type { ZodType } from 'zod'
import type {
  EvalScore,
  FeedbackInput,
  FeedbackInputInit,
  HumanDecisionInit,
  HumanGate,
  RunEvent,
  RunResult,
  RunSnapshot,
  RunStatus,
  Spec,
} from './contracts'

export interface ModelPort {
  generateObject<T>(args: {
    schema: ZodType<T>
    system: string
    prompt: string
    temperature?: number
    maxOutputTokens?: number
    abortSignal?: AbortSignal
  }): Promise<{ object: T; usage?: { inputTokens: number; outputTokens: number }; modelId: string }>
}

export interface RunStore {
  create(snapshot: RunSnapshot): Promise<void>
  load(runId: string): Promise<RunSnapshot | null>
  save(snapshot: RunSnapshot, opts: { expectedVersion: number }): Promise<void>
  appendEvent(runId: string, event: RunEvent): Promise<void>
  list(filter?: { status?: RunStatus; since?: string }): Promise<RunSnapshot[]>
}

export type HumanGateHandler = (
  gate: HumanGate,
  ctx: { runId: string; signal?: AbortSignal },
) => Promise<HumanDecisionInit>

export interface SpecExporter {
  export(spec: Spec, ctx: { runId: string; feedback: FeedbackInput }): Promise<{ refs: string[] }>
}

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void
  info(msg: string, fields?: Record<string, unknown>): void
  warn(msg: string, fields?: Record<string, unknown>): void
  error(msg: string, fields?: Record<string, unknown>): void
}

export interface Clock {
  now(): Date
}

export interface Redactor {
  redact(text: string): string
}

export type ReqPmConfig = {
  model: ModelPort
  store: RunStore
  onHumanGate?: HumanGateHandler
  exporter?: SpecExporter
  redactor?: Redactor
  logger?: Logger
  clock?: Clock
}

export interface ReqPmAgent {
  start(input: { feedback: FeedbackInputInit }): Promise<RunResult>
  resume(input: { runId: string; gateId: string; decision: HumanDecisionInit }): Promise<RunResult>
  cancel(input: { runId: string; reason?: string }): Promise<RunResult>
  getRun(runId: string): Promise<RunSnapshot>
  score(spec: Spec, input?: FeedbackInputInit): Promise<EvalScore>
  validate(
    spec: unknown,
  ): { ok: true; spec: Spec } | { ok: false; issues: { code: string; message: string }[] }
}
