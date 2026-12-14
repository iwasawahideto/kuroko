import { type RunEvent, type RunSnapshot, RunSnapshot as RunSnapshotSchema } from '../contracts'
import { isKurokoError, type KurokoErrorCode } from '../errors'
import type { RunStore } from '../ports'

export interface RunStoreContractOptions {
  describe: (name: string, body: () => void) => unknown
  it: (name: string, test: () => Promise<void>) => unknown
  name?: string
}

/** 有効な RunSnapshot（id: 'run-1'・version: 1・status: 'awaiting_human'・triage と gate つき・seq 0 のイベント1件）に patch を浅く重ねて返す */
export function createRunSnapshot(patch: Partial<RunSnapshot> = {}): RunSnapshot {
  return {
    schemaVersion: '1',
    id: 'run-1',
    version: 1,
    status: 'awaiting_human',
    input: { source: { kind: 'support_ticket', id: 'TCK-1042' }, attachments: [] },
    inputHash: 'sha256:abc',
    triage: {
      schemaVersion: '1',
      summary: 'CSV を Excel で開くと日本語が文字化けする',
      facts: [
        {
          id: 'F1',
          statement: 'CSV を Excel で開くと日本語が文字化けする',
          evidence: [
            { quote: 'CSVをダウンロードしてExcelで開くと日本語が文字化けします', offset: 0 },
          ],
        },
        {
          id: 'F2',
          statement: '週に3回手作業で修正している',
          evidence: [{ quote: '毎週3回は手で直しています' }],
        },
      ],
      problems: [
        {
          id: 'P1',
          who: '経理担当者',
          what: 'CSVをExcelで開くと日本語が文字化けする',
          reproductionSteps: ['CSV をダウンロードする', 'Excel で開く'],
          frequency: 'always',
          impact: 'high',
          factIds: ['F1', 'F2'],
        },
      ],
      expectedOutcomes: [
        { id: 'E1', statement: 'CSVをExcelで開いても日本語が文字化けしない', evidenceIds: ['F1'] },
      ],
      requestedSolutions: [],
      affectedSegments: ['enterprise'],
      outOfScopeHints: ['管理画面のデザイン変更'],
      unknowns: [
        {
          id: 'U1',
          question: '対象の Excel のバージョンは何ですか？',
          whyItMatters: '文字コードの扱いが変わるため',
          blocking: false,
          suggestedOptions: ['Microsoft 365', 'Excel 2016'],
        },
      ],
      sentiment: 'frustrated',
      confidence: 0.85,
    },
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
    ...patch,
  }
}

const event = (seq: number, runId = 'run-1'): RunEvent => ({
  schemaVersion: '1',
  seq,
  runId,
  at: '2026-12-01T00:00:02.000Z',
  type: 'stage_started',
  payload: { stage: 'drafting' },
})

const show = (value: unknown): string => JSON.stringify(value) ?? String(value)

const typeOf = (value: unknown): string =>
  value === null
    ? 'null'
    : Array.isArray(value)
      ? 'array'
      : typeof value === 'object'
        ? Object.prototype.toString.call(value).slice(8, -1)
        : typeof value

const prototypeOf = (value: object): object => Object.getPrototypeOf(value) ?? Object.prototype

type Difference = { path: string; actual: unknown; expected: unknown }

const differenceAt = (actual: unknown, expected: unknown, path: string): Difference | undefined => {
  if (Object.is(actual, expected)) return undefined
  const here = { path, actual, expected }
  const [a, b] = [actual, expected]
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return here
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return here
    for (const [i, item] of a.entries()) {
      const found = differenceAt(item, b[i], `${path}[${i}]`)
      if (found) return found
    }
    return undefined
  }
  if (prototypeOf(a) !== prototypeOf(b)) return here
  const definedKeys = (value: object) =>
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([key]) => key)
  const keys = definedKeys(a)
  if (keys.length !== definedKeys(b).length) return here
  for (const key of keys) {
    const found = differenceAt(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
      `${path}.${key}`,
    )
    if (found) return found
  }
  return undefined
}

const assertEqual = (actual: unknown, expected: unknown, what: string): void => {
  const difference = differenceAt(actual, expected, '$')
  if (!difference) return
  const lines = [what, `  expected: ${show(expected)}`, `  received: ${show(actual)}`]
  if (show(difference.actual) === show(difference.expected)) {
    lines.push(
      `  differs at ${difference.path}: expected ${typeOf(difference.expected)}, received ${typeOf(difference.actual)}`,
    )
  }
  throw new Error(lines.join('\n'))
}

const assertRejects = async (
  promise: Promise<unknown>,
  code: KurokoErrorCode,
  what: string,
): Promise<void> => {
  let resolved = false
  try {
    await promise
    resolved = true
  } catch (error) {
    if (!isKurokoError(error) || error.code !== code) {
      const received = isKurokoError(error) ? `KurokoError('${error.code}')` : String(error)
      throw new Error(`${what}\n  expected: KurokoError('${code}')\n  received: ${received}`, {
        cause: error,
      })
    }
  }
  if (resolved) throw new Error(`${what}\n  expected: KurokoError('${code}')\n  received: resolved`)
}

const seqs = (snapshot: RunSnapshot | null) => snapshot?.events.map((e) => e.seq)

