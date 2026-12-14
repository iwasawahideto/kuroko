import { describe, expect, it } from 'vitest'
import { isKurokoError, KurokoError, RunSnapshot, type RunStore } from '../../src'
import { inMemoryStore } from '../../src/adapters/memory'
import {
  createRunSnapshot,
  describeRunStoreContract,
  type RunStoreContractOptions,
} from '../../src/testing'

type Registered = { title: string; name: string; run: () => Promise<void> }

const collect = (createStore: () => RunStore | Promise<RunStore>, name?: string): Registered[] => {
  const registered: Registered[] = []
  let title = ''
  const options: RunStoreContractOptions = {
    describe: (suite, body) => {
      title = suite
      body()
    },
    it: (test, run) => {
      registered.push({ title, name: test, run })
    },
    ...(name !== undefined && { name }),
  }
  describeRunStoreContract(createStore, options)
  return registered
}

const failures = async (createStore: () => RunStore): Promise<Record<string, string>> => {
  const failed: Record<string, string> = {}
  for (const test of collect(createStore)) {
    await test.run().catch((error: unknown) => {
      failed[test.name] = error instanceof Error ? error.message : String(error)
    })
  }
  return failed
}

const broken = (patch: (base: RunStore) => Partial<RunStore>) => () => {
  const base = inMemoryStore()
  return { ...base, ...patch(base) }
}

describe('createRunSnapshot', () => {
  it('returns a valid snapshot of run-1 at version 1 and applies the patch', () => {
    expect(RunSnapshot.safeParse(createRunSnapshot()).success).toBe(true)
    expect(createRunSnapshot()).toMatchObject({ id: 'run-1', version: 1, status: 'awaiting_human' })
    expect(createRunSnapshot().events.map((e) => e.seq)).toEqual([0])
    expect(createRunSnapshot({ id: 'run-2', version: 2 })).toMatchObject({
      id: 'run-2',
      version: 2,
    })
  })

  it('includes a triage so that nested and optional fields go through the store', () => {
    expect(createRunSnapshot().triage?.facts[0]?.evidence[0]).toEqual({
      quote: 'CSVをダウンロードしてExcelで開くと日本語が文字化けします',
      offset: 0,
    })
  })

  it('returns a fresh object on every call', () => {
    const first = createRunSnapshot()
    first.events.push(first.events[0] as never)
    expect(createRunSnapshot().events).toHaveLength(1)
  })
})

describe('describeRunStoreContract', () => {
  it('registers the contract as one suite with the given test runner', () => {
    const named = collect(inMemoryStore, 'probe')
    expect(named.length).toBeGreaterThanOrEqual(14)
    expect(new Set(named.map((test) => test.title))).toEqual(new Set(['RunStore contract: probe']))
    expect(new Set(collect(inMemoryStore).map((test) => test.title))).toEqual(
      new Set(['RunStore contract']),
    )
  })

  it('passes for inMemoryStore, from a sync or an async factory', async () => {
    await expect(failures(inMemoryStore)).resolves.toEqual({})
    for (const test of collect(async () => inMemoryStore())) await test.run()
  })

  it('passes for a store that validates every snapshot on the way in', async () => {
    const failed = await failures(
      broken((base) => ({
        create: (snapshot) => base.create(RunSnapshot.parse(snapshot)),
        save: (snapshot, options) => base.save(RunSnapshot.parse(snapshot), options),
      })),
    )
    expect(failed).toEqual({})
  })

  it('does not depend on the order of list()', async () => {
    const failed = await failures(
      broken((base) => ({ list: async (filter) => (await base.list(filter)).reverse() })),
    )
    expect(failed).toEqual({})
  })

  it('creates a fresh store for every test', async () => {
    let created = 0
    const tests = collect(() => {
      created += 1
      return inMemoryStore()
    })
    for (const test of tests) await test.run()
    expect(created).toBe(tests.length)
  })

  it('fails a store that returns undefined for an unknown run', async () => {
    const failed = await failures(
      broken((base) => ({
        load: async (runId) => (await base.load(runId)) ?? (undefined as never),
      })),
    )
    expect(Object.keys(failed)).toEqual([
      'returns null for an unknown run',
      'rejects a create whose version is not 1 as version_conflict',
    ])
    expect(failed['returns null for an unknown run']).toContain('expected: null')
  })

  it('fails a store whose load loses a nested field', async () => {
    const failed = await failures(
      broken((base) => ({
        load: async (runId) => {
          const loaded = await base.load(runId)
          if (!loaded) return loaded
          const { id: _id, ...source } = loaded.input.source
          return { ...loaded, input: { ...loaded.input, source } }
        },
      })),
    )
    expect(failed).toEqual({
      'creates a run and loads it back with its initial events': expect.stringContaining(
        'load() must return the created snapshot',
      ),
    })
  })

  it('names the type when the values look the same in JSON', async () => {
    const failed = await failures(
      broken((base) => ({
        load: async (runId) => {
          const loaded = await base.load(runId)
          return loaded && { ...loaded, createdAt: new Date(loaded.createdAt) as never }
        },
      })),
    )
    expect(failed).toEqual({
      'creates a run and loads it back with its initial events': expect.stringContaining(
        'differs at $.createdAt: expected string, received Date',
      ),
    })
  })

  it('fails a store that rejects with the wrong error code and keeps the error as the cause', async () => {
    const duplicate = new KurokoError('invalid_input', 'duplicate')
    const createStore = broken((base) => ({
      create: async (snapshot) => {
        if (await base.load(snapshot.id)) throw duplicate
        await base.create(snapshot)
      },
    }))
    const failed = await failures(createStore)
    const name = 'rejects a second create with the same id as version_conflict'
    expect(failed).toEqual({
      [name]: expect.stringContaining(
        "expected: KurokoError('version_conflict')\n  received: KurokoError('invalid_input')",
      ),
    })
    const test = collect(createStore).find((registered) => registered.name === name)
    await expect(test?.run()).rejects.toHaveProperty('cause', duplicate)
  })

  it('fails a store that accepts an event out of sequence', async () => {
    const failed = await failures(
      broken((base) => ({
        appendEvent: async (runId, event) => {
          await base.appendEvent(runId, event).catch((error: unknown) => {
            if (!isKurokoError(error) || error.code !== 'version_conflict') throw error
          })
        },
      })),
    )
    expect(failed).toEqual({
      'rejects an event whose seq is not the next one as version_conflict':
        expect.stringContaining('received: resolved'),
    })
  })

  it('fails a store that ignores the list filter', async () => {
    const failed = await failures(broken((base) => ({ list: () => base.list() })))
    expect(failed).toEqual({
      'lists runs filtered by status and updatedAt': expect.stringContaining(
        'expected: ["run-2"]\n  received: ["run-1","run-2"]',
      ),
      'rejects a since that is not a date-time as invalid_input':
        expect.stringContaining('received: resolved'),
    })
  })
})
