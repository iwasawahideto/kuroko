import { z } from 'zod'
import { isoDateTime, schemaVersion } from './common'
import { PROPOSAL_MAX_ALTERNATIVES } from './limits'
import { refineSpecReferences } from './spec-refs'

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
  /** 根拠となるコードの事実（CodeFinding）の ID。factIds とは混ぜない */
  codeFindingIds: z.array(z.string()).optional(),
  decisionRowIds: z.array(z.string()).optional(),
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

export const DecisionCondition = z.object({
  codeFindingId: z.string(),
  /** コードの事実の values[].value をそのまま写す */
  value: z.string(),
})
export type DecisionCondition = z.infer<typeof DecisionCondition>

export const DecisionRowBase = z.object({
  id: z.string(),
  /** すべてを満たすときにこの行になる、条件の組み合わせ */
  conditions: z.array(DecisionCondition).min(1),
  current: z.string(),
  changed: z.boolean(),
  /** 変更後の結果。changed が false なら書かない */
  after: z.string().optional(),
  /** 畳んだ行で、値を問わないコードの事実の ID。各事実のすべての値との組み合わせを代表する */
  covers: z.array(z.string()).optional(),
  /** 畳んだ行の前提条件となる、conditions にあるコードの事実の ID。その値では covers の事実が結果に効かない */
  precondition: z.string().optional(),
  foldedReason: z.string().optional(),
})

export const DecisionRow = DecisionRowBase.superRefine((row, ctx) => {
  if (!row.changed && row.after !== undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'after must be omitted when changed is false',
      path: ['after'],
    })
  }
  const seen = new Set<string>()
  row.conditions.forEach((condition, i) => {
    if (seen.has(condition.codeFindingId)) {
      ctx.addIssue({
        code: 'custom',
        message: `Duplicate condition on "${condition.codeFindingId}"`,
        path: ['conditions', i, 'codeFindingId'],
      })
    }
    seen.add(condition.codeFindingId)
  })
  if (row.precondition !== undefined && !seen.has(row.precondition)) {
    ctx.addIssue({
      code: 'custom',
      message: `precondition "${row.precondition}" must be one of the conditions`,
      path: ['precondition'],
    })
  }
  row.covers?.forEach((id, i) => {
    if (seen.has(id)) {
      ctx.addIssue({
        code: 'custom',
        message: `"${id}" is already in conditions or covers`,
        path: ['covers', i],
      })
    }
    seen.add(id)
  })
})
export type DecisionRow = z.infer<typeof DecisionRow>

export const Scenario = z.object({
  id: z.string(),
  who: z.string(),
  situation: z.string(),
  now: z.string(),
  /** 変更後の見え方。変えない場面では書かない */
  after: z.string().optional(),
  decisionRowIds: z.array(z.string()).min(1),
})
export type Scenario = z.infer<typeof Scenario>

export const OutOfScope = z.object({
  id: z.string(),
  statement: z.string(),
  /** なぜ今回やらないか（顧客都合・技術制約・別チケットなど） */
  reason: z.string(),
})
export type OutOfScope = z.infer<typeof OutOfScope>

export const Handoff = z.object({
  id: z.string(),
  statement: z.string(),
  /** 渡す先（チーム・役割・別のチケットなど）。事実に名前がなければ書かない */
  owner: z.string().optional(),
})
export type Handoff = z.infer<typeof Handoff>

export const Constraint = z.object({
  id: z.string(),
  statement: z.string(),
  kind: z.enum(['technical', 'business', 'legal', 'design']),
})
export type Constraint = z.infer<typeof Constraint>

export const Prohibition = z.object({
  id: z.string(),
  /** 実装時にしてはいけない操作 */
  statement: z.string(),
  /** なぜ禁止か。自明なら省略する */
  reason: z.string().optional(),
  /** 根拠となるコードの事実（CodeFinding）の ID。factIds とは混ぜない */
  codeFindingIds: z.array(z.string()).optional(),
})
export type Prohibition = z.infer<typeof Prohibition>

export const PriorityRule = z.object({
  id: z.string(),
  when: z.string(),
  prefer: z.string(),
  rationale: z.string(),
})
export type PriorityRule = z.infer<typeof PriorityRule>

export const ProposalAlternative = z.object({
  statement: z.string(),
  /** 作る重さ。ビジネスの言葉で1行 */
  effort: z.string(),
  /** 作る重さの根拠にしたコードの事実（CodeFinding）の ID */
  codeFindingIds: z.array(z.string()).optional(),
})
export type ProposalAlternative = z.infer<typeof ProposalAlternative>

