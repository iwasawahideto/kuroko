import { APICallError, type LanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { isKurokoError } from '../../src'
import { type AiSdkModelOptions, createAiSdkModel } from '../../src/adapters/ai-sdk'
import { PmModelOutput } from '../../src/agents/pm/schema'
import { generateStructured, MAX_RETRY_DELAY_MS } from '../../src/pipeline/generate'
import { sample } from '../agents/intake/load-fixtures'
import { pmOutput } from '../agents/pm/fixtures'
import { createFakeClock } from '../helpers'
import { setup } from '../pipeline/helpers'

const schema = z.object({ answer: z.string() })

type DoGenerate = MockLanguageModelV4['doGenerate']

const respondWith =
  (text: string): DoGenerate =>
  async () => ({
    content: [{ type: 'text', text }],
    finishReason: { unified: 'stop', raw: 'stop' },
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 20, text: 20, reasoning: undefined },
    },
    warnings: [],
    response: { id: 'r1', modelId: 'mock-model-v4', timestamp: new Date(0) },
  })

const failWith =
  (error: unknown): DoGenerate =>
  async () => {
    throw error
  }

const apiError = (
  statusCode: number,
  responseHeaders?: Record<string, string>,
  responseBody?: string,
  isRetryable?: boolean,
) =>
  new APICallError({
    message: `status ${statusCode}`,
    url: 'https://api.example/v1',
    requestBodyValues: {},
    statusCode,
    ...(responseHeaders && { responseHeaders }),
    ...(responseBody !== undefined && { responseBody }),
    ...(isRetryable !== undefined && { isRetryable }),
  })

const retryInfoBody = (retryDelay: unknown) =>
  JSON.stringify({
    error: {
      code: 429,
      message: 'Resource has been exhausted',
      details: [
        { '@type': 'type.example/QuotaFailure', violations: [] },
        { '@type': 'type.example/RetryInfo', retryDelay },
      ],
    },
  })

