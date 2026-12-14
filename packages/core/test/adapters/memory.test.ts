import { describe, expect, it } from 'vitest'
import { inMemoryStore } from '../../src/adapters/memory'
import { createRunSnapshot, describeRunStoreContract } from '../../src/testing'

describeRunStoreContract(inMemoryStore, { describe, it, name: 'inMemoryStore' })

describe('inMemoryStore', () => {
  it('keeps runs separate between store instances', async () => {
    const a = inMemoryStore()
    await a.create(createRunSnapshot())
    await expect(inMemoryStore().load('run-1')).resolves.toBeNull()
  })
})
