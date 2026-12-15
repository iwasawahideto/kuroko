import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { KurokoError } from '../../src'
import {
  BACKOFF_BASE_MS,
  formatIssues,
  type GenerateStructuredOptions,
  generateStructured,
  MAX_RETRY_DELAY_MS,
} from '../../src/pipeline/generate'
import { createFakeModel, type FakeModelResponse } from '../../src/testing'
import { createFakeClock, createFakeLogger } from '../helpers'

const schema = z.object({ answer: z.string() })
const repairPrompt = (prompt: string, problems: string) => `${prompt}\nFIX:\n${problems}`

const setup = (
  responses: FakeModelResponse[],
  overrides: Partial<GenerateStructuredOptions<{ answer: string }>> = {},
) => {
  const model = createFakeModel(responses)
  const clock = createFakeClock()
  const logger = createFakeLogger()
  const run = () =>
    generateStructured({
      model,
      schema,
      system: 'system',
      prompt: 'prompt',
      repairPrompt,
      clock,
      logger,
      logFields: { stage: 'test' },
      ...overrides,
    })
  return { model, clock, logger, run }
}

const unavailable = () => ({ error: new KurokoError('model_unavailable', 'rate limited') })

describe('generateStructured', () => {
  it('returns the parsed object on the first valid response', async () => {
    const { model, run } = setup([{ object: { answer: 'ok', extra: 'dropped' } }])
    await expect(run()).resolves.toEqual({
      ok: true,
      object: { answer: 'ok' },
      modelId: 'fake-model',
      calls: 1,
    })
    expect(model.calls[0]).toMatchObject({ system: 'system', prompt: 'prompt' })
  })

  it('passes temperature and maxOutputTokens only when given', async () => {
    const { model, run } = setup([{ object: { answer: 'ok' } }], {
      temperature: 0,
      maxOutputTokens: 10,
    })
    await run()
    expect(model.calls[0]).toMatchObject({ temperature: 0, maxOutputTokens: 10 })
    const bare = setup([{ object: { answer: 'ok' } }])
    await bare.run()
    expect(bare.model.calls[0]).not.toHaveProperty('temperature')
    expect(bare.model.calls[0]).not.toHaveProperty('maxOutputTokens')
  })

  it('repairs once with the validation errors and succeeds', async () => {
    const { model, logger, run } = setup([{ object: { answer: 1 } }, { object: { answer: 'ok' } }])
    const result = await run()
    expect(result).toMatchObject({ ok: true, object: { answer: 'ok' }, calls: 2 })
    expect(model.calls[1]?.prompt).toBe(
      'prompt\nFIX:\n- answer: Invalid input: expected string, received number',
    )
    expect(logger.entries).toContainEqual({
      level: 'warn',
      msg: 'model output failed validation',
      fields: { stage: 'test', attempt: 1, willRepair: true },
    })
  })

  it('fails with invalid_model_output when the repaired output is still invalid', async () => {
    const { model, run } = setup([{ object: {} }, { object: { answer: null } }])
    await expect(run()).resolves.toEqual({
      ok: false,
      reason: 'invalid_model_output',
      detail: '- answer: Invalid input: expected string, received null',
      calls: 2,
    })
    expect(model.calls[1]?.prompt).toContain('prompt\nFIX:\n- answer:')
  })

  it('treats KurokoError(invalid_model_output) from the port as a repairable failure', async () => {
    const { model, run } = setup([
      { error: new KurokoError('invalid_model_output', '- facts: required') },
      { object: { answer: 'ok' } },
    ])
    await expect(run()).resolves.toMatchObject({ ok: true, calls: 2 })
    expect(model.calls[1]?.prompt).toBe('prompt\nFIX:\n- facts: required')
  })

  it('retries transient failures with exponential backoff through the clock', async () => {
    const { clock, logger, run } = setup([
      unavailable(),
      unavailable(),
      { object: { answer: 'ok' } },
    ])
    await expect(run()).resolves.toMatchObject({ ok: true, calls: 3 })
    expect(clock.sleeps).toEqual([BACKOFF_BASE_MS, BACKOFF_BASE_MS * 2])
    expect(logger.entries.filter((entry) => entry.level === 'warn')).toEqual([
      {
        level: 'warn',
        msg: 'model call failed transiently; retrying',
        fields: { stage: 'test', retry: 1, delayMs: 1000 },
      },
      {
        level: 'warn',
        msg: 'model call failed transiently; retrying',
        fields: { stage: 'test', retry: 2, delayMs: 2000 },
      },
    ])
  })

  it('fails with model_unavailable after three retries', async () => {
    const { model, clock, run } = setup([
      unavailable(),
      unavailable(),
      unavailable(),
      unavailable(),
    ])
    await expect(run()).resolves.toEqual({
      ok: false,
      reason: 'model_unavailable',
      detail: 'rate limited',
      calls: 4,
    })
    expect(clock.sleeps).toEqual([1000, 2000, 4000])
    expect(model.remaining).toBe(0)
  })

  it('waits for the longer of the backoff and the provider retry-after', async () => {
    const { clock, run } = setup([
      { error: new KurokoError('model_unavailable', 'slow down', { retryAfterMs: 5_000 }) },
      { error: new KurokoError('model_unavailable', 'slow down', { retryAfterMs: 10 }) },
      { object: { answer: 'ok' } },
    ])
    await expect(run()).resolves.toMatchObject({ ok: true, calls: 3 })
    expect(clock.sleeps).toEqual([5_000, BACKOFF_BASE_MS * 2])
  })

  it('fails at once when the port marks the failure as not retryable', async () => {
    const { model, clock, run } = setup([
      { error: new KurokoError('model_unavailable', 'HTTP 400: bad schema', { retryable: false }) },
      { object: { answer: 'ok' } },
    ])
    await expect(run()).resolves.toEqual({
      ok: false,
      reason: 'model_unavailable',
      detail: 'HTTP 400: bad schema',
      calls: 1,
      retryable: false,
    })
    expect(clock.sleeps).toEqual([])
    expect(model.remaining).toBe(1)
  })

  it('waits as long as the provider asks, up to the limit', async () => {
    const { clock, run } = setup([
      {
        error: new KurokoError('model_unavailable', 'slow down', {
          retryAfterMs: MAX_RETRY_DELAY_MS,
        }),
      },
      { object: { answer: 'ok' } },
    ])
    await expect(run()).resolves.toMatchObject({ ok: true, calls: 2 })
    expect(clock.sleeps).toEqual([MAX_RETRY_DELAY_MS])
  })

  it('fails without waiting when the provider asks to wait longer than the limit', async () => {
    const { model, clock, run } = setup([
      {
        error: new KurokoError('model_unavailable', 'quota exhausted', {
          retryAfterMs: MAX_RETRY_DELAY_MS + 1,
        }),
      },
      { object: { answer: 'ok' } },
    ])
    await expect(run()).resolves.toEqual({
      ok: false,
      reason: 'model_unavailable',
      detail: `quota exhausted\n(the provider asked to wait ${MAX_RETRY_DELAY_MS + 1} ms, longer than the ${MAX_RETRY_DELAY_MS} ms limit)`,
      calls: 1,
    })
    expect(clock.sleeps).toEqual([])
    expect(model.remaining).toBe(1)
  })

  it('passes the abort signal to the model and stops before the next call once aborted', async () => {
    const controller = new AbortController()
    const reason = new Error('cancelled by user')
    const fake = createFakeModel([unavailable(), { object: { answer: 'ok' } }])
    const signals: (AbortSignal | undefined)[] = []
    const { run } = setup([], {
      model: {
        generateObject: (args) => {
          signals.push(args.abortSignal)
          return fake.generateObject(args)
        },
      },
      abortSignal: controller.signal,
      clock: { now: () => new Date(0), sleep: async () => controller.abort(reason) },
    })
    await expect(run()).rejects.toBe(reason)
    expect(signals).toEqual([controller.signal])
  })

  it('does not call the model when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('already'))
    const { model, run } = setup([{ object: { answer: 'ok' } }], {
      abortSignal: controller.signal,
    })
    await expect(run()).rejects.toThrow('already')
    expect(model.calls).toHaveLength(0)
  })

  it('rethrows the abort reason instead of retrying when the call fails because of the abort', async () => {
    const controller = new AbortController()
    const reason = new Error('stop')
    const model: GenerateStructuredOptions<{ answer: string }>['model'] = {
      generateObject: async () => {
        controller.abort(reason)
        throw new KurokoError('model_unavailable', 'The operation timed out')
      },
    }
    const { clock, run } = setup([], { model, abortSignal: controller.signal })
    await expect(run()).rejects.toBe(reason)
    expect(clock.sleeps).toEqual([])
  })

  it('stops waiting as soon as the signal aborts, even if the clock ignores it', async () => {
    const controller = new AbortController()
    const reason = new Error('stop while waiting')
    const { run } = setup([unavailable(), { object: { answer: 'ok' } }], {
      abortSignal: controller.signal,
      clock: {
        now: () => new Date(0),
        sleep: () => {
          queueMicrotask(() => controller.abort(reason))
          return new Promise<void>(() => {})
        },
      },
    })
    await expect(run()).rejects.toBe(reason)
  })

  it('rethrows errors that are not model failures', async () => {
    const boom = new Error('auth failed')
    await expect(setup([{ error: boom }]).run()).rejects.toBe(boom)
    const config = new KurokoError('invalid_config', 'bad')
    await expect(setup([{ error: config }]).run()).rejects.toBe(config)
  })

  it('falls back to setTimeout when the clock has no sleep()', async () => {
    vi.useFakeTimers()
    try {
      const { run } = setup([unavailable(), { object: { answer: 'ok' } }], {
        clock: { now: () => new Date(0) },
      })
      let settled = false
      const result = run().finally(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(BACKOFF_BASE_MS - 1)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await expect(result).resolves.toMatchObject({ ok: true, calls: 2 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears the fallback timer when the signal aborts while waiting', async () => {
    vi.useFakeTimers()
    try {
      const controller = new AbortController()
      const { run } = setup([unavailable(), { object: { answer: 'ok' } }], {
        clock: { now: () => new Date(0) },
        abortSignal: controller.signal,
      })
      const result = run()
      await vi.advanceTimersByTimeAsync(10)
      expect(vi.getTimerCount()).toBe(1)
      controller.abort(new Error('stop'))
      await expect(result).rejects.toThrow('stop')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('formatIssues', () => {
  it('formats paths and truncates long lists', () => {
    const issues = Array.from({ length: 22 }, (_, i) => ({ path: ['facts', i], message: 'bad' }))
    const formatted = formatIssues([{ path: [], message: 'root' }, ...issues]).split('\n')
    expect(formatted[0]).toBe('- (root): root')
    expect(formatted[1]).toBe('- facts.0: bad')
    expect(formatted).toHaveLength(21)
    expect(formatted[20]).toBe('- ... and 3 more')
  })
})
