import type { Fact, Unknown } from '../../contracts'
import type { IntakeModelFact, IntakeModelOutput } from './schema'

export const normalizeForQuote = (text: string): string =>
  text.normalize('NFKC').replace(/\s+/g, '')

export const verifyFacts = (
  facts: readonly IntakeModelFact[],
  sourceText: string,
): { kept: Fact[]; discarded: IntakeModelFact[] } => {
  const normalizedSource = normalizeForQuote(sourceText)
  const kept: Fact[] = []
  const discarded: IntakeModelFact[] = []
  for (const fact of facts) {
    const verified = fact.evidence.every((evidence) => {
      const quote = normalizeForQuote(evidence.quote)
      return quote.length > 0 && normalizedSource.includes(quote)
    })
    if (!verified) {
      discarded.push(fact)
      continue
    }
    kept.push({
      ...fact,
      evidence: fact.evidence.map(({ quote }) => {
        const offset = sourceText.indexOf(quote)
        return offset >= 0 ? { quote, offset } : { quote }
      }),
    })
  }
  return { kept, discarded }
}

export const pruneReferences = (
  output: IntakeModelOutput,
  keptFactIds: ReadonlySet<string>,
): Pick<IntakeModelOutput, 'problems' | 'expectedOutcomes' | 'requestedSolutions'> => {
  const keep = (ids: readonly string[]) => ids.filter((id) => keptFactIds.has(id))
  return {
    problems: output.problems
      .map((problem) => ({ ...problem, factIds: keep(problem.factIds) }))
      .filter((problem) => problem.factIds.length > 0),
    expectedOutcomes: output.expectedOutcomes
      .map((outcome) => ({ ...outcome, evidenceIds: keep(outcome.evidenceIds) }))
      .filter((outcome) => outcome.evidenceIds.length > 0),
    requestedSolutions: output.requestedSolutions
      .map((solution) => ({ ...solution, evidenceIds: keep(solution.evidenceIds) }))
      .filter((solution) => solution.evidenceIds.length > 0),
  }
}

export const nextUnknownId = (unknowns: readonly Pick<Unknown, 'id'>[]): string => {
  const max = unknowns.reduce(
    (current, { id }) => Math.max(current, Number(/^U(\d+)$/.exec(id)?.[1] ?? 0)),
    0,
  )
  return `U${max + 1}`
}
