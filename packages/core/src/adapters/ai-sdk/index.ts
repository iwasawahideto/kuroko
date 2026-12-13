import { generateObject, type LanguageModel, NoObjectGeneratedError } from 'ai'
import { KurokoError } from '../../errors'
import type { GenerateObjectArgs, GenerateObjectResult, ModelPort } from '../../ports'

/** ai@5 の LanguageModel（LanguageModelV2 またはゲートウェイのモデル ID）。公開型が ai の型定義に依存しないよう構造で受ける */
export type AiSdkLanguageModel =
  | string
  | { readonly specificationVersion: 'v2'; readonly provider: string; readonly modelId: string }

/** temperature / maxOutputTokens はコアがエージェントごとに渡す既定値より優先する */
export type AiSdkModelOptions = {
  model: AiSdkLanguageModel
  temperature?: number
  maxOutputTokens?: number
  providerOptions?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

type ProviderOptions = NonNullable<Parameters<typeof generateObject>[0]['providerOptions']>

type Issue = { path?: readonly PropertyKey[]; message: string }

const issuesOf = (error: unknown): readonly Issue[] | undefined => {
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    const issues = (current as { issues?: unknown }).issues
    if (Array.isArray(issues)) return issues as Issue[]
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

const describeInvalidOutput = (error: NoObjectGeneratedError): string => {
  const issues = issuesOf(error.cause)
  if (!issues) return 'The response could not be parsed as JSON matching the schema.'
  return issues
    .map((issue) => `- ${issue.path?.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('\n')
}

const isTransient = (error: unknown): boolean =>
  error instanceof Error &&
  (('isRetryable' in error && error.isRetryable === true) || error.name === 'TimeoutError')

const toKurokoError = (error: unknown): unknown => {
  if (NoObjectGeneratedError.isInstance(error)) {
    return new KurokoError('invalid_model_output', describeInvalidOutput(error), { cause: error })
  }
  if (isTransient(error)) {
    const message = error instanceof Error ? error.message : String(error)
    return new KurokoError('model_unavailable', message, { cause: error })
  }
  return error
}

/** Vercel AI SDK（ai@5）の generateObject を ModelPort に適合させる。リトライはコアに任せるため maxRetries は 0 */
export function createAiSdkModel(options: AiSdkModelOptions): ModelPort {
  return {
    async generateObject<T>(args: GenerateObjectArgs<T>): Promise<GenerateObjectResult<T>> {
      const temperature = options.temperature ?? args.temperature
      const maxOutputTokens = options.maxOutputTokens ?? args.maxOutputTokens
      try {
        const result = await generateObject({
          model: options.model as LanguageModel,
          schema: args.schema,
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
          object: result.object as T,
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
