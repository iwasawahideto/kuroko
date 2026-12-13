import { z } from 'zod'
import { checkUniqueIds, isoDateTime, schemaVersion } from './common'

export const AcceptanceMetric = z.object({
  /** 指標名 */
  name: z.string(),
  /** 目標値 */
  target: z.number(),
  /** 計測期間（例: '7d'） */
  window: z.string(),
})
export type AcceptanceMetric = z.infer<typeof AcceptanceMetric>

export const AcceptanceCriterionBase = z.object({
  /** 完了条件の ID（例: 'AC-1'） */
  id: z.string(),
  /** 前提 */
  given: z.string(),
  /** 操作・きっかけ */
  when: z.string(),
  /** 観測可能な結果（画面・API レスポンス・ログ・メトリクス） */
  then: z.string(),
  /** 検証手段 */
  verification: z.enum(['automated_test', 'manual_check', 'metric', 'demo']),
  /** verification が 'metric' のときは必須 */
  metric: AcceptanceMetric.optional(),
  /** 根拠となる Fact の ID。1件以上 */
  factIds: z.array(z.string()).min(1),
})

export const AcceptanceCriterion = AcceptanceCriterionBase.superRefine((ac, ctx) => {
  if (ac.verification === 'metric' && ac.metric === undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'metric is required when verification is "metric"',
      path: ['metric'],
    })
  }
})
export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterion>

export const OutOfScope = z.object({
  /** 非対象の ID */
  id: z.string(),
  /** 今回変えないこと */
  statement: z.string(),
  /** なぜ今回やらないか（顧客都合・技術制約・別チケットなど） */
  reason: z.string(),
})
export type OutOfScope = z.infer<typeof OutOfScope>

export const Constraint = z.object({
  /** 制約の ID */
  id: z.string(),
  /** 守るべき制約 */
  statement: z.string(),
  /** 制約の種類 */
  kind: z.enum(['technical', 'business', 'legal', 'design']),
})
export type Constraint = z.infer<typeof Constraint>

export const PriorityRule = z.object({
  /** 優先ルールの ID */
  id: z.string(),
  /** 迷う状況 */
  when: z.string(),
  /** 優先する側 */
  prefer: z.string(),
  /** 優先する理由 */
  rationale: z.string(),
})
export type PriorityRule = z.infer<typeof PriorityRule>

export const AssumptionBase = z.object({
  /** 仮定の ID */
  id: z.string(),
  /** 仮定の内容 */
  statement: z.string(),
  /** 誰が言ったか。推測なら 'inferred' */
  source: z.enum(['stated_by_customer', 'stated_by_stakeholder', 'inferred', 'default']),
  /** 外れたときの影響 */
  riskIfWrong: z.enum(['high', 'medium', 'low']),
  /** 人間の確認が必要か。'inferred' かつ riskIfWrong 'high' なら true 必須 */
  needsConfirmation: z.boolean(),
})

export const Assumption = AssumptionBase.superRefine((assumption, ctx) => {
  if (
    assumption.source === 'inferred' &&
    assumption.riskIfWrong === 'high' &&
    !assumption.needsConfirmation
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'needsConfirmation must be true for an inferred assumption with high risk',
      path: ['needsConfirmation'],
    })
  }
})
export type Assumption = z.infer<typeof Assumption>

export const Goal = z.object({
  /** ゴールの ID */
  id: z.string(),
  /** 達成したい状態 */
  statement: z.string(),
})
export type Goal = z.infer<typeof Goal>

export const OpenQuestion = z.object({
  /** 未確定事項の ID */
  id: z.string(),
  /** 人間に聞く問い */
  question: z.string(),
  /** これが決まらないと確定できないなら true */
  blocking: z.boolean(),
  /** 回答する人 */
  owner: z.string().optional(),
})
export type OpenQuestion = z.infer<typeof OpenQuestion>

export const Risk = z.object({
  /** リスクの ID */
  id: z.string(),
  /** リスクの内容 */
  statement: z.string(),
  /** 起こりやすさ */
  likelihood: z.enum(['high', 'medium', 'low']),
  /** 起きたときの影響 */
  impact: z.enum(['high', 'medium', 'low']),
  /** 緩和策 */
  mitigation: z.string().optional(),
})
export type Risk = z.infer<typeof Risk>