export const AssumptionProposal = z.object({
  /** 起票者に決めてもらう問い。起票者の言葉で書く */
  question: z.string(),
  /** 推す案（前提の statement）の作る重さ。根拠は前提の codeFindingIds */
  effort: z.string(),
  alternatives: z.array(ProposalAlternative).min(1).max(PROPOSAL_MAX_ALTERNATIVES),
})
export type AssumptionProposal = z.infer<typeof AssumptionProposal>

export const AssumptionBase = z.object({
  id: z.string(),
  statement: z.string(),
  source: z.enum(['stated_by_customer', 'stated_by_stakeholder', 'inferred', 'default']),
  riskIfWrong: z.enum(['high', 'medium', 'low']),
  /** 人間の確認が必要か。'inferred' かつ riskIfWrong 'high' なら true 必須 */
  needsConfirmation: z.boolean(),
  /** 根拠となるコードの事実（CodeFinding）の ID。factIds とは混ぜない */
  codeFindingIds: z.array(z.string()).optional(),
  /** 仕様の分かれ目を推す案（statement）で埋めた仮の答え。needsConfirmation が true の間が「仮」で、起票者が決めると外れる */
  proposal: AssumptionProposal.optional(),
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
  /** 根拠となるコードの事実（CodeFinding）の ID。factIds とは混ぜない */
  codeFindingIds: z.array(z.string()).optional(),
})
export type OpenQuestion = z.infer<typeof OpenQuestion>

export const Risk = z.object({
  id: z.string(),
  statement: z.string(),
  likelihood: z.enum(['high', 'medium', 'low']),
  impact: z.enum(['high', 'medium', 'low']),
  mitigation: z.string().optional(),
  /** 根拠となるコードの事実（CodeFinding）の ID。factIds とは混ぜない */
  codeFindingIds: z.array(z.string()).optional(),
})
export type Risk = z.infer<typeof Risk>

export const RelatedTicket = z.object({
  /** 関連チケットを探すポートが返したチケットの ID */
  ticketId: z.string(),
  /** duplicate は同じ困りごとの元のチケット、related は別の困りごとだが同じ場面に関わるチケット */
  relation: z.enum(['duplicate', 'related']),
  reason: z.string(),
})
export type RelatedTicket = z.infer<typeof RelatedTicket>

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
  /** Spec の各項目が参照する codeFindingIds の和集合。参照がなければ省略する */
  codeFindingIds: z.array(z.string()).optional(),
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
  /** 判定表（エンジニア向けの付録）。判定表のない Spec や古いデータでは undefined。読み手は `?? []` で扱う */
  decisionTable: z.array(DecisionRow).optional(),
  /** 場面ごとの見え方（起票者向け）。起票者の言葉で書き、コードの言葉を使わない。判定表から作り、食い違えば判定表を正とする。読み手は `?? []` で扱う */
  scenarios: z.array(Scenario).optional(),
  acceptanceCriteria: z.array(AcceptanceCriterion).min(1),
  outOfScope: z.array(OutOfScope).min(1),
  /** プロダクトの外の作業（記事・ヘルプ・運用・文書など）。完了条件には入れず、ここで渡す。古いデータでは undefined。読み手は `?? []` で扱う */
  handoffs: z.array(Handoff).optional(),
  constraints: z.array(Constraint).default([]),
  /** 禁止事項のない Spec や古いデータでは undefined。読み手は `?? []` で扱う */
  prohibitions: z.array(Prohibition).optional(),
  affectedAreas: z.array(z.string()).default([]),
  priorityRules: z.array(PriorityRule).min(1),
  assumptions: z.array(Assumption).default([]),
  openQuestions: z.array(OpenQuestion).default([]),
  risks: z.array(Risk).default([]),
  dependencies: z.array(z.string()).default([]),
  /** 重複・関連のチケット。探していない Spec や古いデータでは undefined。読み手は `?? []` で扱う */
  relatedTickets: z.array(RelatedTicket).optional(),
  testPlan: z.array(TestPlanItem).default([]),
  /** LLM には書かせず、パイプラインが埋める */
  traceability: Traceability,
}

export const SpecBase = z.object({
  ...specShape,
  /** 生成の来歴。LLM には書かせず、パイプラインが埋める */
  provenance: SpecProvenance,
})

export const Spec = SpecBase.superRefine(refineSpecReferences)
export type Spec = z.infer<typeof Spec>

export const SpecDraft = SpecBase.omit({ provenance: true }).superRefine(refineSpecReferences)
export type SpecDraft = z.infer<typeof SpecDraft>
