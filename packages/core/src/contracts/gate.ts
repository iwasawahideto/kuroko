import { z } from 'zod'
import { checkUniqueIds, isoDateTime, schemaVersion, schemaVersionWithDefault } from './common'

export const HUMAN_GATE_MIN_OPTIONS = 2
export const HUMAN_GATE_MAX_OPTIONS = 4

export const HumanGateKind = z.enum(['decision', 'missing_info', 'conflict', 'scope', 'risk'])
export type HumanGateKind = z.infer<typeof HumanGateKind>

export const HumanGateOption = z.object({
  /** 選択肢の ID */
  id: z.string(),
  /** 表示ラベル */
  label: z.string(),
  /** 選ぶと何が変わるか */
  consequences: z.string(),
  /** 推奨なら true。ゲート内で最大1件 */
  recommended: z.boolean(),
})
export type HumanGateOption = z.infer<typeof HumanGateOption>

export const HumanGateBase = z.object({
  /** 契約のバージョン */
  schemaVersion,
  /** ゲートの ID */
  id: z.string(),
  /** 所属する run の ID */
  runId: z.string(),
  /** ゲートの種類 */
  kind: HumanGateKind,
  /** true なら回答なしに先へ進めない。'risk' は常に true */
  blocking: z.boolean(),
  /** 80字以内の見出し */
  title: z.string().max(80),
  /** 何が決まれば先に進めるか（3行以内） */
  contextSummary: z.string(),
  /** 人間への問い */
  question: z.string(),
  /** 選択肢（最大4件）。'missing_info' 以外は2件以上、'missing_info' は自由回答前提で0件も可 */
  options: z.array(HumanGateOption).max(HUMAN_GATE_MAX_OPTIONS),
  /** 根拠となる原文の引用・Fact ID */
  evidence: z.array(z.string()).default([]),
  /** 回答期限（ISO 8601）。超過時の既定は failed（gate_timeout） */
  deadlineAt: isoDateTime.optional(),
  /** 期限切れ時に自動で選ぶ選択肢。既定は undefined（自動で進めない） */
  defaultOnTimeout: z.object({ optionId: z.string() }).optional(),
})

export const HumanGate = HumanGateBase.superRefine((gate, ctx) => {
  if (gate.kind !== 'missing_info' && gate.options.length < HUMAN_GATE_MIN_OPTIONS) {
    ctx.addIssue({
      code: 'custom',
      message: `A ${gate.kind} gate needs at least ${HUMAN_GATE_MIN_OPTIONS} options`,
      path: ['options'],
    })
  }
  if (gate.options.filter((option) => option.recommended).length > 1) {
    ctx.addIssue({
      code: 'custom',
      message: 'At most one option can be recommended',
      path: ['options'],
    })
  }
  checkUniqueIds(ctx, gate.options, ['options'])
  if (
    gate.defaultOnTimeout &&
    !gate.options.some((option) => option.id === gate.defaultOnTimeout?.optionId)
  ) {
    ctx.addIssue({
      code: 'custom',
      message: `defaultOnTimeout refers to unknown option "${gate.defaultOnTimeout.optionId}"`,
      path: ['defaultOnTimeout', 'optionId'],
    })
  }
  if (gate.kind === 'risk' && !gate.blocking) {
    ctx.addIssue({
      code: 'custom',
      message: 'A risk gate must be blocking',
      path: ['blocking'],
    })
  }
})
export type HumanGate = z.infer<typeof HumanGate>

const decidedBy = z.string().optional()

export const HumanDecision = z.discriminatedUnion('type', [
  z.object({
    /** 契約のバージョン。省略時は '1' */
    schemaVersion: schemaVersionWithDefault,
    /** 選択肢から選ぶ */
    type: z.literal('choose'),
    /** 選んだ選択肢の ID */
    optionId: z.string(),
    /** 補足 */
    comment: z.string().optional(),
    /** 決定者の識別子（監査ログ用） */
    decidedBy,
  }),
  z.object({
    /** 契約のバージョン。省略時は '1' */
    schemaVersion: schemaVersionWithDefault,
    /** 自由記述で答える（missing_info 向け） */
    type: z.literal('answer'),
    /** 回答 */
    text: z.string(),
    /** 決定者の識別子（監査ログ用） */
    decidedBy,
  }),
  z.object({
    /** 契約のバージョン。省略時は '1' */
    schemaVersion: schemaVersionWithDefault,
    /** 人間が Spec を直接修正する */
    type: z.literal('edit'),
    /** 修正内容 */
    patch: z.string(),
    /** 決定者の識別子（監査ログ用） */
    decidedBy,
  }),
  z.object({
    /** 契約のバージョン。省略時は '1' */
    schemaVersion: schemaVersionWithDefault,
    /** 却下する（run は cancelled になる） */
    type: z.literal('reject'),
    /** 却下の理由 */
    reason: z.string(),
    /** 決定者の識別子（監査ログ用） */
    decidedBy,
  }),
])
export type HumanDecision = z.infer<typeof HumanDecision>
export type HumanDecisionInit = z.input<typeof HumanDecision>

export const DecisionRecord = z.object({
  gateId: z.string(),
  gateKind: HumanGateKind,
  decision: HumanDecision,
  decidedAt: isoDateTime,
  /** defaultOnTimeout による自動決定なら true（§7.2） */
  auto: z.boolean().default(false),
})
export type DecisionRecord = z.infer<typeof DecisionRecord>
