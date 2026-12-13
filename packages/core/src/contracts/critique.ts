import { z } from 'zod'
import { schemaVersion } from './common'

export const CritiqueFinding = z.object({
  /** 指摘の ID */
  id: z.string(),
  /** 観点 */
  aspect: z.enum([
    'contradiction',
    'unverifiable',
    'unsupported',
    'missing',
    'scope_creep',
    'terminology',
  ]),
  /** 重要度 */
  severity: z.enum(['high', 'medium', 'low']),
  /** 指摘内容 */
  message: z.string(),
  /** 指摘対象の要素 ID（AC・Goal など） */
  targetIds: z.array(z.string()).default([]),
})
export type CritiqueFinding = z.infer<typeof CritiqueFinding>

export const CritiqueReport = z.object({
  /** 契約のバージョン */
  schemaVersion,
  /** 指摘の一覧。空なら finalize してよい */
  findings: z.array(CritiqueFinding),
})
export type CritiqueReport = z.infer<typeof CritiqueReport>
