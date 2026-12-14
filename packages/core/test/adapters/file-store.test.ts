import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createRunSnapshot, describeRunStoreContract } from '../../src/testing'
import { fileStore } from '../file-store'

const root = mkdtempSync(join(tmpdir(), 'kuroko-file-store-'))
let count = 0
const createStore = () => fileStore(join(root, `store-${++count}`))

afterAll(() => rmSync(root, { recursive: true, force: true }))

describeRunStoreContract(createStore, { describe, it, name: 'fileStore (test helper)' })

describe('fileStore (test helper)', () => {
  it('shares runs between store instances on the same directory', async () => {
    const dir = join(root, 'shared')
    await fileStore(dir).create(createRunSnapshot())
    await expect(fileStore(dir).load('run-1')).resolves.toEqual(createRunSnapshot())
    expect(readdirSync(dir)).toEqual(['run-1.json'])
  })
})
