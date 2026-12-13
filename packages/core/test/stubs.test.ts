import { describe, expect, it } from 'vitest'
import { runDataset, scoreSpec } from '../src/eval'
import { spec } from './fixtures'

const notImplemented = { name: 'KurokoError', code: 'not_implemented' }

describe('stubs', () => {
  it('the eval subpath throws not_implemented', async () => {
    await expect(scoreSpec(spec())).rejects.toMatchObject(notImplemented)
    await expect(runDataset({ path: 'golden.jsonl' })).rejects.toMatchObject(notImplemented)
  })
})
