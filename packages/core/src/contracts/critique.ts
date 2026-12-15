import { z } from 'zod'
import { schemaVersion } from './common'
import { ProposalAlternative } from './spec'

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
  /** 見え方が変わる、もっと小さく作れる案。草案は直さず、起票者に推す案のほかの案として出す */
  alternative: ProposalAlternative.optional(),
})
export type CritiqueFinding = z.infer<typeof CritiqueFinding>

export const CritiqueReport = z.object({
  schemaVersion,
  /** 指摘の一覧。空なら finalize してよい */
  findings: z.array(CritiqueFinding),
})
export type CritiqueReport = z.infer<typeof CritiqueReport>
