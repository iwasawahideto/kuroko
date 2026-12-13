import { z } from 'zod'
import { isoDateTime, schemaVersionWithDefault } from './common'

export const FeedbackSourceKind = z.enum([
  'support_ticket',
  'chat',
  'email',
  'interview',
  'review',
  'analytics_note',
  'other',
])
export type FeedbackSourceKind = z.infer<typeof FeedbackSourceKind>

export const FeedbackSource = z.object({
  /** フィードバックの出所の種類 */
  kind: FeedbackSourceKind,
  /** 出所側の識別子（チケット番号など） */
  id: z.string().optional(),
  /** 受信日時（ISO 8601） */
  receivedAt: isoDateTime.optional(),
  /** 原文のロケール（例: 'ja-JP'） */
  locale: z.string().optional(),
  /** 顧客セグメント（例: 'enterprise'）。個人を特定する情報は入れない */
  segment: z.string().optional(),
})
export type FeedbackSource = z.infer<typeof FeedbackSource>

export const FeedbackAttachment = z.object({
  /** 添付の種類 */
  kind: z.enum(['image', 'log', 'url']),
  /** 添付への参照（URL やストレージのキー） */
  ref: z.string(),
})
export type FeedbackAttachment = z.infer<typeof FeedbackAttachment>

export const FeedbackInput = z.object({
  /** 契約のバージョン。省略時は '1' */
  schemaVersion: schemaVersionWithDefault,
  /** フィードバックの出所 */
  source: FeedbackSource,
  /** 顧客の原文 */
  text: z.string().min(1).max(20_000),
  /** 添付への参照 */
  attachments: z.array(FeedbackAttachment).default([]),
  /** 呼び出し側の任意メタデータ。プロンプトには混ぜない */
  meta: z.record(z.string(), z.unknown()).default({}),
})
export type FeedbackInput = z.infer<typeof FeedbackInput>
export type FeedbackInputInit = z.input<typeof FeedbackInput>

export const StoredFeedbackInput = z.object({
  source: FeedbackSource,
  /** 原文。既定では保存しない。保存する場合も Redactor 適用後の文字列 */
  text: z.string().min(1).max(20_000).optional(),
  attachments: z.array(FeedbackAttachment).default([]),
})
export type StoredFeedbackInput = z.infer<typeof StoredFeedbackInput>