/** RunStore の契約を検査するテスト群を、渡された describe / it で登録する。createStore はテストごとに空の store を返すこと */
export function describeRunStoreContract(
  createStore: () => RunStore | Promise<RunStore>,
  options: RunStoreContractOptions,
): void {
  const { describe, it } = options
  const title =
    options.name === undefined ? 'RunStore contract' : `RunStore contract: ${options.name}`

  describe(title, () => {
    it('creates a run and loads it back with its initial events', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      const loaded = await store.load('run-1')
      assertEqual(loaded, createRunSnapshot(), 'load() must return the created snapshot')
      assertEqual(
        RunSnapshotSchema.safeParse(loaded).success,
        true,
        'load() must return a valid RunSnapshot',
      )
    })

    it('returns null for an unknown run', async () => {
      const store = await createStore()
      assertEqual(await store.load('missing'), null, 'load() of an unknown run')
    })

    it('rejects a second create with the same id as version_conflict', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await assertRejects(
        store.create(createRunSnapshot()),
        'version_conflict',
        'create() with an existing id',
      )
    })

    it('rejects a create whose version is not 1 as version_conflict', async () => {
      const store = await createStore()
      await assertRejects(
        store.create(createRunSnapshot({ version: 2 })),
        'version_conflict',
        'create() with version 2',
      )
      assertEqual(await store.load('run-1'), null, 'a rejected create() must not store the run')
    })

    it('saves only when the stored version matches expectedVersion', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await store.save(createRunSnapshot({ version: 2, status: 'drafting' }), {
        expectedVersion: 1,
      })
      const saved = await store.load('run-1')
      assertEqual(
        [saved?.version, saved?.status],
        [2, 'drafting'],
        'version and status after save()',
      )

      await assertRejects(
        store.save(createRunSnapshot({ version: 2, status: 'critiquing' }), { expectedVersion: 1 }),
        'version_conflict',
        'save() with a stale expectedVersion',
      )
      const kept = await store.load('run-1')
      assertEqual(
        [kept?.version, kept?.status],
        [2, 'drafting'],
        'a rejected save() must keep the stored snapshot',
      )
    })

    it('rejects a save whose version is not expectedVersion + 1', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await assertRejects(
        store.save(createRunSnapshot({ version: 3 }), { expectedVersion: 1 }),
        'version_conflict',
        'save() of version 3 over version 1',
      )
    })

    it('rejects a save for a run that was never created', async () => {
      const store = await createStore()
      await assertRejects(
        store.save(createRunSnapshot({ version: 2 }), { expectedVersion: 1 }),
        'version_conflict',
        'save() of an unknown run',
      )
    })

    it('appends events without changing the version', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await store.appendEvent('run-1', event(1))
      await store.appendEvent('run-1', event(2))
      const loaded = await store.load('run-1')
      assertEqual(loaded?.version, 1, 'appendEvent() must not change the version')
      assertEqual(seqs(loaded), [0, 1, 2], 'event seqs after appendEvent()')
    })

    it('ignores snapshot.events on save and keeps the appended events', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await store.appendEvent('run-1', event(1))
      await store.save(createRunSnapshot({ version: 2, events: [] }), { expectedVersion: 1 })
      await store.appendEvent('run-1', event(2))
      assertEqual(
        seqs(await store.load('run-1')),
        [0, 1, 2],
        'save() must not overwrite the appended events',
      )
    })

    it('rejects an event whose seq is not the next one as version_conflict', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      await assertRejects(
        store.appendEvent('run-1', event(0)),
        'version_conflict',
        'appendEvent() of a duplicate seq',
      )
      await assertRejects(
        store.appendEvent('run-1', event(2)),
        'version_conflict',
        'appendEvent() that skips a seq',
      )
      assertEqual(seqs(await store.load('run-1')), [0], 'rejected events must not be appended')
    })

    it('rejects appending to an unknown run', async () => {
      const store = await createStore()
      await assertRejects(
        store.appendEvent('missing', event(0, 'missing')),
        'run_not_found',
        'appendEvent() to an unknown run',
      )
    })

    it('does not share objects with the caller', async () => {
      const store = await createStore()
      const original = createRunSnapshot()
      await store.create(original)
      original.status = 'failed'
      original.events.push(event(9))
      const loaded = await store.load('run-1')
      assertEqual(loaded?.status, 'awaiting_human', 'mutating the created snapshot must not leak')
      assertEqual(loaded?.events.length, 1, 'mutating the created events must not leak')
      loaded?.decisions.push({} as never)
      assertEqual(
        (await store.load('run-1'))?.decisions,
        [],
        'mutating a loaded snapshot must not leak',
      )
    })

    it('lists runs filtered by status and updatedAt', async () => {
      const store = await createStore()
      await store.create(createRunSnapshot())
      const { gate: _gate, ...base } = createRunSnapshot()
      await store.create({
        ...base,
        id: 'run-2',
        status: 'drafting',
        events: base.events.map((e) => ({ ...e, runId: 'run-2' })),
        updatedAt: '2026-12-03T00:00:00.000Z',
      })
      const ids = (runs: RunSnapshot[]) => runs.map((r) => r.id).sort()
      assertEqual(ids(await store.list()), ['run-1', 'run-2'], 'list()')
      assertEqual(
        ids(await store.list({ status: 'drafting' })),
        ['run-2'],
        "list({ status: 'drafting' })",
      )
      assertEqual(
        ids(await store.list({ since: '2026-12-02T00:00:00+09:00' })),
        ['run-2'],
        "list({ since: '2026-12-02T00:00:00+09:00' })",
      )
    })

    it('rejects a since that is not a date-time as invalid_input', async () => {
      const store = await createStore()
      await assertRejects(
        store.list({ since: 'yesterday' }),
        'invalid_input',
        "list({ since: 'yesterday' })",
      )
    })
  })
}
