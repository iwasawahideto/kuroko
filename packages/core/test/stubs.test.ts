import { describe, expect, it } from 'vitest'
import { createAiSdkModel } from '../src/adapters/ai-sdk'
import { inMemoryStore } from '../src/adapters/memory'
import { runDataset, scoreSpec } from '../src/eval'
import { createReqPmAgent, KurokoError, type ModelPort, type RunStore } from '../src/index'
import { createFakeModel } from '../src/testing'
import { spec } from './fixtures'

const notImplemented = { name: 'KurokoError', code: 'not_implemented' }

describe('Phase 0 stubs', () => {
  it('createReqPmAgent throws not_implemented', () => {
    const config = { model: {} as ModelPort, store: {} as RunStore }
    expect(() => createReqPmAgent(config)).toThrow(KurokoError)
    expect(() => createReqPmAgent(config)).toThrow(expect.objectContaining(notImplemented))
  })

  it('subpath entry points throw not_implemented', async () => {
    expect(() => createAiSdkModel({ model: null })).toThrow(expect.objectContaining(notImplemented))
    expect(() => inMemoryStore()).toThrow(expect.objectContaining(notImplemented))
    expect(() => createFakeModel()).toThrow(expect.objectContaining(notImplemented))
    await expect(scoreSpec(spec())).rejects.toMatchObject(notImplemented)
    await expect(runDataset({ path: 'golden.jsonl' })).rejects.toMatchObject(notImplemented)
  })
})