export const TestPlanItem = z.object({
  /** 対象の完了条件 ID */
  criterionId: z.string(),
  /** 検証の進め方 */
  approach: z.string(),
})
export type TestPlanItem = z.infer<typeof TestPlanItem>

export const Traceability = z.object({
  /** 元になったフィードバックの ID */
  feedbackIds: z.array(z.string()).min(1),
  /** Spec が参照する Fact の ID */
  factIds: z.array(z.string()).min(1),
})
export type Traceability = z.infer<typeof Traceability>

export const SpecProvenance = z.object({
  /** 生成した run の ID */
  runId: z.string(),
  /** Intake 結果のバージョン */
  intakeVersion: z.number().int(),
  /** 生成に使ったモデル */
  modelId: z.string(),
  /** 生成に使ったプロンプトのバージョン */
  promptVersion: z.string(),
  /** 確定日時（ISO 8601） */
  createdAt: isoDateTime,
})
export type SpecProvenance = z.infer<typeof SpecProvenance>

const specShape = {
  /** 契約のバージョン */
  schemaVersion,
  /** Spec の ID */
  specId: z.string(),
  /** Spec の改訂番号（1始まり） */
  version: z.number().int().min(1),
  /** 120字以内のタイトル */
  title: z.string().max(120),
  /** 400字以内の課題記述 */
  problemStatement: z.string().max(400),
  /** 達成したい状態。1件以上 */
  goals: z.array(Goal).min(1),
  /** 完了条件。1件以上 */
  acceptanceCriteria: z.array(AcceptanceCriterion).min(1),
  /** 今回触らない範囲。1件以上 */
  outOfScope: z.array(OutOfScope).min(1),
  /** 守るべき制約 */
  constraints: z.array(Constraint).default([]),
  /** 変更が及びうる画面・モジュール */
  affectedAreas: z.array(z.string()).default([]),
  /** 迷ったときの優先順位。1件以上 */
  priorityRules: z.array(PriorityRule).min(1),
  /** 前提にした仮定 */
  assumptions: z.array(Assumption).default([]),
  /** 未確定事項 */
  openQuestions: z.array(OpenQuestion).default([]),
  /** リスク */
  risks: z.array(Risk).default([]),
  /** 依存する他の作業・システム */
  dependencies: z.array(z.string()).default([]),
  /** 完了条件ごとの検証方針 */
  testPlan: z.array(TestPlanItem).default([]),
  /** フィードバック・事実への参照 */
  traceability: Traceability,
}

export const SpecBase = z.object({
  ...specShape,
  /** 生成の来歴。LLM には書かせず、パイプラインが埋める */
  provenance: SpecProvenance,
})

type SpecIdTarget = Omit<z.infer<typeof SpecBase>, 'provenance'>

const refineSpecIds = (spec: SpecIdTarget, ctx: z.RefinementCtx): void => {
  checkUniqueIds(ctx, spec.goals, ['goals'])
  checkUniqueIds(ctx, spec.acceptanceCriteria, ['acceptanceCriteria'])
  checkUniqueIds(ctx, spec.outOfScope, ['outOfScope'])
  checkUniqueIds(ctx, spec.constraints, ['constraints'])
  checkUniqueIds(ctx, spec.priorityRules, ['priorityRules'])
  checkUniqueIds(ctx, spec.assumptions, ['assumptions'])
  checkUniqueIds(ctx, spec.openQuestions, ['openQuestions'])
  checkUniqueIds(ctx, spec.risks, ['risks'])
  const criterionIds = new Set(spec.acceptanceCriteria.map((ac) => ac.id))
  spec.testPlan.forEach((item, i) => {
    if (!criterionIds.has(item.criterionId)) {
      ctx.addIssue({
        code: 'custom',
        message: `Unknown acceptance criterion id "${item.criterionId}"`,
        path: ['testPlan', i, 'criterionId'],
      })
    }
  })
}

export const Spec = SpecBase.superRefine(refineSpecIds)
export type Spec = z.infer<typeof Spec>

export const SpecDraft = SpecBase.omit({ provenance: true }).superRefine(refineSpecIds)
export type SpecDraft = z.infer<typeof SpecDraft>
