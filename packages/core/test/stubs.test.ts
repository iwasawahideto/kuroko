import { describe, expect, it } from 'vitest'
import { inMemoryStore } from '../src/adapters/memory'
import { runDataset, scoreSpec } from '../src/eval'
import { spec } from './fixtures'

const notImplemented = { name: 'KurokoError', code: 'not_implemented' }

describe('Phase 0 stubs', () => {
  it('subpath entry points throw not_implemented', async () => {
    expect(() => inMemoryStore()).toThrow(expect.objectContaining(notImplemented))
    await expect(scoreSpec(spec())).rejects.toMatchObject(notImplemented)
    await expect(runDataset({ path: 'golden.jsonl' })).rejects.toMatchObject(notImplemented)
  })
})
