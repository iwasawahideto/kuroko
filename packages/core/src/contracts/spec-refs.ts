import type { z } from 'zod'
import { checkUniqueIds } from './common'

type Identified = { id: string }

export type SpecReferenceTarget = {
  goals: readonly Identified[]
  decisionTable?: readonly Identified[] | undefined
  scenarios?: readonly Identified[] | undefined
  acceptanceCriteria: readonly Identified[]
  outOfScope: readonly Identified[]
  constraints: readonly Identified[]
  prohibitions?: readonly Identified[] | undefined
  priorityRules: readonly Identified[]
  assumptions: readonly Identified[]
  openQuestions: readonly Identified[]
  risks: readonly Identified[]
  testPlan: readonly { criterionId: string }[]
}

export const refineSpecReferences = (spec: SpecReferenceTarget, ctx: z.RefinementCtx): void => {
  checkUniqueIds(ctx, spec.goals, ['goals'])
  checkUniqueIds(ctx, spec.decisionTable ?? [], ['decisionTable'])
  checkUniqueIds(ctx, spec.scenarios ?? [], ['scenarios'])
  checkUniqueIds(ctx, spec.acceptanceCriteria, ['acceptanceCriteria'])
  checkUniqueIds(ctx, spec.outOfScope, ['outOfScope'])
  checkUniqueIds(ctx, spec.constraints, ['constraints'])
  checkUniqueIds(ctx, spec.prohibitions ?? [], ['prohibitions'])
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

type CodeReferencing = { codeFindingIds?: readonly string[] | undefined }

type ConditionLike = { codeFindingId: string }

type DecisionRowRefs = {
  conditions: readonly ConditionLike[]
  covers?: readonly string[] | undefined
  precondition?: ConditionLike | undefined
}

export type CodeFindingRefTarget = {
  decisionTable?: readonly DecisionRowRefs[] | undefined
  acceptanceCriteria: readonly CodeReferencing[]
  prohibitions?: readonly CodeReferencing[] | undefined
  assumptions: readonly CodeReferencing[]
  openQuestions: readonly CodeReferencing[]
  risks: readonly CodeReferencing[]
}

export type CodeFindingRef = { id: string; path: (string | number)[] }

const decisionTableRefs = (rows: readonly DecisionRowRefs[]): CodeFindingRef[] =>
  rows.flatMap((row, i) => [
    ...row.conditions.map((condition, j) => ({
      id: condition.codeFindingId,
      path: ['decisionTable', i, 'conditions', j, 'codeFindingId'],
    })),
    ...(row.covers ?? []).map((id, j) => ({ id, path: ['decisionTable', i, 'covers', j] })),
    ...(row.precondition
      ? [
          {
            id: row.precondition.codeFindingId,
            path: ['decisionTable', i, 'precondition', 'codeFindingId'],
          },
        ]
      : []),
  ])

export const codeFindingRefs = (spec: CodeFindingRefTarget): CodeFindingRef[] => [
  ...(
    [
      ['acceptanceCriteria', spec.acceptanceCriteria],
      ['prohibitions', spec.prohibitions ?? []],
      ['assumptions', spec.assumptions],
      ['openQuestions', spec.openQuestions],
      ['risks', spec.risks],
    ] as const
  ).flatMap(([field, items]) =>
    items.flatMap((item, i) =>
      (item.codeFindingIds ?? []).map((id, j) => ({ id, path: [field, i, 'codeFindingIds', j] })),
    ),
  ),
  ...decisionTableRefs(spec.decisionTable ?? []),
]

export const referencedCodeFindingIds = (spec: CodeFindingRefTarget): string[] => [
  ...new Set(codeFindingRefs(spec).map((ref) => ref.id)),
]
