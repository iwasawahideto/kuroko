import { z } from 'zod'
import { Resolution, SpecBase } from '../../contracts'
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

const pmOutputShape = SpecBody.extend({
  requestedSolutionDecisions: z.array(RequestedSolutionDecision).default([]),
})

export const PmModelOutput = pmOutputShape.superRefine(refineSpecReferences)
export type PmModelOutput = z.infer<typeof PmModelOutput>

export const PmResolvingOutput = pmOutputShape
  .extend({ resolution: Resolution.optional() })
  .superRefine(refineSpecReferences)
