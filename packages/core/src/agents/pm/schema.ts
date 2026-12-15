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

const withoutTickets = pmOutputShape.omit({ relatedTickets: true })
const resolving = { resolution: Resolution.optional() }

const PM_OUTPUT_SCHEMAS = {
  plain: withoutTickets.superRefine(refineSpecReferences),
  tickets: PmModelOutput,
  resolution: withoutTickets.extend(resolving).superRefine(refineSpecReferences),
  ticketsAndResolution: pmOutputShape.extend(resolving).superRefine(refineSpecReferences),
}

export const pmOutputSchema = (options: { tickets: boolean; resolution: boolean }) => {
  if (options.tickets) {
    return options.resolution ? PM_OUTPUT_SCHEMAS.ticketsAndResolution : PM_OUTPUT_SCHEMAS.tickets
  }
  return options.resolution ? PM_OUTPUT_SCHEMAS.resolution : PM_OUTPUT_SCHEMAS.plain
}
