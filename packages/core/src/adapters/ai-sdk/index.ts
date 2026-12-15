import {
  generateText,
  type LanguageModel,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
} from 'ai'
import { KurokoError } from '../../errors'
import type { GenerateObjectArgs, GenerateObjectResult, ModelPort } from '../../ports'

/** ai@7 の LanguageModel（LanguageModelV2 / V3 / V4 またはゲートウェイのモデル ID）。公開型が ai の型定義に依存しないよう構造で受ける */
export type AiSdkLanguageModel =
  | string
  | {
      readonly specificationVersion: 'v2' | 'v3' | 'v4'
      readonly provider: string
      readonly modelId: string
    }

/** temperature / maxOutputTokens はコアがエージェントごとに渡す既定値より優先する */
export type AiSdkModelOptions = {
  model: AiSdkLanguageModel
  temperature?: number
  maxOutputTokens?: number
  providerOptions?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]['providerOptions']>

type Issue = { path?: readonly PropertyKey[]; message: string }

const issuesOf = (error: unknown): readonly Issue[] | undefined => {
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    const issues = (current as { issues?: unknown }).issues
    if (Array.isArray(issues)) return issues as Issue[]
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

const describeInvalidOutput = (error: Error): string => {
  const issues = issuesOf(error.cause)
  if (!issues) return 'The response could not be parsed as JSON matching the schema.'
  return issues
    .map((issue) => `- ${issue.path?.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('\n')
}

const MAX_BODY_EXCERPT_LENGTH = 500
const DURATION = /^\d{1,12}(?:\.\d{1,9})?s$/

const isTransient = (error: unknown): error is Error =>
  error instanceof Error &&
  (('isRetryable' in error && error.isRetryable === true) || error.name === 'TimeoutError')

type ApiError = Error & { statusCode: number }

const isApiError = (error: unknown): error is ApiError =>
  error instanceof Error && typeof (error as { statusCode?: unknown }).statusCode === 'number'

const headerOf = (error: Error, name: string): string | undefined => {
  const headers = (error as { responseHeaders?: unknown }).responseHeaders
  if (typeof headers !== 'object' || headers === null) return undefined
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name)
  return typeof entry?.[1] === 'string' ? entry[1] : undefined
}

const bodyOf = (error: Error): { text: string; json: unknown } | undefined => {
  const text = (error as { responseBody?: unknown }).responseBody
  if (typeof text !== 'string' || text.trim() === '') return undefined
  try {
    return { text, json: JSON.parse(text) }
  } catch {
    return { text, json: undefined }
  }
}

const headerRetryAfterMsOf = (error: Error): number | undefined => {
  const ms = Number(headerOf(error, 'retry-after-ms'))
  if (Number.isFinite(ms) && ms >= 0) return ms
  const value = headerOf(error, 'retry-after')?.trim()
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1_000 : undefined
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}

const bodyRetryDelayMsOf = (error: Error): number | undefined => {
  const details = (bodyOf(error)?.json as { error?: { details?: unknown } } | null | undefined)
    ?.error?.details
  if (!Array.isArray(details)) return undefined
  const delay = details
    .map((detail) => (detail as { retryDelay?: unknown } | null)?.retryDelay)
    .find((value): value is string => typeof value === 'string' && DURATION.test(value))
  return delay === undefined ? undefined : Math.ceil(Number(delay.slice(0, -1)) * 1_000)
}

const describeApiError = (error: ApiError): string => {
  const status = `HTTP ${error.statusCode}: ${error.message}`
  const body = bodyOf(error)
  if (!body) return status
  const compact = body.json === undefined ? body.text.trim() : JSON.stringify(body.json)
  const excerpt =
    compact.length > MAX_BODY_EXCERPT_LENGTH
      ? `${compact.slice(0, MAX_BODY_EXCERPT_LENGTH)}…`
      : compact
  return `${status}\n${excerpt}`
}

const toKurokoError = (error: unknown): unknown => {
  if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) {
    return new KurokoError('invalid_model_output', describeInvalidOutput(error), { cause: error })
  }
  if (isTransient(error)) {
    const retryAfterMs = headerRetryAfterMsOf(error) ?? bodyRetryDelayMsOf(error)
    return new KurokoError('model_unavailable', error.message, {
      cause: error,
      ...(retryAfterMs !== undefined && { retryAfterMs }),
    })
  }
  if (isApiError(error)) {
    if (error.statusCode < 400)
      return new KurokoError('model_unavailable', error.message, { cause: error })
    return new KurokoError('model_unavailable', describeApiError(error), {
      cause: error,
      retryable: false,
    })
  }
  return error
}

/** Vercel AI SDK（ai@7）の generateText（Output.object）を ModelPort に適合させる。リトライはコアに任せるため maxRetries は 0 */
export function createAiSdkModel(options: AiSdkModelOptions): ModelPort {
  return {
    async generateObject<T>(args: GenerateObjectArgs<T>): Promise<GenerateObjectResult<T>> {
      const temperature = options.temperature ?? args.temperature
      const maxOutputTokens = options.maxOutputTokens ?? args.maxOutputTokens
      try {
        const result = await generateText({
          model: options.model as LanguageModel,
          output: Output.object({ schema: args.schema }),
          system: args.system,
          prompt: args.prompt,
          maxRetries: 0,
          ...(temperature !== undefined && { temperature }),
          ...(maxOutputTokens !== undefined && { maxOutputTokens }),
          ...(args.abortSignal && { abortSignal: args.abortSignal }),
          ...(options.providerOptions && {
            providerOptions: options.providerOptions as ProviderOptions,
          }),
        })
        const { inputTokens, outputTokens } = result.usage
        return {
          object: result.output as T,
          modelId: result.response.modelId,
          ...(inputTokens !== undefined &&
            outputTokens !== undefined && { usage: { inputTokens, outputTokens } }),
        }
      } catch (error) {
        throw toKurokoError(error)
      }
    },
  }
}
