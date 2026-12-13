import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fileRunStore } from '../src/store'
import { describeRunStoreContract, snapshot } from './run-store-contract'

const root = mkdtempSync(join(tmpdir(), 'kuroko-cli-store-'))
let count = 0
const createStore = () => fileRunStore(join(root, `store-${++count}`))

afterAll(() => rmSync(root, { recursive: true, force: true }))

describeRunStoreContract('fileRunStore (cli)', createStore)

describe('fileRunStore (cli)', () => {
  it('shares runs between store instances on the same directory', async () => {
    const dir = join(root, 'shared')
    await fileRunStore(dir).create(snapshot())
    await expect(fileRunStore(dir).load('run-1')).resolves.toEqual(snapshot())
    expect(readdirSync(dir)).toEqual(['run-1.json'])
  })

  it('keeps the store private to the user', async () => {
    const dir = join(root, 'private')
    await fileRunStore(dir).create(snapshot())
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, 'run-1.json')).mode & 0o777).toBe(0o600)
  })

  it('serialises concurrent saves so that only one wins', async () => {
    const dir = join(root, 'concurrent')
    const [a, b] = [fileRunStore(dir), fileRunStore(dir)]
    await a.create(snapshot())
    const results = await Promise.allSettled([
      a.save(snapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 }),
      b.save(snapshot({ version: 2, status: 'critiquing' }), { expectedVersion: 1 }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ code: 'version_conflict' }) }),
    ])
    expect(existsSync(join(dir, 'run-1.json.lock'))).toBe(false)
  })
})
