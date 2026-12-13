import { describe, expect, it } from 'vitest'
import { createDefaultRedactor, TriageResult } from '../../../src'
import { runIntake } from '../../../src/agents/intake'
import { normalizeForQuote } from '../../../src/agents/intake/verify'
import { createFakeModel } from '../../../src/testing'
import { feedbackSamples, parseFeedback } from './load-fixtures'

const samples = feedbackSamples()

describe('synthetic feedback samples (stand-in for 10 anonymized real requests)', () => {
  it('has 10 synthetic samples in Japanese and English', () => {
    expect(samples).toHaveLength(10)
    expect(samples.every((s) => s.synthetic)).toBe(true)
    expect(samples.filter((s) => s.tags.includes('ja'))).toHaveLength(7)
    expect(samples.filter((s) => s.tags.includes('en'))).toHaveLength(3)
  })

  it.each(samples.map((s) => [s.id, s] as const))('%s', async (_, s) => {
    const redactor = createDefaultRedactor()
    const model = createFakeModel([{ object: s.modelResponse }])
    const outcome = await runIntake(parseFeedback(s.feedback), { model, redactor })

    expect(outcome.kind).toBe(s.expected.kind)
    if (outcome.kind === 'failed') return
    if (outcome.kind === 'triaged')
      expect(TriageResult.safeParse(outcome.triage).success).toBe(true)

    const seen = normalizeForQuote(await redactor.redact(s.feedback.text))
    const quotes = outcome.triage.facts.flatMap((fact) => fact.evidence.map((e) => e.quote))
    expect(quotes.length).toBe(outcome.triage.facts.length)
    for (const quote of quotes) expect(seen).toContain(normalizeForQuote(quote))
    expect(outcome.meta.discardedFactIds).toEqual([])

    if (outcome.kind === 'insufficient') {
      expect(outcome.triage.unknowns.some((u) => u.blocking)).toBe(true)
    }
    if (s.expected.requestedSolutionQuote) {
      const solutionFactIds = new Set(
        outcome.triage.requestedSolutions.flatMap((r) => r.evidenceIds),
      )
      const solutionQuotes = outcome.triage.facts
        .filter((fact) => solutionFactIds.has(fact.id))
        .flatMap((fact) => fact.evidence.map((e) => e.quote))
      expect(solutionQuotes.join()).toContain(s.expected.requestedSolutionQuote)
      const problemsAndOutcomes = JSON.stringify([
        outcome.triage.problems.map((p) => p.what),
        outcome.triage.expectedOutcomes.map((e) => e.statement),
      ])
      expect(problemsAndOutcomes).not.toContain(s.expected.requestedSolutionQuote)
    }
  })
})
