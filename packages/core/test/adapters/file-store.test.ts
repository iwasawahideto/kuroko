import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fileStore } from '../file-store'
import { describeRunStoreContract, snapshot } from './run-store-contract'

const root = mkdtempSync(join(tmpdir(), 'kuroko-file-store-'))
let count = 0
const createStore = () => fileStore(join(root, `store-${++count}`))

afterAll(() => rmSync(root, { recursive: true, force: true }))

describeRunStoreContract('fileStore (test helper)', createStore)

describe('fileStore (test helper)', () => {
  it('shares runs between store instances on the same directory', async () => {
    const dir = join(root, 'shared')
    await fileStore(dir).create(snapshot())
    await expect(fileStore(dir).load('run-1')).resolves.toEqual(snapshot())
    expect(readdirSync(dir)).toEqual(['run-1.json'])
  })
})