const call = (
  model: MockLanguageModelV4,
  extra: { temperature?: number; maxOutputTokens?: number } = {},
) =>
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
  it('accepts every ai@7 LanguageModel', () => {
    expectTypeOf<LanguageModel>().toExtend<AiSdkModelOptions['model']>()
  })

  it('returns the validated object, model id and usage', async () => {
    const model = new MockLanguageModelV4({ doGenerate: respondWith('{"answer":"ok"}') })
    await expect(call(model, { temperature: 0, maxOutputTokens: 8192 })).resolves.toEqual({
      object: { answer: 'ok' },
      modelId: 'mock-model-v4',
      usage: { inputTokens: 10, outputTokens: 20 },
    })
    const [request] = model.doGenerateCalls
    expect(request?.temperature).toBe(0.3)
    expect(request?.maxOutputTokens).toBe(512)
    expect(request?.responseFormat).toMatchObject({ type: 'json' })
    expect(JSON.stringify(request?.prompt)).toContain('system prompt')
    expect(JSON.stringify(request?.prompt)).toContain('user prompt')
    expect(request?.tools).toBeUndefined()
  })

  it('uses the core values when the adapter sets none and omits usage when the provider does not report it', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => ({
        ...(await respondWith('{"answer":"ok"}')(options)),
        usage: {
          inputTokens: {
            total: undefined,
            noCache: undefined,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: undefined, text: undefined, reasoning: undefined },
        },
      }),
    })
    const result = await call(model)
    expect(result).not.toHaveProperty('usage')
    const bare = new MockLanguageModelV4({ doGenerate: respondWith('{"answer":"ok"}') })
    const adapter = createAiSdkModel({ model: bare })
    await adapter.generateObject({ schema, system: 's', prompt: 'p' })
    await adapter.generateObject({
      schema,
      system: 's',
      prompt: 'p',
      temperature: 0,
      maxOutputTokens: 8192,
    })
    expect(bare.doGenerateCalls[0]?.temperature).toBeUndefined()
    expect(bare.doGenerateCalls[1]?.temperature).toBe(0)
    expect(bare.doGenerateCalls[1]?.maxOutputTokens).toBe(8192)
  })

  it('maps schema violations to KurokoError(invalid_model_output) with the issues', async () => {
    const model = new MockLanguageModelV4({ doGenerate: respondWith('{"answer":1}') })
    const error = await caught(call(model))
    expect(isKurokoError(error) && error.code).toBe('invalid_model_output')
    expect((error as Error).message).toBe(
      '- answer: Invalid input: expected string, received number',
    )
  })

  it('maps unparsable responses to KurokoError(invalid_model_output)', async () => {
    const model = new MockLanguageModelV4({ doGenerate: respondWith('not json') })
    const error = await caught(call(model))
    expect(isKurokoError(error) && error.code).toBe('invalid_model_output')
    expect((error as Error).message).toBe(
      'The response could not be parsed as JSON matching the schema.',
    )
  })

  it.each(['length', 'content-filter'] as const)(
    'maps an empty response that stopped with %s to KurokoError(invalid_model_output)',
    async (unified) => {
      const model = new MockLanguageModelV4({
        doGenerate: async (options) => ({
          ...(await respondWith('')(options)),
          finishReason: { unified, raw: unified },
        }),
      })
      const error = await caught(call(model))
      expect(isKurokoError(error) && error.code).toBe('invalid_model_output')
      expect((error as Error).cause).toBeInstanceOf(Error)
      expect(((error as Error).cause as Error).name).toBe('AI_NoOutputGeneratedError')
    },
  )

  it('calls the model once and logs no AI SDK warnings', async () => {
    const warnings: unknown[] = []
    const globals = globalThis as { AI_SDK_LOG_WARNINGS?: unknown }
    const previous = globals.AI_SDK_LOG_WARNINGS
    globals.AI_SDK_LOG_WARNINGS = (event: { warnings: unknown[] }) => {
      warnings.push(...event.warnings)
    }
    try {
      const model = new MockLanguageModelV4({ doGenerate: respondWith('{"answer":"ok"}') })
      await call(model)
      expect(model.doGenerateCalls).toHaveLength(1)
      expect(warnings).toEqual([])
    } finally {
      globals.AI_SDK_LOG_WARNINGS = previous
    }
  })

  it.each([429, 500, 503])(
    'maps retryable HTTP %s to KurokoError(model_unavailable) without retrying',
    async (status) => {
      const model = new MockLanguageModelV4({ doGenerate: failWith(apiError(status)) })
      const error = await caught(call(model))
      expect(isKurokoError(error) && error.code).toBe('model_unavailable')
      expect(model.doGenerateCalls).toHaveLength(1)
    },
  )

  it.each([
    [{ 'retry-after-ms': '1500' }, 1500],
    [{ 'Retry-After': '7' }, 7000],
    [{ 'retry-after': new Date(Date.now() + 60_000).toUTCString() }, 60_000],
    [{ 'retry-after': 'soon' }, undefined],
    [{}, undefined],
  ])('passes the provider retry-after on to the core: %j', async (headers, expected) => {
    const model = new MockLanguageModelV4({ doGenerate: failWith(apiError(429, headers)) })
    const error = await caught(call(model))
    expect(isKurokoError(error) && error.code).toBe('model_unavailable')
    const retryAfterMs = (error as { retryAfterMs?: number }).retryAfterMs
    if (expected === undefined) {
      expect(error).not.toHaveProperty('retryAfterMs')
    } else {
      expect(retryAfterMs).toBeGreaterThan(expected - 2_000)
      expect(retryAfterMs).toBeLessThanOrEqual(expected)
    }
  })

  it.each([
    ['30s', 30_000],
    ['1.5s', 1_500],
    ['0.0001s', 1],
    ['30', undefined],
    ['30 s', undefined],
    [30, undefined],
  ])(
    'reads the retryDelay %j of a RetryInfo in the response body',
    async (retryDelay, expected) => {
      const model = new MockLanguageModelV4({
        doGenerate: failWith(apiError(429, {}, retryInfoBody(retryDelay))),
      })
      const error = await caught(call(model))
      expect(error).toMatchObject({ code: 'model_unavailable' })
      expect((error as { retryAfterMs?: number }).retryAfterMs).toBe(expected)
    },
  )

  it.each([
    ['a body that is not JSON', '{"error": {"details": [{"retryDelay": "30s"}'],
    ['a body without details', JSON.stringify({ error: { message: 'slow down' } })],
    ['a JSON null body', 'null'],
  ])('ignores %s and leaves the wait to the backoff', async (_, body) => {
    const error = await caught(
      call(new MockLanguageModelV4({ doGenerate: failWith(apiError(503, {}, body)) })),
    )
    expect(error).toMatchObject({ code: 'model_unavailable' })
    expect(error).not.toHaveProperty('retryAfterMs')
    expect(error).not.toHaveProperty('retryable')
  })

  it('prefers the retry-after headers to the response body', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: failWith(apiError(429, { 'retry-after': '2' }, retryInfoBody('30s'))),
    })
    const error = await caught(call(model))
    expect((error as { retryAfterMs?: number }).retryAfterMs).toBe(2_000)
  })

  it('maps timeouts and any error marked isRetryable to KurokoError(model_unavailable)', async () => {
    const timeout = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })
    const timedOut = await caught(call(new MockLanguageModelV4({ doGenerate: failWith(timeout) })))
    expect(isKurokoError(timedOut) && timedOut.code).toBe('model_unavailable')
    const gateway = Object.assign(new Error('gateway overloaded'), {
      name: 'GatewayInternalServerError',
      isRetryable: true,
    })
    const viaGateway = await caught(
      call(new MockLanguageModelV4({ doGenerate: failWith(gateway) })),
    )
    expect(isKurokoError(viaGateway) && viaGateway.code).toBe('model_unavailable')
    expect((viaGateway as Error).cause).toBe(gateway)
  })

  it.each([400, 401, 403, 404, 413, 422])(
    'maps HTTP %s to KurokoError(model_unavailable) that the core must not retry',
    async (status) => {
      const body = JSON.stringify({ error: { code: status, message: 'rejected', status: 'X' } })
      const model = new MockLanguageModelV4({ doGenerate: failWith(apiError(status, {}, body)) })
      const error = await caught(call(model))
      expect(isKurokoError(error) && error.code).toBe('model_unavailable')
      expect(error).toMatchObject({
        retryable: false,
        message: `HTTP ${status}: status ${status}\n${body}`,
      })
      expect(error).not.toHaveProperty('retryAfterMs')
      expect((error as Error).cause).toBeInstanceOf(APICallError)
    },
  )

  it('keeps an API error that the provider marks as not retryable from being retried, whatever its status', async () => {
    const quota = apiError(429, { 'retry-after': '1' }, undefined, false)
    const error = await caught(call(new MockLanguageModelV4({ doGenerate: failWith(quota) })))
    expect(error).toMatchObject({ code: 'model_unavailable', retryable: false })
    expect((error as Error).message).toBe('HTTP 429: status 429')
  })

  it('cuts a long response body short and keeps a body that is not JSON as text', async () => {
    const long = JSON.stringify({ error: { message: 'x'.repeat(2_000) } })
    const cut = await caught(
      call(new MockLanguageModelV4({ doGenerate: failWith(apiError(400, {}, long)) })),
    )
    expect((cut as Error).message).toBe(`HTTP 400: status 400\n${long.slice(0, 500)}…`)
    const html = await caught(
      call(
        new MockLanguageModelV4({
          doGenerate: failWith(apiError(400, {}, '  <html>Bad Request</html>\n')),
        }),
      ),
    )
    expect((html as Error).message).toBe('HTTP 400: status 400\n<html>Bad Request</html>')
  })

  it('passes through errors that do not come from the API', async () => {
    const plain = new Error('boom')
    expect(await caught(call(new MockLanguageModelV4({ doGenerate: failWith(plain) })))).toBe(plain)
    const notRetryable = Object.assign(new Error('bad request'), { isRetryable: false })
    expect(
      await caught(call(new MockLanguageModelV4({ doGenerate: failWith(notRetryable) }))),
    ).toBe(notRetryable)
    expect(await caught(call(new MockLanguageModelV4({ doGenerate: failWith('text') })))).toBe(
      'text',
    )
  })

  it('sends optional fields such as prohibitions as not required, so the model may omit them', async () => {
    const { prohibitions: _prohibitions, ...withoutProhibitions } = pmOutput()
    const model = new MockLanguageModelV4({
      doGenerate: respondWith(JSON.stringify(withoutProhibitions)),
    })
    const result = await createAiSdkModel({ model }).generateObject({
      schema: PmModelOutput,
      system: 's',
      prompt: 'p',
    })
    expect(result.object).not.toHaveProperty('prohibitions')
    const [request] = model.doGenerateCalls
    if (request?.responseFormat?.type !== 'json') throw new Error('expected a JSON response format')
    const jsonSchema = request.responseFormat.schema as {
      required: string[]
      properties: { prohibitions: { items: { required: string[] } } }
    }
    expect(jsonSchema.required).toContain('title')
    expect(jsonSchema.required).not.toContain('prohibitions')
    expect(jsonSchema.required).toContain('priorityRules')
    expect(
      ['constraints', 'affectedAreas', 'risks', 'dependencies', 'testPlan'].filter((key) =>
        jsonSchema.required.includes(key),
      ),
    ).toEqual([])
    expect(jsonSchema.properties.prohibitions.items.required).toEqual(['id', 'statement'])
  })

  it('forwards provider options as is', async () => {
    const model = new MockLanguageModelV4({ doGenerate: respondWith('{"answer":"ok"}') })
    const providerOptions = { anthropic: { thinking: { type: 'disabled' } } }
    await createAiSdkModel({ model, providerOptions }).generateObject({
      schema,
      system: 's',
      prompt: 'p',
    })
    expect(model.doGenerateCalls[0]?.providerOptions).toEqual(providerOptions)
  })

  it('forwards the abort signal', async () => {
    const model = new MockLanguageModelV4({ doGenerate: respondWith('{"answer":"ok"}') })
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

describe('createAiSdkModel with the core retries', () => {
  const generate = (doGenerate: DoGenerate) => {
    const model = new MockLanguageModelV4({ doGenerate })
    const clock = createFakeClock()
    const result = generateStructured({
      model: createAiSdkModel({ model }),
      schema,
      system: 's',
      prompt: 'p',
      repairPrompt: (prompt) => prompt,
      clock,
    })
    return { model, clock, result }
  }

  const failOnceWith = (error: unknown): DoGenerate => {
    let calls = 0
    return async (options) => {
      if (calls++ === 0) throw error
      return respondWith('{"answer":"ok"}')(options)
    }
  }

  it('waits for the retryDelay in the response body before calling again', async () => {
    const { model, clock, result } = generate(failOnceWith(apiError(429, {}, retryInfoBody('30s'))))
    await expect(result).resolves.toMatchObject({ ok: true, object: { answer: 'ok' }, calls: 2 })
    expect(clock.sleeps).toEqual([30_000])
    expect(model.doGenerateCalls).toHaveLength(2)
  })

  it('fails without waiting when the retryDelay is longer than the limit', async () => {
    const delay = `${MAX_RETRY_DELAY_MS / 1_000 + 1}s`
    const { model, clock, result } = generate(failOnceWith(apiError(429, {}, retryInfoBody(delay))))
    await expect(result).resolves.toMatchObject({
      ok: false,
      reason: 'model_unavailable',
      calls: 1,
    })
    expect(clock.sleeps).toEqual([])
    expect(model.doGenerateCalls).toHaveLength(1)
  })
})

describe('start() with createAiSdkModel: how the run ends for each HTTP status', () => {
  const start = async (error: unknown) => {
    const model = new MockLanguageModelV4({ doGenerate: failWith(error) })
    const clock = createFakeClock()
    const { agent } = setup([], { model: createAiSdkModel({ model }), clock })
    const result = await agent.start({ feedback: sample('synthetic-01').feedback })
    const run = await agent.getRun(result.runId)
    return { model, clock, result, run }
  }

  it.each([400, 401, 403, 404, 413, 422])(
    'closes the run as failed (model_unavailable) at HTTP %s without retrying',
    async (status) => {
      const { model, clock, result, run } = await start(apiError(status))
      expect(result).toMatchObject({
        status: 'failed',
        reason: 'model_unavailable',
        detail: `HTTP ${status}: status ${status}`,
      })
      expect(run?.status).toBe('failed')
      expect(model.doGenerateCalls).toHaveLength(1)
      expect(clock.sleeps).toEqual([])
    },
  )

  it.each([429, 500, 503])(
    'retries HTTP %s with the backoff and then closes the run as failed (model_unavailable)',
    async (status) => {
      const { model, clock, result, run } = await start(apiError(status))
      expect(result).toMatchObject({ status: 'failed', reason: 'model_unavailable' })
      expect(run?.status).toBe('failed')
      expect(model.doGenerateCalls).toHaveLength(4)
      expect(clock.sleeps).toEqual([1_000, 2_000, 4_000])
    },
  )
})
