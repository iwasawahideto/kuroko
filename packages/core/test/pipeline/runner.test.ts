import { describe, expect, it, vi } from 'vitest'
import { inMemoryStore } from '../../src/adapters/memory'
import { createRunner } from '../../src/pipeline/runner'
import { createFakeModel, type FakeModelResponse } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { createFakeClock } from '../helpers'
import { createIds, noFindings, pmResponseFor } from './helpers'

const validation = vi.hoisted(() => ({ fail: false }))

vi.mock('../../src/lint/validate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lint/validate')>()
  return {
    ...actual,
    validateSpec: (...args: Parameters<typeof actual.validateSpec>) =>
      validation.fail
        ? {
            ok: false,
            issues: [{ code: 'OPEN_BLOCKING', severity: 'error', message: 'm', path: [] }],
          }
        : actual.validateSpec(...args),
  }
})

const csv = () => sample('synthetic-01')

const runner = (
  responses: FakeModelResponse[],
  options: { maxHumanGates?: number; onHumanGate?: () => Promise<undefined> } = {},
) => {
  const model = createFakeModel(responses)
  const store = inMemoryStore()
  return {
    store,
    runner: createRunner({
      model,
      criticModel: model,
      store,
      clock: createFakeClock(),
      idGenerator: createIds(),
      maxHumanGates: options.maxHumanGates ?? 3,
      ...(options.onHumanGate && { onHumanGate: options.onHumanGate }),
    }),
  }
}

describe('createRunner', () => {
  it('fails with gate_budget_exceeded instead of opening a gate past the budget', async () => {
    const onHumanGate = vi.fn(async () => undefined)
    const { runner: r, store } = runner(
      [
        { object: csv().modelResponse },
        { object: pmResponseFor(csv(), { inferredAssumption: true }) },
        noFindings(),
      ],
      { maxHumanGates: 0, onHumanGate },
    )
    const result = await r.start({ feedback: csv().feedback })
    expect(result).toMatchObject({ status: 'failed', reason: 'gate_budget_exceeded' })
    expect(onHumanGate).not.toHaveBeenCalled()
    const run = await store.load(result.runId)
    expect(run?.gate).toBeUndefined()
    expect(run?.events.map((e) => e.type)).not.toContain('gate_opened')
  })

  it('fails with invalid_model_output when the spec fails validation at finalize', async () => {
    validation.fail = true
    try {
      const { runner: r, store } = runner([
        { object: csv().modelResponse },
        { object: pmResponseFor(csv()) },
        noFindings(),
      ])
      const result = await r.start({ feedback: csv().feedback })
      expect(result).toMatchObject({
        status: 'failed',
        reason: 'invalid_model_output',
        detail: 'the spec failed validation: OPEN_BLOCKING',
      })
      const run = await store.load(result.runId)
      expect(run?.spec).toBeUndefined()
      expect(run?.events.map((e) => e.type).slice(-1)).toEqual(['run_failed'])
    } finally {
      validation.fail = false
    }
  })
})
