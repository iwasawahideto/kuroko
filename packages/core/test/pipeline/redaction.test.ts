import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  createReqPmAgent,
  type HumanGate,
  KurokoError,
  type Redactor,
  type ReqPmConfig,
  type RunResult,
  type RunStore,
} from '../../src'
import { inMemoryStore } from '../../src/adapters/memory'
import { REDACTION_LABELS } from '../../src/privacy/redactor'
import { createFakeModel, type FakeModelResponse } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { judgeOutput } from '../eval/helpers'
import { spec } from '../fixtures'
import { noFindings, pmResponseFor, setup } from './helpers'

const s = sample('synthetic-06')
const pii = s.expected.pii ?? []
const labels = Object.values(REDACTION_LABELS)

const responses = (): FakeModelResponse[] => [
  { object: s.modelResponse },
  { object: pmResponseFor(s) },
  noFindings(),
]

const recordingStore = () => {
  const inner = inMemoryStore()
  const writes: unknown[] = []
  const store: RunStore = {
    ...inner,
    create: async (snapshot) => {
      writes.push(structuredClone(snapshot))
      return inner.create(snapshot)
    },
    save: async (snapshot, opts) => {
      writes.push(structuredClone(snapshot))
      return inner.save(snapshot, opts)
    },
    appendEvent: async (runId, event) => {
      writes.push(structuredClone(event))
      return inner.appendEvent(runId, event)
    },
  }
  return { store, writes }
}

const intakeOnly = (): FakeModelResponse[] => [
  { object: s.modelResponse },
  { object: {} },
  { object: {} },
]

const run = async (config: Partial<ReqPmConfig> = {}, script = responses()) => {
  const { store, writes } = recordingStore()
  const gates: HumanGate[] = []
  const { agent, model, logger } = setup(script, {
    store,
    onHumanGate: async (gate) => {
      gates.push(gate)
      return undefined
    },
    ...config,
  })
  const result = await agent.start({ feedback: s.feedback })
  const prompts = model.calls.map(({ schema: _schema, ...call }) => call)
  return { agent, model, result, prompts, writes, logs: logger.entries, gates }
}

const expectAwaiting = (result: RunResult) => {
  expect(result.status).toBe('awaiting_human')
  if (result.status !== 'awaiting_human') throw new Error(JSON.stringify(result))
  return result
}

describe('the default redactor (no redactor in the config)', () => {
  it('masks e-mail, phone, card and address before the model, the RunStore and the logs', async () => {
    const { prompts, writes, logs, gates, result } = await run()
    expectAwaiting(result)
    expect(pii.length).toBeGreaterThanOrEqual(5)
    expect(prompts).toHaveLength(3)

    const outputs = {
      model: JSON.stringify(prompts),
      store: JSON.stringify(writes),
      logs: JSON.stringify(logs),
      gate: JSON.stringify(gates),
    }
    for (const [path, text] of Object.entries(outputs)) {
      for (const value of pii) expect(text, `${path} leaks ${value}`).not.toContain(value)
    }
    for (const label of labels) expect(prompts[0]?.prompt).toContain(label)
    expect(outputs.store).toContain('カード [CARD] に二重で課金されているようです。')
  })

  it('verifies the quotes against the redacted text, so no fact is discarded', async () => {
    const { agent, result } = await run()
    const stored = await agent.getRun(expectAwaiting(result).runId)
    expect(stored.triage?.facts.map((fact) => fact.id)).toEqual(['F1', 'F2', 'F3'])
    expect(
      stored.events.find((e) => e.type === 'stage_completed' && e.payload.stage === 'intake')
        ?.payload.discardedFactIds,
    ).toEqual([])
    expect(result.status === 'awaiting_human' && result.gate.kind).toBe('risk')
  })

  it('drops a quote that carries the raw PII, so it never reaches the RunStore', async () => {
    const card = '4111 1111 1111 1111'
    const response = structuredClone(s.modelResponse) as {
      facts: { evidence: { quote: string }[] }[]
    }
    const quote = response.facts[1]?.evidence[0]
    if (!quote) throw new Error('fixture')
    quote.quote = `カード ${card} に二重で課金されているようです。`
    const script = (): FakeModelResponse[] => [{ object: response }, { object: {} }, { object: {} }]

    const masked = await run({}, script())
    expect(JSON.stringify(masked.writes)).not.toContain(card)
    const plain = await run({ redactor: false }, script())
    expect(JSON.stringify(plain.writes)).toContain(card)
  })

  it('masks the answer and the comment of a human decision before the PM', async () => {
    const { agent, model, result } = await run({}, [
      ...responses(),
      { object: pmResponseFor(s) },
      noFindings(),
    ])
    const calls = model.calls.length
    await agent.resume({
      runId: result.runId,
      gateId: expectAwaiting(result).gate.id,
      decision: {
        type: 'choose',
        optionId: 'revise',
        comment: '連絡先は taro@example.com か 090-0000-0000 です',
      },
    })
    const pm = model.calls[calls]?.prompt ?? ''
    expect(pm).toContain('連絡先は [EMAIL] か [PHONE] です')
    expect(pm).not.toContain('taro@example.com')
    expect(pm).not.toContain('090-0000-0000')
  })
})

describe('redactor: false', () => {
  it('turns redaction off and sends the text as it is', async () => {
    const { prompts } = await run({ redactor: false }, intakeOnly())
    for (const value of pii) expect(prompts[0]?.prompt).toContain(value)
    for (const label of labels) expect(prompts[0]?.prompt).not.toContain(label)
  })

  it('is accepted by the config type and validation, while other non-redactors are not', () => {
    expectTypeOf<ReqPmConfig['redactor']>().toEqualTypeOf<Redactor | false | undefined>()
    const { store } = recordingStore()
    const model = createFakeModel([])
    expect(() => createReqPmAgent({ model, store, redactor: false })).not.toThrow()
    for (const redactor of [true, null, {}, { redact: 'x' }]) {
      expect(() =>
        createReqPmAgent({ model, store, redactor: redactor as unknown as Redactor }),
      ).toThrow(KurokoError)
    }
  })
})

describe('a custom redactor', () => {
  it('replaces the default one instead of running on top of it', async () => {
    const { prompts } = await run(
      { redactor: { redact: async (text) => text.replace('山田花子', '[NAME]') } },
      intakeOnly(),
    )
    expect(prompts[0]?.prompt).toContain('[NAME]')
    for (const value of pii) expect(prompts[0]?.prompt).toContain(value)
  })
})

describe('agent.score()', () => {
  it('redacts the feedback by default and not with redactor: false', async () => {
    const judged = async (config: Partial<ReqPmConfig>) => {
      const { agent, model } = setup([{ object: judgeOutput() }], config)
      await agent.score(spec(), s.feedback)
      return model.calls[0]?.prompt ?? ''
    }
    const masked = await judged({})
    for (const value of pii) expect(masked).not.toContain(value)
    expect(await judged({ redactor: false })).toContain(pii[0])
  })
})
