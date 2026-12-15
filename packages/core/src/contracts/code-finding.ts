import { z } from 'zod'
import { checkUniqueIds } from './common'

export const CodeFindingValue = z.object({
  /** 条件が取りうる値（コードの言葉） */
  value: z.string().min(1),
  /** その値のとき、今のコードで起きること */
  result: z.string().min(1),
})
export type CodeFindingValue = z.infer<typeof CodeFindingValue>

export const CodeFindingIntent = z.object({
  /** 変更の意図。引用元に書かれていることだけを書く */
  statement: z.string().min(1),
  /** 引用元（PR・Issue・コミットメッセージ・設計書など） */
  source: z.string().min(1),
})
export type CodeFindingIntent = z.infer<typeof CodeFindingIntent>

export const CodeFindingHistory = z.object({
  /** 条件が入った変更（コミット・PR など）。分からなければ省略する */
  change: z.string().min(1).optional(),
  /** 変更の意図と引用元。引用元が見つからなければ null（意図不明） */
  intent: CodeFindingIntent.nullable(),
})
export type CodeFindingHistory = z.infer<typeof CodeFindingHistory>

export const CodeFindingLocation = z.object({
  /** 'path:line' */
  location: z.string().min(1),
  /** その箇所の画面・機能 */
  area: z.string().min(1).optional(),
  /** その箇所も調べた分岐なら、その ID */
  findingId: z.string().optional(),
})
export type CodeFindingLocation = z.infer<typeof CodeFindingLocation>

export const CodeFindingRelevance = z.enum(['relevant', 'context'])
export type CodeFindingRelevance = z.infer<typeof CodeFindingRelevance>

export const CodeFindingBase = z.object({
  /** 'K1', 'K2', ...（顧客の事実の ID と混ざらない接頭辞） */
  id: z.string().regex(/^K\d+$/, 'must be K followed by digits (K1, K2, ...)'),
  /** 分岐の条件（コードの言葉） */
  condition: z.string().min(1),
  /** 条件が取りうる値と、それぞれの今の結果 */
  values: z.array(CodeFindingValue).min(1),
  /** 分岐の場所。'path:line' */
  location: z.string().min(1),
  /** 条件に使う値の出どころ（API・テーブル・設定など） */
  valueSource: z.string().min(1).optional(),
  /** 今回の依頼との関係。'context' は依頼と関係しないと調べる側が判断した分岐 */
  relevance: CodeFindingRelevance.default('relevant'),
  /** relevance が 'context' のときは必須 */
  contextReason: z.string().min(1).optional(),
  /** 同じ条件を使っている、ほかの画面・箇所 */
  alsoUsedAt: z.array(CodeFindingLocation).default([]),
  /** 条件が入った経緯 */
  history: CodeFindingHistory,
})

export const CodeFinding = CodeFindingBase.superRefine((finding, ctx) => {
  if (finding.relevance === 'context' && finding.contextReason === undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'contextReason is required when relevance is "context"',
      path: ['contextReason'],
    })
  }
})
export type CodeFinding = z.infer<typeof CodeFinding>
export type CodeFindingInit = z.input<typeof CodeFinding>

export const CodeFindings = z.array(CodeFinding).superRefine((findings, ctx) => {
  checkUniqueIds(ctx, findings, [])
  const ids = new Set(findings.map((finding) => finding.id))
  findings.forEach((finding, i) => {
    finding.alsoUsedAt.forEach((place, j) => {
      if (place.findingId === undefined || ids.has(place.findingId)) return
      ctx.addIssue({
        code: 'custom',
        message: `Unknown code finding id "${place.findingId}"`,
        path: [i, 'alsoUsedAt', j, 'findingId'],
      })
    })
  })
})
