import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  createReqPmAgent,
  deferHumanGates,
  defineRubric,
  KurokoError,
  type ModelPort,
  type ReqPmAgent,
  type ReqPmConfig,
  type RunStore,
} from '../src'
import { dispatchHumanGate, type HumanGateOutcome } from '../src/pipeline/runner'
import { humanGate, rubricInit, spec } from './fixtures'

const model: ModelPort = {
  generateObject: async () => {
    throw new Error('model must not be called')
  },
}

const store: RunStore = {
  create: async () => {},
  load: async () => null,
  save: async () => {},
  appendEvent: async () => {},
  list: async () => [],
}

const expectKurokoError = async (promise: Promise<unknown>, code: KurokoError['code']) => {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(KurokoError)
  expect((error as KurokoError).code).toBe(code)
}

const expectConfigError = (config: unknown) => {
  expect(() => createReqPmAgent(config as ReqPmConfig)).toThrow(KurokoError)
  try {
    createReqPmAgent(config as ReqPmConfig)
  } catch (error) {
    expect((error as KurokoError).code).toBe('invalid_config')
  }
}

describe('createReqPmAgent', () => {
  it('accepts the minimal config { model, store }', () => {
    const agent = createReqPmAgent({ model, store })
    expectTypeOf(agent).toEqualTypeOf<ReqPmAgent>()
    expectTypeOf<ReqPmConfig['onHumanGate']>().toBeNullable()
  })

  it('accepts every optional port', () => {
    const noop = () => {}
    expect(() =>
      createReqPmAgent({
        model,
        store,
        rubric: defineRubric(rubricInit()),
        onHumanGate: async () => ({ type: 'reject', reason: 'r' }),
        exporter: { export: async () => ({ refs: [] }) },
        redactor: { redact: async (text) => text },
        logger: { debug: noop, info: noop, warn: noop, error: noop },
        clock: { now: () => new Date(0) },
        idGenerator: { next: () => 'id' },
        judgeModel: model,
        ticketSearch: { search: async () => [] },
        codeResearch: { research: async () => [] },
        maxHumanGates: 5,
        gateTimeout: { afterMs: 60_000, defaultOnTimeout: 'recommended' },
      }),
    ).not.toThrow()
  })

  it('throws immediately when model or store is missing', () => {
    expectConfigError(undefined)
    expectConfigError({ store })
    expectConfigError({ model })
    expectConfigError({ model: {}, store })
    expectConfigError({ model, store: { ...store, save: undefined } })
  })

  it('throws on malformed optional settings', () => {
    expectConfigError({ model, store, onHumanGate: 'auto' })
    expectConfigError({ model, store, logger: { info: () => {} } })
    expectConfigError({ model, store, ticketSearch: {} })
    expectConfigError({ model, store, codeResearch: {} })
    expectConfigError({ model, store, maxHumanGates: 0 })
    expectConfigError({ model, store, maxHumanGates: 1.5 })
    expectConfigError({ model, store, gateTimeout: { afterMs: 0 } })
    expectConfigError({ model, store, gateTimeout: { afterMs: 1000, defaultOnTimeout: 'approve' } })
    expectConfigError({ model, store, gateTimeout: 'soon' })
    expectConfigError({ model, store, rubric: { ...rubricInit(), dimensions: [] } })
  })

  it('validate() returns SpecIssue[] for an invalid spec', () => {
    const agent = createReqPmAgent({ model, store })
    expect(agent.validate(spec())).toEqual({ ok: true, spec: spec() })
    const result = agent.validate({
      ...spec(),
      openQuestions: [{ id: 'Q', question: 'q', blocking: true }],
    })
    expect(result).toEqual({
      ok: false,
      issues: [expect.objectContaining({ code: 'OPEN_BLOCKING', severity: 'error' })],
    })
  })
})

describe('human gate without onHumanGate', () => {
  const ctx = { runId: 'run-1' }

  it('fails with no_human_gate_handler instead of auto-approving', async () => {
    await expect(dispatchHumanGate(undefined, humanGate(), ctx)).resolves.toEqual({
      type: 'failed',
      reason: 'no_human_gate_handler',
    })
  })

  it('has no auto-approved outcome at the type level', () => {
    expectTypeOf<HumanGateOutcome['type']>().toEqualTypeOf<'decided' | 'deferred' | 'failed'>()
    expectTypeOf<
      Extract<HumanGateOutcome, { type: 'failed' }>['reason']
    >().toEqualTypeOf<'no_human_gate_handler'>()
  })

  it('uses the handler decision when provided', async () => {
    const handler = vi.fn(async () => ({ type: 'choose', optionId: 'A' }) as const)
    await expect(dispatchHumanGate(handler, humanGate(), ctx)).resolves.toEqual({
      type: 'decided',
      decision: { schemaVersion: '1', type: 'choose', optionId: 'A' },
    })
    expect(handler).toHaveBeenCalledWith(humanGate(), ctx)
  })

  it('rejects an invalid decision from the handler', async () => {
    const handler = async () => ({ type: 'approve' }) as never
    await expectKurokoError(dispatchHumanGate(handler, humanGate(), ctx), 'invalid_human_decision')
  })

  it('rejects a choice of an option the gate does not have', async () => {
    const handler = async () => ({ type: 'choose', optionId: 'Z' }) as const
    await expectKurokoError(dispatchHumanGate(handler, humanGate(), ctx), 'invalid_human_decision')
  })

  it('rejects a choice of an option that needs a comment without one', async () => {
    const gate = humanGate()
    const needsComment = {
      ...gate,
      options: gate.options.map((o) => (o.id === 'B' ? { ...o, input: 'required' as const } : o)),
    }
    const handler = async () => ({ type: 'choose', optionId: 'B', comment: ' ' }) as const
    await expectKurokoError(dispatchHumanGate(handler, needsComment, ctx), 'invalid_human_decision')
  })

  it('defers every gate with deferHumanGates()', async () => {
    await expect(dispatchHumanGate(deferHumanGates(), humanGate(), ctx)).resolves.toEqual({
      type: 'deferred',
    })
  })
})

describe('defineRubric', () => {
  it('returns a rubric with defaults', () => {
    const rubric = defineRubric(rubricInit())
    expect(rubric).toMatchObject({ schemaVersion: '1', passThreshold: 0.8, minDimensionScore: 2 })
  })

  it('throws invalid_rubric when weights do not sum to 1.0 ± 0.001', () => {
    const init = rubricInit()
    const [first, ...rest] = init.dimensions
    if (!first) throw new Error('fixture')
    const call = () => defineRubric({ ...init, dimensions: [{ ...first, weight: 0.5 }, ...rest] })
    expect(call).toThrow(KurokoError)
    expect(call).toThrow(/dimensions: Dimension weights must sum to 1.0/)
  })
})
