import { APICallError, type LanguageModel, RetryError } from 'ai'
import { MockLanguageModelV2 } from 'ai/test'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { isKurokoError } from '../../src'
import { type AiSdkModelOptions, createAiSdkModel } from '../../src/adapters/ai-sdk'

const schema = z.object({ answer: z.string() })

type DoGenerate = MockLanguageModelV2['doGenerate']

const respondWith =
  (text: string): DoGenerate =>
  async () => ({
    content: [{ type: 'text', text }],
    finishReason: 'stop',
    usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
    warnings: [],
    response: { id: 'r1', modelId: 'mock-model-v2', timestamp: new Date(0) },
  })

const failWith =
  (error: unknown): DoGenerate =>
  async () => {
    throw error
  }

const apiError = (statusCode: number) =>
  new APICallError({
    message: `HTTP ${statusCode}`,
    url: 'https://api.example/v1',
    requestBodyValues: {},
    statusCode,
    isRetryable: statusCode === 429 || statusCode >= 500,
  })

const call = (model: MockLanguageModelV2, extra: { temperature?: number } = {}) =>
  createAiSdkModel({ model, temperature: 0.3, maxOutputTokens: 512 }).generateObject({
    schema,
    system: 'system prompt',
    prompt: 'user prompt',
    ...extra,
  })

const caught = async (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('expected a rejection')
    },
    (error: unknown) => error,
  )

describe('createAiSdkModel', () => {
  it('accepts every ai@5 LanguageModel', () => {
    expectTypeOf<LanguageModel>().toExtend<AiSdkModelOptions['model']>()
  })

  it('returns the validated object, model id and usage', async () => {
    const model = new MockLanguageModelV2({ doGenerate: respondWith('{"answer":"ok"}') })
    await expect(call(model, { temperature: 0 })).resolves.toEqual({
      object: { answer: 'ok' },
      modelId: 'mock-model-v2',
      usage: { inputTokens: 10, outputTokens: 20 },
    })
    const [request] = model.doGenerateCalls
    expect(request?.temperature).toBe(0)
    expect(request?.maxOutputTokens).toBe(512)
    expect(request?.responseFormat).toMatchObject({ type: 'json' })
    expect(JSON.stringify(request?.prompt)).toContain('system prompt')
    expect(JSON.stringify(request?.prompt)).toContain('user prompt')
    expect(request?.tools).toBeUndefined()
  })

  it('falls back to the adapter defaults and omits usage when the provider does not report it', async () => {
    const model = new MockLanguageModelV2({
      doGenerate: async (options) => ({
        ...(await respondWith('{"answer":"ok"}')(options)),
        usage: { inputTokens: undefined, outputTokens: undefined, totalTokens: undefined },
      }),
    })
    const result = await call(model)
    expect(result).not.toHaveProperty('usage')
    expect(model.doGenerateCalls[0]?.temperature).toBe(0.3)
    const bare = new MockLanguageModelV2({ doGenerate: respondWith('{"answer":"ok"}') })
    await createAiSdkModel({ model: bare }).generateObject({ schema, system: 's', prompt: 'p' })
    expect(bare.doGenerateCalls[0]?.temperature).toBeUndefined()
  })

  it('maps schema violations to KurokoError(invalid_model_output) with the issues', async () => {
    const model = new MockLanguageModelV2({ doGenerate: respondWith('{"answer":1}') })
    const error = await caught(call(model))
    expect(isKurokoError(error) && error.code).toBe('invalid_model_output')
    expect((error as Error).message).toBe(
      '- answer: Invalid input: expected string, received number',
    )
  })

  it('maps unparsable responses to KurokoError(invalid_model_output)', async () => {
    const model = new MockLanguageModelV2({ doGenerate: respondWith('not json') })
    const error = await caught(call(model))
    expect(isKurokoError(error) && error.code).toBe('invalid_model_output')
    expect((error as Error).message).toBe(
      'The response could not be parsed as JSON matching the schema.',
    )
  })

  it.each([429, 500, 503])(
    'maps retryable HTTP %s to KurokoError(model_unavailable) without retrying',
    async (status) => {
      const model = new MockLanguageModelV2({ doGenerate: failWith(apiError(status)) })
      const error = await caught(call(model))
      expect(isKurokoError(error) && error.code).toBe('model_unavailable')
      expect(model.doGenerateCalls).toHaveLength(1)
    },
  )

  it('maps timeouts and retry errors to KurokoError(model_unavailable)', async () => {
    const timeout = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })
    const timedOut = await caught(call(new MockLanguageModelV2({ doGenerate: failWith(timeout) })))
    expect(isKurokoError(timedOut) && timedOut.code).toBe('model_unavailable')
    const retry = new RetryError({
      message: 'gave up',
      reason: 'maxRetriesExceeded',
      errors: [apiError(429)],
    })
    const retried = await caught(call(new MockLanguageModelV2({ doGenerate: failWith(retry) })))
    expect(isKurokoError(retried) && retried.code).toBe('model_unavailable')
  })

  it('passes through errors that are not transient', async () => {
    const unauthorized = apiError(401)
    const error = await caught(
      call(new MockLanguageModelV2({ doGenerate: failWith(unauthorized) })),
    )
    expect(error).toBe(unauthorized)
    const plain = new Error('boom')
    expect(await caught(call(new MockLanguageModelV2({ doGenerate: failWith(plain) })))).toBe(plain)
    expect(await caught(call(new MockLanguageModelV2({ doGenerate: failWith('text') })))).toBe(
      'text',
    )
  })

  it('forwards the abort signal', async () => {
    const model = new MockLanguageModelV2({ doGenerate: respondWith('{"answer":"ok"}') })
    const controller = new AbortController()
    await createAiSdkModel({ model }).generateObject({
      schema,
      system: 's',
      prompt: 'p',
      abortSignal: controller.signal,
    })
    expect(model.doGenerateCalls[0]?.abortSignal).toBe(controller.signal)
  })
})
