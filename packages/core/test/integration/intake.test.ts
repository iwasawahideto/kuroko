import { createAnthropic } from '@ai-sdk/anthropic'
import { describe, expect, it } from 'vitest'
import { createDefaultRedactor, type ModelPort, TriageResult } from '../../src'
import { createAiSdkModel } from '../../src/adapters/ai-sdk'
import { runIntake } from '../../src/agents/intake'
import { normalizeForQuote } from '../../src/agents/intake/verify'
import { parseFeedback, sample } from '../agents/intake/load-fixtures'
import { createFakeLogger } from '../helpers'

const apiKey = process.env.ANTHROPIC_API_KEY
const modelId = process.env.KUROKO_INTEGRATION_MODEL ?? 'claude-haiku-5-5'

const recording = (inner: ModelPort) => {
  const prompts: string[] = []
  const port: ModelPort = {
    generateObject: (args) => {
      prompts.push(args.system, args.prompt)
      return inner.generateObject(args)
    },
  }
  return { port, prompts }
}

describe.skipIf(!apiKey)(`Intake with a real model (${modelId})`, () => {
  const model = () =>
    createAiSdkModel({
      model: createAnthropic({ apiKey: apiKey ?? '' })(modelId),
      providerOptions: {
        anthropic: { thinking: { type: 'disabled' }, structuredOutputMode: 'outputFormat' },
      },
    })

  const run = async (id: string) => {
    const s = sample(id)
    const redactor = createDefaultRedactor()
    const { port, prompts } = recording(model())
    const logger = createFakeLogger()
    const outcome = await runIntake(parseFeedback(s.feedback), { model: port, redactor, logger })
    if (outcome.kind === 'failed') throw new Error(`${outcome.reason}: ${outcome.detail}`)
    const seen = normalizeForQuote(await redactor.redact(s.feedback.text))
    for (const fact of outcome.triage.facts) {
      for (const { quote } of fact.evidence) expect(seen).toContain(normalizeForQuote(quote))
    }
    return { s, outcome, prompts, logger }
  }

  it('structures a bug report into a valid TriageResult', async () => {
    const { outcome } = await run('synthetic-01')
    expect(outcome.kind).toBe('triaged')
    if (outcome.kind === 'triaged')
      expect(TriageResult.safeParse(outcome.triage).success).toBe(true)
  })

  it('keeps a customer-proposed button in requestedSolutions', async () => {
    const { outcome } = await run('synthetic-03')
    expect(outcome.triage.requestedSolutions.length).toBeGreaterThan(0)
    const problemsAndOutcomes = JSON.stringify([
      outcome.triage.problems.map((p) => p.what),
      outcome.triage.expectedOutcomes.map((e) => e.statement),
    ])
    expect(problemsAndOutcomes).not.toContain('ボタン')
  })

  it('asks a blocking question for "なんか使いにくい"', async () => {
    const { outcome } = await run('synthetic-04')
    expect(outcome.triage.unknowns.some((u) => u.blocking)).toBe(true)
  })

  it('handles about 2000 characters of Japanese', async () => {
    const { outcome } = await run('synthetic-05')
    expect(outcome.triage.facts.length).toBeGreaterThan(0)
  })

  it('never sends or logs the PII in the feedback', async () => {
    const { s, outcome, prompts, logger } = await run('synthetic-06')
    const sent = prompts.join('\n')
    const logs = JSON.stringify(logger.entries)
    for (const value of s.expected.pii ?? []) {
      expect(sent).not.toContain(value)
      expect(logs).not.toContain(value)
      expect(JSON.stringify(outcome)).not.toContain(value)
    }
  })
})
