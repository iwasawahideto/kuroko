import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { KurokoError } from '../../src'
import { createFakeModel, FAKE_MODEL_ID } from '../../src/testing'

const schema = z.object({ answer: z.string() })

describe('createFakeModel', () => {
  it('returns scripted objects in order and records every call', async () => {
    const model = createFakeModel([
      { object: { answer: 'first' } },
      {
        object: { answer: 'second' },
        modelId: 'scripted',
        usage: { inputTokens: 3, outputTokens: 5 },
      },
    ])
    expect(model.remaining).toBe(2)

    const first = await model.generateObject({ schema, system: 's1', prompt: 'p1', temperature: 0 })
    const controller = new AbortController()
    const second = await model.generateObject({
      schema,
      system: 's2',
      prompt: 'p2',
      maxOutputTokens: 100,
      abortSignal: controller.signal,
    })

    expect(first).toEqual({ object: { answer: 'first' }, modelId: FAKE_MODEL_ID })
    expect(second).toEqual({
      object: { answer: 'second' },
      modelId: 'scripted',
      usage: { inputTokens: 3, outputTokens: 5 },
    })
    expect(model.calls).toEqual([
      { schema, system: 's1', prompt: 'p1', temperature: 0 },
      { schema, system: 's2', prompt: 'p2', maxOutputTokens: 100 },
    ])
    expect(model.remaining).toBe(0)
  })

  it('returns objects without validating them against the schema', async () => {
    const model = createFakeModel([{ object: { answer: 42 } }])
    const result = await model.generateObject({ schema, system: 's', prompt: 'p' })
    expect(result.object).toEqual({ answer: 42 })
  })

  it('throws scripted errors', async () => {
    const error = new KurokoError('model_unavailable', 'rate limited')
    const model = createFakeModel([{ error }])
    await expect(model.generateObject({ schema, system: 's', prompt: 'p' })).rejects.toBe(error)
    expect(model.calls).toHaveLength(1)
  })

  it('uses the default model id from options', async () => {
    const model = createFakeModel([{ object: {} }], { modelId: 'fake-2' })
    expect((await model.generateObject({ schema, system: 's', prompt: 'p' })).modelId).toBe(
      'fake-2',
    )
  })

  it('throws once the script is exhausted', async () => {
    const model = createFakeModel([])
    await expect(model.generateObject({ schema, system: 's', prompt: 'p' })).rejects.toThrow(
      'no scripted response left for call #1',
    )
  })
})
