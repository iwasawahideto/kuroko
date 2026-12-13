import { z } from 'zod'
import { checkKnownIds, checkUniqueIds, schemaVersion } from './common'

export const Evidence = z.object({
  /** 原文の部分文字列（正規化後に一致を検証する） */
  quote: z.string().min(1),
  /** 原文中の開始位置（任意） */
  offset: z.number().int().nonnegative().optional(),
})
export type Evidence = z.infer<typeof Evidence>

export const Fact = z.object({
  /** 事実の ID（例: 'F1'） */
  id: z.string(),
  /** 原文に基づく言い換え。推測は書かない */
  statement: z.string(),
  /** 根拠となる原文の引用。1件以上 */
  evidence: z.array(Evidence).min(1),
})
export type Fact = z.infer<typeof Fact>

export const Problem = z.object({
  /** 課題の ID（例: 'P1'） */
  id: z.string(),
  /** 誰が困っているか。不明なら省略し、unknowns に質問を置く */
  who: z.string().optional(),
  /** 何に困っているか */
  what: z.string(),
  /** なぜ問題なのか */
  whyItMatters: z.string().optional(),
  /** 再現手順 */
  reproductionSteps: z.array(z.string()).default([]),
  /** 発生頻度 */
  frequency: z.enum(['always', 'often', 'sometimes', 'rare', 'unknown']).default('unknown'),
  /** 影響度 */
  impact: z.enum(['blocker', 'high', 'medium', 'low', 'unknown']).default('unknown'),
  /** 根拠となる Fact の ID。1件以上 */
  factIds: z.array(z.string()).min(1),
})
export type Problem = z.infer<typeof Problem>

export const Unknown = z.object({
  /** 不明点の ID（例: 'U1'） */
  id: z.string(),
  /** 人間にそのまま聞ける形の問い */
  question: z.string(),
  /** なぜそれが必要か */
  whyItMatters: z.string(),
  /** これが決まらないと Spec が書けないなら true */
  blocking: z.boolean(),
  /** 回答の候補 */
  suggestedOptions: z.array(z.string()).default([]),
})
export type Unknown = z.infer<typeof Unknown>

export const ExpectedOutcome = z.object({
  /** 期待結果の ID */
  id: z.string(),
  /** 顧客が望む状態（実装方法ではない） */
  statement: z.string(),
  /** 根拠となる Fact の ID。1件以上 */
  evidenceIds: z.array(z.string()).min(1),
})
export type ExpectedOutcome = z.infer<typeof ExpectedOutcome>

export const RequestedSolution = z.object({
  /** 顧客提案の ID */
  id: z.string(),
  /** 顧客が挙げた手段。要件ではなく、採否は PM が判断する */
  statement: z.string(),
  /** 根拠となる Fact の ID。1件以上 */
  evidenceIds: z.array(z.string()).min(1),
})
export type RequestedSolution = z.infer<typeof RequestedSolution>

export const TriageResultBase = z.object({
  /** 契約のバージョン */
  schemaVersion,
  /** 400字以内の要約 */
  summary: z.string().max(400),
  /** 原文に根拠のある事実 */
  facts: z.array(Fact).min(1),
  /** 顧客の課題 */
  problems: z.array(Problem).min(1),
  /** 顧客が望む状態 */
  expectedOutcomes: z.array(ExpectedOutcome).min(1),
  /** 顧客が提案した手段（要件ではない） */
  requestedSolutions: z.array(RequestedSolution).default([]),
  /** 影響を受けるセグメント */
  affectedSegments: z.array(z.string()).default([]),
  /** 顧客が「要らない」と言ったこと */
  outOfScopeHints: z.array(z.string()).default([]),
  /** 人間に確認すべき不明点 */
  unknowns: z.array(Unknown).default([]),
  /** 原文の温度感 */
  sentiment: z.enum(['neutral', 'frustrated', 'urgent', 'positive', 'unknown']).default('unknown'),
  /** 構造化の確からしさ（0〜1） */
  confidence: z.number().min(0).max(1),
})

export const TriageResult = TriageResultBase.superRefine((triage, ctx) => {
  checkUniqueIds(ctx, triage.facts, ['facts'])
  checkUniqueIds(ctx, triage.problems, ['problems'])
  checkUniqueIds(ctx, triage.expectedOutcomes, ['expectedOutcomes'])
  checkUniqueIds(ctx, triage.requestedSolutions, ['requestedSolutions'])
  checkUniqueIds(ctx, triage.unknowns, ['unknowns'])
  const factIds = new Set(triage.facts.map((fact) => fact.id))
  triage.problems.forEach((problem, i) => {
    checkKnownIds(ctx, problem.factIds, factIds, ['problems', i, 'factIds'], 'fact')
  })
  triage.expectedOutcomes.forEach((outcome, i) => {
    checkKnownIds(ctx, outcome.evidenceIds, factIds, ['expectedOutcomes', i, 'evidenceIds'], 'fact')
  })
  triage.requestedSolutions.forEach((solution, i) => {
    checkKnownIds(
      ctx,
      solution.evidenceIds,
      factIds,
      ['requestedSolutions', i, 'evidenceIds'],
      'fact',
    )
  })
})
export type TriageResult = z.infer<typeof TriageResult>
