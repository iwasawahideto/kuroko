import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRunSnapshot, describeRunStoreContract } from '@wasao/kuroko/testing'
import { afterAll, describe, expect, it } from 'vitest'
import { fileRunStore } from '../src/store'

const root = mkdtempSync(join(tmpdir(), 'kuroko-cli-store-'))
let count = 0
const createStore = () => fileRunStore(join(root, `store-${++count}`))

afterAll(() => rmSync(root, { recursive: true, force: true }))

describeRunStoreContract(createStore, { describe, it, name: 'fileRunStore (cli)' })

describe('fileRunStore (cli)', () => {
  it('shares runs between store instances on the same directory', async () => {
    const dir = join(root, 'shared')
    await fileRunStore(dir).create(createRunSnapshot())
    await expect(fileRunStore(dir).load('run-1')).resolves.toEqual(createRunSnapshot())
    expect(readdirSync(dir)).toEqual(['run-1.json'])
  })

  it('keeps the store private to the user', async () => {
    const dir = join(root, 'private')
    await fileRunStore(dir).create(createRunSnapshot())
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, 'run-1.json')).mode & 0o777).toBe(0o600)
  })

  it('accepts only one of two concurrent saves from the same version', async () => {
    const dir = join(root, 'concurrent')
    const [a, b] = [fileRunStore(dir), fileRunStore(dir)]
    await a.create(createRunSnapshot())
    const results = await Promise.allSettled([
      a.save(createRunSnapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 }),
      b.save(createRunSnapshot({ version: 2, status: 'critiquing' }), { expectedVersion: 1 }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ code: 'version_conflict' }) }),
    ])
    expect(existsSync(join(dir, 'run-1.json.lock'))).toBe(false)
  })

  describe('lock', () => {
    const lockedStore = (name: string, options: { lockTimeoutMs?: number; staleMs?: number }) => {
      const dir = join(root, name)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const lock = join(dir, 'run-1.json.lock')
      return { store: fileRunStore(dir, options), lock }
    }

    it('waits while another process holds the lock and proceeds once it is released', async () => {
      const { store, lock } = lockedStore('lock-held', { lockTimeoutMs: 5_000 })
      await store.create(createRunSnapshot())
      writeFileSync(lock, 'other')
      const started = Date.now()
      setTimeout(() => rmSync(lock), 200)
      await store.save(createRunSnapshot({ version: 2, status: 'drafting' }), {
        expectedVersion: 1,
      })
      expect(Date.now() - started).toBeGreaterThanOrEqual(150)
      await expect(store.load('run-1')).resolves.toMatchObject({ version: 2 })
      expect(existsSync(lock)).toBe(false)
    })

    it('takes over a lock left behind longer than staleMs', async () => {
      const { store, lock } = lockedStore('lock-stale', { lockTimeoutMs: 200, staleMs: 1_000 })
      await store.create(createRunSnapshot())
      writeFileSync(lock, 'crashed')
      const past = new Date(Date.now() - 60_000)
      utimesSync(lock, past, past)
      await store.save(createRunSnapshot({ version: 2, status: 'drafting' }), {
        expectedVersion: 1,
      })
      await expect(store.load('run-1')).resolves.toMatchObject({ version: 2 })
      expect(readdirSync(join(root, 'lock-stale'))).toEqual(['run-1.json'])
    })

    it('gives up with version_conflict when the lock stays held past lockTimeoutMs', async () => {
      const { store, lock } = lockedStore('lock-timeout', { lockTimeoutMs: 100, staleMs: 60_000 })
      await store.create(createRunSnapshot())
      writeFileSync(lock, 'other')
      await expect(
        store.save(createRunSnapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: 'version_conflict' })
      await expect(store.load('run-1')).resolves.toMatchObject({ version: 1 })
      expect(existsSync(lock)).toBe(true)
    })
  })
})
