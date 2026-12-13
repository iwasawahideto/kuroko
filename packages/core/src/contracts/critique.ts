import { z } from 'zod'
import { schemaVersion } from './common'

export const CritiqueFinding = z.object({
  id: z.string(),
  aspect: z.enum([
    'contradiction',
    'unverifiable',
    'unsupported',
    'missing',
    'scope_creep',
    'terminology',
  ]),
  severity: z.enum(['high', 'medium', 'low']),
  message: z.string(),
  targetIds: z.array(z.string()).default([]),
})
export type CritiqueFinding = z.infer<typeof CritiqueFinding>

export const CritiqueReport = z.object({
  schemaVersion,
  /** 指摘の一覧。空なら finalize してよい */
  findings: z.array(CritiqueFinding),
})
export type CritiqueReport = z.infer<typeof CritiqueReport>
