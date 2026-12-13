import { describe, expect, it } from 'vitest'
import { runDataset } from '../src/eval'

const notImplemented = { name: 'KurokoError', code: 'not_implemented' }

describe('stubs', () => {
  it('runDataset throws not_implemented', async () => {
    await expect(runDataset({ path: 'golden.jsonl' })).rejects.toMatchObject(notImplemented)
  })
})
