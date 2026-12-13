import { describe, expect, it } from 'vitest'
import { inMemoryStore } from '../../src/adapters/memory'
import { describeRunStoreContract, snapshot } from './run-store-contract'

describeRunStoreContract('inMemoryStore', inMemoryStore)

describe('inMemoryStore', () => {
  it('keeps runs separate between store instances', async () => {
    const a = inMemoryStore()
    await a.create(snapshot())
    await expect(inMemoryStore().load('run-1')).resolves.toBeNull()
  })
})
