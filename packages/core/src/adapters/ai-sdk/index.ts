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

const isTransient = (error: unknown): error is Error =>
  error instanceof Error &&
  (('isRetryable' in error && error.isRetryable === true) || error.name === 'TimeoutError')

const headerOf = (error: Error, name: string): string | undefined => {
  const headers = (error as { responseHeaders?: unknown }).responseHeaders
  if (typeof headers !== 'object' || headers === null) return undefined
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name)
  return typeof entry?.[1] === 'string' ? entry[1] : undefined
}

const retryAfterMsOf = (error: Error): number | undefined => {
  const ms = Number(headerOf(error, 'retry-after-ms'))
  if (Number.isFinite(ms) && ms >= 0) return ms
  const value = headerOf(error, 'retry-after')?.trim()
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1_000 : undefined
  const at = Date.parse(value)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}

const toKurokoError = (error: unknown): unknown => {
  if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) {
    return new KurokoError('invalid_model_output', describeInvalidOutput(error), { cause: error })
  }
  if (isTransient(error)) {
    const retryAfterMs = retryAfterMsOf(error)
    return new KurokoError('model_unavailable', error.message, {
      cause: error,
      ...(retryAfterMs !== undefined && { retryAfterMs }),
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
