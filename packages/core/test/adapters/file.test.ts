import {
  chmodSync,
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
import { afterAll, describe, expect, it } from 'vitest'
import type { RunEvent } from '../../src'
import { createFileRunStore } from '../../src/adapters/file'
import { createRunSnapshot, describeRunStoreContract } from '../../src/testing'

const root = mkdtempSync(join(tmpdir(), 'kuroko-file-store-'))
let count = 0
const createStore = () => createFileRunStore({ dir: join(root, `store-${++count}`) })

afterAll(() => rmSync(root, { recursive: true, force: true }))

describeRunStoreContract(createStore, { describe, it, name: 'createFileRunStore' })

describe('createFileRunStore', () => {
  it('shares runs between store instances on the same directory', async () => {
    const dir = join(root, 'shared')
    await createFileRunStore({ dir }).create(createRunSnapshot())
    await expect(createFileRunStore({ dir }).load('run-1')).resolves.toEqual(createRunSnapshot())
    expect(readdirSync(dir)).toEqual(['run-1.json'])
  })

  it('reads a run file written as a plain RunSnapshot', async () => {
    const dir = join(root, 'plain')
    mkdirSync(dir)
    const run = createRunSnapshot({ id: 'a1b2c3', version: 3 })
    writeFileSync(join(dir, 'a1b2c3.json'), `${JSON.stringify(run, null, 2)}\n`)
    const store = createFileRunStore({ dir })
    await expect(store.load('a1b2c3')).resolves.toEqual(run)
    await expect(store.list()).resolves.toEqual([run])
  })

  it('returns nothing from a directory that does not exist yet', async () => {
    const store = createFileRunStore({ dir: join(root, 'missing') })
    await expect(store.load('run-1')).resolves.toBeNull()
    await expect(store.list()).resolves.toEqual([])
  })

  it('keeps the store private to the user', async () => {
    const dir = join(root, 'private')
    await createFileRunStore({ dir }).create(createRunSnapshot())
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, 'run-1.json')).mode & 0o777).toBe(0o600)
  })

  it('keeps every run inside the directory whatever the run id is', async () => {
    const parent = join(root, 'ids')
    const dir = join(parent, 'store')
    const store = createFileRunStore({ dir })
    const ids = ['../escape', '..', '.', 'a/b', 'a\\b', '/abs', '%2e%2e', 'run:1']
    for (const id of ids) await store.create(createRunSnapshot({ id }))
    expect(readdirSync(parent)).toEqual(['store'])
    expect(readdirSync(dir)).toHaveLength(ids.length)
    for (const id of ids) await expect(store.load(id)).resolves.toMatchObject({ id })
    expect((await store.list()).map((run) => run.id)).toEqual(
      [...ids].sort((a, b) => a.localeCompare(b)),
    )
  })

  it('accepts only one of two concurrent saves from the same version', async () => {
    const dir = join(root, 'concurrent')
    const [a, b] = [createFileRunStore({ dir }), createFileRunStore({ dir })]
    await a.create(createRunSnapshot())
    const results = await Promise.allSettled([
      a.save(createRunSnapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 }),
      b.save(createRunSnapshot({ version: 2, status: 'critiquing' }), { expectedVersion: 1 }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ code: 'version_conflict' }) }),
    ])
    expect(readdirSync(dir)).toEqual(['run-1.json'])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'throws the file system error and keeps the stored run when the directory is read-only',
    async () => {
      const dir = join(root, 'read-only')
      const store = createFileRunStore({ dir })
      await store.create(createRunSnapshot())
      chmodSync(dir, 0o500)
      try {
        await expect(
          store.save(createRunSnapshot({ version: 2, status: 'drafting' }), {
            expectedVersion: 1,
          }),
        ).rejects.toMatchObject({ code: 'EACCES' })
      } finally {
        chmodSync(dir, 0o700)
      }
      await expect(store.load('run-1')).resolves.toEqual(createRunSnapshot())
      expect(readdirSync(dir)).toEqual(['run-1.json'])
    },
  )

  it('treats a run file holding another id as a different run', async () => {
    const dir = join(root, 'case')
    mkdirSync(dir)
    const stored = createRunSnapshot({ id: 'run-a' })
    writeFileSync(join(dir, 'RUN-A.json'), JSON.stringify(stored))
    const store = createFileRunStore({ dir })
    await expect(store.load('RUN-A')).resolves.toBeNull()
    await expect(
      store.save(createRunSnapshot({ id: 'RUN-A', version: 2 }), { expectedVersion: 1 }),
    ).rejects.toMatchObject({ code: 'version_conflict' })
    const event: RunEvent = {
      schemaVersion: '1',
      seq: 1,
      runId: 'RUN-A',
      at: '2026-12-01T00:00:02.000Z',
      type: 'stage_started',
      payload: { stage: 'drafting' },
    }
    await expect(store.appendEvent('RUN-A', event)).rejects.toMatchObject({
      code: 'run_not_found',
    })
  })

  describe('lock', () => {
    const lockedStore = (name: string) => {
      const dir = join(root, name)
      return { store: createFileRunStore({ dir }), lock: join(dir, 'run-1.json.lock') }
    }
    const leaveStaleLock = (lock: string) => {
      writeFileSync(lock, 'crashed')
      const past = new Date(Date.now() - 60_000)
      utimesSync(lock, past, past)
    }

    it('waits while another process holds the lock and proceeds once it is released', async () => {
      const { store, lock } = lockedStore('lock-held')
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

    it('takes over a lock left behind for more than 30 seconds', async () => {
      const { store, lock } = lockedStore('lock-stale')
      await store.create(createRunSnapshot())
      leaveStaleLock(lock)
      await store.save(createRunSnapshot({ version: 2, status: 'drafting' }), {
        expectedVersion: 1,
      })
      await expect(store.load('run-1')).resolves.toMatchObject({ version: 2 })
      expect(readdirSync(join(root, 'lock-stale'))).toEqual(['run-1.json'])
    })

    it('accepts only one of four concurrent saves over a stale lock', async () => {
      for (let round = 0; round < 20; round++) {
        const name = `lock-stale-race-${round}`
        const { store, lock } = lockedStore(name)
        await store.create(createRunSnapshot())
        leaveStaleLock(lock)
        const stores = [store, store, lockedStore(name).store, lockedStore(name).store]
        const results = await Promise.allSettled(
          stores.map((s) =>
            s.save(createRunSnapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 }),
          ),
        )
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        expect(readdirSync(join(root, name))).toEqual(['run-1.json'])
      }
    })

    it('gives up with version_conflict when the lock stays held for 5 seconds', async () => {
      const { store, lock } = lockedStore('lock-timeout')
      await store.create(createRunSnapshot())
      writeFileSync(lock, 'other')
      await expect(
        store.save(createRunSnapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: 'version_conflict' })
      await expect(store.load('run-1')).resolves.toMatchObject({ version: 1 })
      expect(existsSync(lock)).toBe(true)
    }, 15_000)
  })
})
