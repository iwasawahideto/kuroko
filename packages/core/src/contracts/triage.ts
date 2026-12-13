import { z } from 'zod'
import { checkKnownIds, checkUniqueIds, schemaVersion } from './common'

export const Evidence = z.object({
  /** 原文の部分文字列（正規化後に一致を検証する） */
  quote: z.string().min(1),
  offset: z.number().int().nonnegative().optional(),
})
export type Evidence = z.infer<typeof Evidence>

export const Fact = z.object({
  id: z.string(),
  /** 原文に基づく言い換え。推測は書かない */
  statement: z.string(),
  evidence: z.array(Evidence).min(1),
})
export type Fact = z.infer<typeof Fact>

export const Problem = z.object({
  id: z.string(),
  /** 誰が困っているか。不明なら省略し、unknowns に質問を置く */
  who: z.string().optional(),
  what: z.string(),
  whyItMatters: z.string().optional(),
  reproductionSteps: z.array(z.string()).default([]),
  frequency: z.enum(['always', 'often', 'sometimes', 'rare', 'unknown']).default('unknown'),
  impact: z.enum(['blocker', 'high', 'medium', 'low', 'unknown']).default('unknown'),
  factIds: z.array(z.string()).min(1),
})
export type Problem = z.infer<typeof Problem>

export const Unknown = z.object({
  id: z.string(),
  /** 人間にそのまま聞ける形の問い */
  question: z.string(),
  whyItMatters: z.string(),
  /** これが決まらないと Spec が書けないなら true */
  blocking: z.boolean(),
  suggestedOptions: z.array(z.string()).default([]),
})
export type Unknown = z.infer<typeof Unknown>

export const ExpectedOutcome = z.object({
  id: z.string(),
  /** 顧客が望む状態（実装方法ではない） */
  statement: z.string(),
  /** Fact の ID を指す */
  evidenceIds: z.array(z.string()).min(1),
})
export type ExpectedOutcome = z.infer<typeof ExpectedOutcome>

export const RequestedSolution = z.object({
  id: z.string(),
  /** 顧客が挙げた手段。要件ではなく、採否は PM が判断する */
  statement: z.string(),
  /** Fact の ID を指す */
  evidenceIds: z.array(z.string()).min(1),
})
export type RequestedSolution = z.infer<typeof RequestedSolution>

export const TriageResultBase = z.object({
  schemaVersion,
  summary: z.string().max(400),
  facts: z.array(Fact).min(1),
  problems: z.array(Problem).min(1),
  expectedOutcomes: z.array(ExpectedOutcome).min(1),
  requestedSolutions: z.array(RequestedSolution).default([]),
  affectedSegments: z.array(z.string()).default([]),
  /** 顧客が「要らない」と言ったこと */
  outOfScopeHints: z.array(z.string()).default([]),
  unknowns: z.array(Unknown).default([]),
  sentiment: z.enum(['neutral', 'frustrated', 'urgent', 'positive', 'unknown']).default('unknown'),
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
