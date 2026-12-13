import {
  type RunEvent,
  type RunSnapshot,
  RunSnapshot as RunSnapshotSchema,
  type RunStore,
} from '@kuroko/core'
import { describe, expect, it } from 'vitest'

const runSnapshot = (): RunSnapshot => ({
  schemaVersion: '1',
  id: 'run-1',
  version: 1,
  status: 'awaiting_human',
  input: { source: { kind: 'support_ticket', id: 'TCK-1042' }, attachments: [] },
  inputHash: 'sha256:abc',
  gate: {
    schemaVersion: '1',
    id: 'gate-1',
    runId: 'run-1',
    kind: 'decision',
    blocking: true,
    title: '文字コードの方針',
    contextSummary: '文字コードを決めると実装が確定します',
    question: 'CSV の文字コードをどうしますか？',
    options: [
      {
        id: 'A',
        label: 'UTF-8 (BOM 付き)',
        consequences: '既存処理の変更が小さい',
        recommended: true,
      },
      { id: 'B', label: 'Shift_JIS', consequences: '絵文字が失われる', recommended: false },
    ],
    evidence: ['F1'],
  },
  decisions: [],
  events: [
    {
      schemaVersion: '1',
      seq: 0,
      runId: 'run-1',
      at: '2026-12-01T00:00:00.000Z',
      type: 'run_started',
      payload: {},
      inputHash: 'sha256:abc',
    },
  ],
  attempts: { intake: 1, pm: 1, critic: 1 },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:01.000Z',
})

const event = (seq: number, runId = 'run-1'): RunEvent => ({
  schemaVersion: '1',
  seq,
  runId,
  at: '2026-12-01T00:00:02.000Z',
  type: 'stage_started',
  payload: { stage: 'drafting' },
})

export const snapshot = (patch: Partial<RunSnapshot> = {}): RunSnapshot => ({
  ...runSnapshot(),
  ...patch,
})

const expectCode = async (promise: Promise<unknown>, code: string) => {
  await expect(promise).rejects.toMatchObject({ name: 'KurokoError', code })
}

export const describeRunStoreContract = (name: string, createStore: () => RunStore) => {
  describe(`RunStore contract: ${name}`, () => {
    it('creates a run and loads it back with its initial events', async () => {
      const store = createStore()
      await store.create(snapshot())
      const loaded = await store.load('run-1')
      expect(loaded).toEqual(snapshot())
      expect(RunSnapshotSchema.safeParse(loaded).success).toBe(true)
    })

    it('returns null for an unknown run', async () => {
      await expect(createStore().load('missing')).resolves.toBeNull()
    })

    it('rejects a second create with the same id as version_conflict', async () => {
      const store = createStore()
      await store.create(snapshot())
      await expectCode(store.create(snapshot()), 'version_conflict')
    })

    it('rejects a create whose version is not 1 as version_conflict', async () => {
      const store = createStore()
      await expectCode(store.create(snapshot({ version: 2 })), 'version_conflict')
      await expect(store.load('run-1')).resolves.toBeNull()
    })

    it('saves only when the stored version matches expectedVersion', async () => {
      const store = createStore()
      await store.create(snapshot())
      await store.save(snapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 })
      expect(await store.load('run-1')).toMatchObject({ version: 2, status: 'drafting' })

      await expectCode(
        store.save(snapshot({ version: 2, status: 'critiquing' }), { expectedVersion: 1 }),
        'version_conflict',
      )
      expect(await store.load('run-1')).toMatchObject({ version: 2, status: 'drafting' })
    })

    it('rejects a save whose version is not expectedVersion + 1', async () => {
      const store = createStore()
      await store.create(snapshot())
      await expectCode(
        store.save(snapshot({ version: 3 }), { expectedVersion: 1 }),
        'version_conflict',
      )
    })

    it('rejects a save for a run that was never created', async () => {
      await expectCode(
        createStore().save(snapshot({ version: 2 }), { expectedVersion: 1 }),
        'version_conflict',
      )
    })

    it('appends events without changing the version', async () => {
      const store = createStore()
      await store.create(snapshot())
      await store.appendEvent('run-1', event(1))
      await store.appendEvent('run-1', event(2))
      const loaded = await store.load('run-1')
      expect(loaded?.version).toBe(1)
      expect(loaded?.events.map((e) => e.seq)).toEqual([0, 1, 2])
    })

    it('ignores snapshot.events on save and keeps the appended events', async () => {
      const store = createStore()
      await store.create(snapshot())
      await store.appendEvent('run-1', event(1))
      await store.save(snapshot({ version: 2, events: [] }), { expectedVersion: 1 })
      await store.appendEvent('run-1', event(2))
      expect((await store.load('run-1'))?.events.map((e) => e.seq)).toEqual([0, 1, 2])
    })

    it('rejects an event whose seq is not the next one as version_conflict', async () => {
      const store = createStore()
      await store.create(snapshot())
      await expectCode(store.appendEvent('run-1', event(0)), 'version_conflict')
      await expectCode(store.appendEvent('run-1', event(2)), 'version_conflict')
      expect((await store.load('run-1'))?.events.map((e) => e.seq)).toEqual([0])
    })

    it('rejects appending to an unknown run', async () => {
      await expectCode(createStore().appendEvent('missing', event(0, 'missing')), 'run_not_found')
    })

    it('does not share objects with the caller', async () => {
      const store = createStore()
      const original = snapshot()
      await store.create(original)
      original.status = 'failed'
      original.events.push(event(9))
      const loaded = await store.load('run-1')
      expect(loaded?.status).toBe('awaiting_human')
      expect(loaded?.events).toHaveLength(1)
      if (loaded) loaded.decisions.push({} as never)
      expect((await store.load('run-1'))?.decisions).toEqual([])
    })

    it('lists runs filtered by status and updatedAt', async () => {
      const store = createStore()
      await store.create(snapshot())
      await store.create(
        snapshot({ id: 'run-2', status: 'completed', updatedAt: '2026-12-03T00:00:00.000Z' }),
      )
      expect((await store.list()).map((r) => r.id)).toEqual(['run-1', 'run-2'])
      expect((await store.list({ status: 'completed' })).map((r) => r.id)).toEqual(['run-2'])
      expect((await store.list({ since: '2026-12-02T00:00:00+09:00' })).map((r) => r.id)).toEqual([
        'run-2',
      ])
    })

    it('rejects a since that is not a date-time as invalid_input', async () => {
      await expectCode(createStore().list({ since: 'yesterday' }), 'invalid_input')
    })
  })
}
