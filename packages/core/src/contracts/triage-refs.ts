import type { z } from 'zod'
import { checkKnownIds, checkUniqueIds } from './common'

type Identified = { id: string }

export type TriageReferenceTarget = {
  facts: readonly Identified[]
  problems: readonly (Identified & { factIds: readonly string[] })[]
  expectedOutcomes: readonly (Identified & { evidenceIds: readonly string[] })[]
  requestedSolutions: readonly (Identified & { evidenceIds: readonly string[] })[]
  unknowns: readonly Identified[]
}

export const refineTriageReferences = (
  triage: TriageReferenceTarget,
  ctx: z.RefinementCtx,
): void => {
  checkUniqueIds(ctx, triage.facts, ['facts'])
  checkUniqueIds(ctx, triage.problems, ['problems'])
  checkUniqueIds(ctx, triage.expectedOutcomes, ['expectedOutcomes'])
  checkUniqueIds(ctx, triage.requestedSolutions, ['requestedSolutions'])
  checkUniqueIds(ctx, triage.unknowns, ['unknowns'])
  const factIds = new Set(triage.facts.map((fact) => fact.id))
  triage.problems.forEach((problem, i) => {
    checkKnownIds(ctx, problem.factIds, factIds, ['problems', i, 'factIds'], 'fact')
  })
  triage.expectedOutcomes.forEach((outcome, i) => {
    checkKnownIds(ctx, outcome.evidenceIds, factIds, ['expectedOutcomes', i, 'evidenceIds'], 'fact')
  })
  triage.requestedSolutions.forEach((solution, i) => {
    checkKnownIds(
      ctx,
      solution.evidenceIds,
      factIds,
      ['requestedSolutions', i, 'evidenceIds'],
      'fact',
    )
  })
}
