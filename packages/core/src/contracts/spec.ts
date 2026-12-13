import { z } from 'zod'
import { checkUniqueIds, isoDateTime, schemaVersion } from './common'

export const AcceptanceMetric = z.object({
  name: z.string(),
  target: z.number(),
  window: z.string(),
})
export type AcceptanceMetric = z.infer<typeof AcceptanceMetric>

export const AcceptanceCriterionBase = z.object({
  id: z.string(),
  given: z.string(),
  when: z.string(),
  /** 観測可能な結果（画面・API レスポンス・ログ・メトリクス） */
  then: z.string(),
  verification: z.enum(['automated_test', 'manual_check', 'metric', 'demo']),
  /** verification が 'metric' のときは必須 */
  metric: AcceptanceMetric.optional(),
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
  id: z.string(),
  statement: z.string(),
  /** なぜ今回やらないか（顧客都合・技術制約・別チケットなど） */
  reason: z.string(),
})
export type OutOfScope = z.infer<typeof OutOfScope>

export const Constraint = z.object({
  id: z.string(),
  statement: z.string(),
  kind: z.enum(['technical', 'business', 'legal', 'design']),
})
export type Constraint = z.infer<typeof Constraint>

export const PriorityRule = z.object({
  id: z.string(),
  when: z.string(),
  prefer: z.string(),
  rationale: z.string(),
})
export type PriorityRule = z.infer<typeof PriorityRule>

export const AssumptionBase = z.object({
  id: z.string(),
  statement: z.string(),
  source: z.enum(['stated_by_customer', 'stated_by_stakeholder', 'inferred', 'default']),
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
  id: z.string(),
  statement: z.string(),
})
export type Goal = z.infer<typeof Goal>

export const OpenQuestion = z.object({
  id: z.string(),
  question: z.string(),
  /** これが決まらないと確定できないなら true */
  blocking: z.boolean(),
  owner: z.string().optional(),
})
export type OpenQuestion = z.infer<typeof OpenQuestion>

export const Risk = z.object({
  id: z.string(),
  statement: z.string(),
  likelihood: z.enum(['high', 'medium', 'low']),
  impact: z.enum(['high', 'medium', 'low']),
  mitigation: z.string().optional(),
})
export type Risk = z.infer<typeof Risk>

export const TestPlanItem = z.object({
  criterionId: z.string(),
  approach: z.string(),
})
export type TestPlanItem = z.infer<typeof TestPlanItem>

export const Traceability = z.object({
  /** source.id。無ければ runId */
  feedbackIds: z.array(z.string()).min(1),
  /** AC などが参照する factIds の和集合 */
  factIds: z.array(z.string()).min(1),
})
export type Traceability = z.infer<typeof Traceability>

export const SpecProvenance = z.object({
  runId: z.string(),
  /** RunSnapshot.attempts.intake の値 */
  intakeVersion: z.number().int(),
  modelId: z.string(),
  promptVersion: z.string(),
  createdAt: isoDateTime,
})
export type SpecProvenance = z.infer<typeof SpecProvenance>

const specShape = {
  schemaVersion,
  specId: z.string(),
  version: z.number().int().min(1),
  title: z.string().max(120),
  problemStatement: z.string().max(400),
  goals: z.array(Goal).min(1),
  acceptanceCriteria: z.array(AcceptanceCriterion).min(1),
  outOfScope: z.array(OutOfScope).min(1),
  constraints: z.array(Constraint).default([]),
  affectedAreas: z.array(z.string()).default([]),
  priorityRules: z.array(PriorityRule).min(1),
  assumptions: z.array(Assumption).default([]),
  openQuestions: z.array(OpenQuestion).default([]),
  risks: z.array(Risk).default([]),
  dependencies: z.array(z.string()).default([]),
  testPlan: z.array(TestPlanItem).default([]),
  /** LLM には書かせず、パイプラインが埋める */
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
