import type { ZodType } from 'zod'
import { isKurokoError } from '../errors'
import type { Clock, GenerateObjectResult, LogFields, Logger, ModelPort } from '../ports'

export const MAX_REPAIR_ATTEMPTS = 1
export const MAX_TRANSIENT_RETRIES = 3
export const BACKOFF_BASE_MS = 1_000
export const MAX_RETRY_DELAY_MS = 60_000
const MAX_REPORTED_ISSUES = 20

export type ModelFailureReason = 'invalid_model_output' | 'model_unavailable'

export type GenerateStructuredResult<T> =
  | { ok: true; object: T; modelId: string; calls: number }
  | { ok: false; reason: ModelFailureReason; detail: string; calls: number; retryable?: false }

export interface GenerateStructuredOptions<T> {
  model: ModelPort
  schema: ZodType<T>
  system: string
  prompt: string
  repairPrompt: (prompt: string, problems: string) => string
  temperature?: number
  maxOutputTokens?: number
  clock?: Clock
  logger?: Logger
  logFields?: LogFields
  abortSignal?: AbortSignal
}

export const formatIssues = (
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): string => {
  const lines = issues
    .slice(0, MAX_REPORTED_ISSUES)
    .map((issue) => `- ${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
  if (issues.length > MAX_REPORTED_ISSUES) {
    lines.push(`- ... and ${issues.length - MAX_REPORTED_ISSUES} more`)
  }
  return lines.join('\n')
}

type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>

const defaultSleep: Sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => clearTimeout(timer), { once: true })
  })

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw signal.reason
}

const sleepUnlessAborted = (sleep: Sleep, ms: number, signal?: AbortSignal): Promise<void> => {
  if (!signal) return sleep(ms)
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    sleep(ms, signal)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort))
  })
}

type CallOutcome<T> =
  | { kind: 'ok'; result: GenerateObjectResult<T> }
  | { kind: 'invalid'; problems: string }
  | { kind: 'unavailable'; detail: string; retryable?: false }

export async function generateStructured<T>(
  options: GenerateStructuredOptions<T>,
): Promise<GenerateStructuredResult<T>> {
  const { model, schema, system, logger, logFields, abortSignal } = options
  const sleep = options.clock?.sleep?.bind(options.clock) ?? defaultSleep
  let calls = 0

  const callWithBackoff = async (prompt: string): Promise<CallOutcome<T>> => {
    for (let retry = 0; ; retry++) {
      throwIfAborted(abortSignal)
      calls++
      try {
        const result = await model.generateObject({
          schema,
          system,
          prompt,
          ...(options.temperature !== undefined && { temperature: options.temperature }),
          ...(options.maxOutputTokens !== undefined && {
            maxOutputTokens: options.maxOutputTokens,
          }),
          ...(abortSignal && { abortSignal }),
        })
        return { kind: 'ok', result }
      } catch (error) {
        throwIfAborted(abortSignal)
        if (!isKurokoError(error)) throw error
        if (error.code === 'invalid_model_output')
          return { kind: 'invalid', problems: error.message }
        if (error.code !== 'model_unavailable') throw error
        if (error.retryable === false) {
          return { kind: 'unavailable', detail: error.message, retryable: false }
        }
        if (retry >= MAX_TRANSIENT_RETRIES) return { kind: 'unavailable', detail: error.message }
        const delayMs = Math.max(BACKOFF_BASE_MS * 2 ** retry, error.retryAfterMs ?? 0)
        if (delayMs > MAX_RETRY_DELAY_MS) {
          return {
            kind: 'unavailable',
            detail: `${error.message}\n(the provider asked to wait ${delayMs} ms, longer than the ${MAX_RETRY_DELAY_MS} ms limit)`,
          }
        }
        logger?.warn('model call failed transiently; retrying', {
          ...logFields,
          retry: retry + 1,
          delayMs,
        })
        await sleepUnlessAborted(sleep, delayMs, abortSignal)
      }
    }
  }

  let prompt = options.prompt
  let problems = ''
  for (let attempt = 0; attempt <= MAX_REPAIR_ATTEMPTS; attempt++) {
    const outcome = await callWithBackoff(prompt)
    if (outcome.kind === 'unavailable') {
      return {
        ok: false,
        reason: 'model_unavailable',
        detail: outcome.detail,
        calls,
        ...(outcome.retryable === false && { retryable: false }),
      }
    }
    if (outcome.kind === 'ok') {
      const parsed = schema.safeParse(outcome.result.object)
      if (parsed.success) {
        return { ok: true, object: parsed.data, modelId: outcome.result.modelId, calls }
      }
      problems = formatIssues(parsed.error.issues)
    } else {
      problems = outcome.problems
    }
    logger?.warn('model output failed validation', {
      ...logFields,
      attempt: attempt + 1,
      willRepair: attempt < MAX_REPAIR_ATTEMPTS,
    })
    prompt = options.repairPrompt(options.prompt, problems)
  }
  return { ok: false, reason: 'invalid_model_output', detail: problems, calls }
}
