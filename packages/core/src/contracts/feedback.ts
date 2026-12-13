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
  kind: FeedbackSourceKind,
  id: z.string().optional(),
  receivedAt: isoDateTime.optional(),
  locale: z.string().optional(),
  /** 顧客セグメント（例: 'enterprise'）。個人を特定する情報は入れない */
  segment: z.string().optional(),
})
export type FeedbackSource = z.infer<typeof FeedbackSource>

export const FeedbackAttachment = z.object({
  kind: z.enum(['image', 'log', 'url']),
  ref: z.string(),
})
export type FeedbackAttachment = z.infer<typeof FeedbackAttachment>

export const FeedbackInput = z.object({
  schemaVersion: schemaVersionWithDefault,
  source: FeedbackSource,
  text: z.string().min(1).max(20_000),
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
