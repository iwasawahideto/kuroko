import type { ZodType } from 'zod'

export type FeedbackInput = {
  source: { kind: string; id?: string }
  text: string
}

export type Spec = Record<string, unknown>
export type HumanGate = Record<string, unknown> & { id: string; runId: string }
export type HumanDecision =
  | { type: 'choose'; optionId: string; comment?: string }
  | { type: 'answer'; text: string }
  | { type: 'edit'; patch: string }
  | { type: 'reject'; reason: string }
export type EvalScore = Record<string, unknown>
export type RunStatus = string
export type RunSnapshot = Record<string, unknown> & { id: string; status: RunStatus }
export type RunEvent = Record<string, unknown>
export type SpecIssue = { code: string; message: string }

export type RunFailureReason =
  | 'no_human_gate_handler'
  | 'invalid_model_output'
  | 'model_unavailable'
  | 'concurrent_update'

export type RunResult =
  | { status: 'completed'; runId: string; spec: Spec; score?: EvalScore }
  | { status: 'awaiting_human'; runId: string; gate: HumanGate }
  | { status: 'failed'; runId: string; reason: RunFailureReason; detail?: string }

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
) => Promise<HumanDecision>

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
  start(input: { feedback: FeedbackInput }): Promise<RunResult>
  resume(input: { runId: string; gateId: string; decision: HumanDecision }): Promise<RunResult>
  cancel(input: { runId: string; reason?: string }): Promise<RunResult>
  getRun(runId: string): Promise<RunSnapshot>
  score(spec: Spec, input?: FeedbackInput): Promise<EvalScore>
  validate(spec: unknown): { ok: true; spec: Spec } | { ok: false; issues: SpecIssue[] }
}
