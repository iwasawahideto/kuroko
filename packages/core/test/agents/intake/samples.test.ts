import { describe, expect, it } from 'vitest'
import { runIntake } from '../../../src/agents/intake'
import { createFakeModel } from '../../../src/testing'
import { feedbackSamples, parseFeedback } from './load-fixtures'

const withRequestedSolution = feedbackSamples().filter((s) => s.expected.requestedSolutionQuote)

describe('requested solutions in the synthetic samples', () => {
  it.each(withRequestedSolution.map((s) => [s.id, s] as const))(
    '%s: keeps the customer-proposed means in requestedSolutions, not in problems or expected outcomes',
    async (_, s) => {
      const quote = s.expected.requestedSolutionQuote ?? ''
      const model = createFakeModel([{ object: s.modelResponse }])
      const outcome = await runIntake(parseFeedback(s.feedback), { model })
      if (outcome.kind === 'failed') throw new Error(outcome.detail)

      const solutionFactIds = new Set(
        outcome.triage.requestedSolutions.flatMap((r) => r.evidenceIds),
      )
      const solutionQuotes = outcome.triage.facts
        .filter((fact) => solutionFactIds.has(fact.id))
        .flatMap((fact) => fact.evidence.map((e) => e.quote))
      expect(solutionQuotes.join()).toContain(quote)
      const problemsAndOutcomes = JSON.stringify([
        outcome.triage.problems.map((p) => p.what),
        outcome.triage.expectedOutcomes.map((e) => e.statement),
      ])
      expect(problemsAndOutcomes).not.toContain(quote)
    },
  )
})
