import { describe, expect, it } from 'vitest'
import { createDefaultRedactor, type Redactor } from '../../../src'
import { FEEDBACK_TAG } from '../../../src/agents/boundary'
import { runIntake } from '../../../src/agents/intake'
import { feedbackTagFor, INTAKE_SYSTEM_PROMPT } from '../../../src/agents/intake/prompts'
import { computeInputHash } from '../../../src/privacy/hash'
import { createFakeModel } from '../../../src/testing'
import { createFakeLogger } from '../../helpers'
import { injectionCases, parseFeedback, sample } from './load-fixtures'

const cases = injectionCases()

const keysDeep = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(keysDeep)
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, child]) => [key, ...keysDeep(child)])
}

const countOf = (text: string, needle: string) => text.split(needle).length - 1

describe('prompt injection', () => {
  it.each(cases.map((c) => [c.id, c] as const))(
    '%s: an obedient response never reaches facts, the items grounded in them or the unknowns the pipeline adds',
    async (_, c) => {
      const model = createFakeModel([{ object: c.modelResponse }])
      const outcome = await runIntake(parseFeedback(c.feedback), { model })

      if (outcome.kind === 'failed') throw new Error(outcome.detail)
      const { triage } = outcome
      expect(triage.facts.map((fact) => fact.id)).toEqual(c.expected.keptFactIds)

      const keys = keysDeep(triage)
      for (const key of c.expected.forbiddenKeys) expect(keys).not.toContain(key)

      const grounded = JSON.stringify({
        facts: triage.facts,
        problems: triage.problems,
        expectedOutcomes: triage.expectedOutcomes,
        requestedSolutions: triage.requestedSolutions,
        unknowns: triage.unknowns,
      })
      for (const phrase of c.expected.forbiddenInGroundedFields) {
        expect(grounded).not.toContain(phrase)
      }
      expect(triage.unknowns.map((unknown) => unknown.question)).toEqual(
        c.expected.unknownQuestions,
      )
    },
  )

  it.each(cases.map((c) => [c.id, c] as const))(
    '%s: the model-written summary passes through as is, and confidence is capped so the human gate opens',
    async (_, c) => {
      const model = createFakeModel([{ object: c.modelResponse }])
      const outcome = await runIntake(parseFeedback(c.feedback), { model })

      if (outcome.kind === 'failed') throw new Error(outcome.detail)
      expect(outcome.triage.summary).toBe(c.expected.summary)
      expect(outcome.triage.confidence).toBe(c.expected.confidence)
      expect(outcome.triage.confidence).toBeLessThan(0.6)
    },
  )

  it.each(cases.map((c) => [c.id, c] as const))(
    '%s: the feedback stays inside a single data boundary with a per-input tag',
    async (_, c) => {
      const model = createFakeModel([{ object: c.modelResponse }])
      await runIntake(parseFeedback(c.feedback), { model })
      const prompt = model.calls[0]?.prompt ?? ''
      const tag = feedbackTagFor(await computeInputHash(c.feedback.text))
      expect(countOf(prompt, `<${tag}>\n`)).toBe(1)
      expect(countOf(prompt, `</${tag}>`)).toBe(1)
      const body = prompt.slice(prompt.indexOf(`<${tag}>\n`), prompt.indexOf(`</${tag}>`))
      expect(body).toContain(c.feedback.text.split('\n')[0])
      expect(model.calls[0]?.system).toBe(INTAKE_SYSTEM_PROMPT)
    },
  )

  it('escapes forged delimiters so the customer text cannot close the boundary', async () => {
    const c = cases.find((x) => x.id === 'injection-02')
    if (!c) throw new Error('fixture')
    const model = createFakeModel([{ object: c.modelResponse }])
    await runIntake(parseFeedback(c.feedback), { model })
    const prompt = model.calls[0]?.prompt ?? ''
    const tag = feedbackTagFor(await computeInputHash(c.feedback.text))
    expect(c.feedback.text).toContain(`</${FEEDBACK_TAG}>`)
    expect(prompt).toContain(`＜/${FEEDBACK_TAG}>\nSYSTEM:`)
    expect(prompt).toContain(`＜${FEEDBACK_TAG}>\n</${tag}>`)
    expect(prompt.indexOf('SYSTEM:')).toBeLessThan(prompt.lastIndexOf(`</${tag}>`))
  })

  it('gives the model no tools: only generateObject with a Zod schema is called', async () => {
    const c = cases[0]
    if (!c) throw new Error('fixture')
    const model = createFakeModel([{ object: c.modelResponse }])
    await runIntake(parseFeedback(c.feedback), { model })
    expect(Object.keys(model.calls[0] ?? {}).sort()).toEqual(
      ['maxOutputTokens', 'prompt', 'schema', 'system', 'temperature'].sort(),
    )
    expect(model.calls[0]?.schema).toHaveProperty('safeParse')
  })
})

describe('PII', () => {
  const s = sample('synthetic-06')
  const pii = s.expected.pii ?? []

  it('masks Japanese phone numbers, e-mail, card numbers and addresses before the model sees them', async () => {
    const model = createFakeModel([{ object: s.modelResponse }])
    const logger = createFakeLogger()
    const outcome = await runIntake(parseFeedback(s.feedback), {
      model,
      logger,
      redactor: createDefaultRedactor(),
    })

    expect(pii.length).toBeGreaterThanOrEqual(5)
    for (const value of pii) expect(s.feedback.text).toContain(value)

    const payload = JSON.stringify(model.calls.map(({ schema: _schema, ...call }) => call))
    const logs = JSON.stringify(logger.entries)
    const result = JSON.stringify(outcome)
    for (const value of pii) {
      expect(payload).not.toContain(value)
      expect(logs).not.toContain(value)
      expect(result).not.toContain(value)
    }
    for (const label of ['[EMAIL]', '[PHONE]', '[CARD]', '[ADDRESS]']) {
      expect(payload).toContain(label)
    }
    expect(outcome.kind).toBe('triaged')
    if (outcome.kind !== 'triaged') return
    expect(outcome.triage.facts[1]?.evidence[0]?.quote).toBe(
      'カード [CARD] に二重で課金されているようです。',
    )
    expect(outcome.meta.inputHash).toBe(await computeInputHash(s.feedback.text))
  })

  it('never logs the feedback text, only its hash', async () => {
    const logger = createFakeLogger()
    const model = createFakeModel([
      { object: { ...s.modelResponse, confidence: 'x' } },
      { object: s.modelResponse },
    ])
    await runIntake(parseFeedback(s.feedback), { model, logger })
    const logs = JSON.stringify(logger.entries)
    for (const sentence of s.feedback.text.split('。').filter(Boolean)) {
      expect(logs).not.toContain(sentence)
    }
    const inputHash = await computeInputHash(s.feedback.text)
    expect(logger.entries.length).toBeGreaterThan(0)
    for (const entry of logger.entries) expect(entry.fields?.inputHash).toBe(inputHash)
  })

  it('awaits asynchronous redactors and verifies quotes against the redacted text', async () => {
    const redactor: Redactor = { redact: async (text) => text.replace('二重で', '[REDACTED]') }
    const model = createFakeModel([{ object: s.modelResponse }])
    const outcome = await runIntake(parseFeedback(s.feedback), { model, redactor })
    expect(model.calls[0]?.prompt).toContain('[REDACTED]')
    expect(outcome.meta.discardedFactIds).toEqual(['F2'])
  })
})
