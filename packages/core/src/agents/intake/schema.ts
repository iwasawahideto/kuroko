import { z } from 'zod'
import { Evidence, ExpectedOutcome, Fact, Problem, TriageResultBase } from '../../contracts'
import { refineTriageReferences } from '../../contracts/triage-refs'

const relaxedLists = {
  facts: z.array(Fact),
  problems: z.array(Problem),
  expectedOutcomes: z.array(ExpectedOutcome),
}

export const IntakeModelFact = Fact.extend({
  evidence: z.array(Evidence.pick({ quote: true })).min(1),
})
export type IntakeModelFact = z.infer<typeof IntakeModelFact>

export const IntakeModelOutput = TriageResultBase.omit({ schemaVersion: true })
  .extend({ ...relaxedLists, facts: z.array(IntakeModelFact) })
  .superRefine(refineTriageReferences)
export type IntakeModelOutput = z.infer<typeof IntakeModelOutput>

export const IncompleteTriage =
  TriageResultBase.extend(relaxedLists).superRefine(refineTriageReferences)
export type IncompleteTriage = z.infer<typeof IncompleteTriage>
