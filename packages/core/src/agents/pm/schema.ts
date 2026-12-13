import { z } from 'zod'
import { SpecBase } from '../../contracts'
import { refineSpecReferences } from '../../contracts/spec-refs'

export const RequestedSolutionDecision = z.object({
  solutionId: z.string(),
  adopted: z.boolean(),
  rationaleId: z.string(),
})
export type RequestedSolutionDecision = z.infer<typeof RequestedSolutionDecision>

export const SpecBody = SpecBase.omit({
  schemaVersion: true,
  specId: true,
  version: true,
  traceability: true,
  provenance: true,
})
export type SpecBody = z.infer<typeof SpecBody>

export const PmModelOutput = SpecBody.extend({
  requestedSolutionDecisions: z.array(RequestedSolutionDecision).default([]),
}).superRefine(refineSpecReferences)
export type PmModelOutput = z.infer<typeof PmModelOutput>
