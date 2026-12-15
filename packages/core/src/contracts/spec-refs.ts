import type { z } from 'zod'
import { checkUniqueIds } from './common'

type Identified = { id: string }

export type SpecReferenceTarget = {
  goals: readonly Identified[]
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

export type CodeFindingRefTarget = {
  acceptanceCriteria: readonly CodeReferencing[]
  prohibitions?: readonly CodeReferencing[] | undefined
  assumptions: readonly CodeReferencing[]
  openQuestions: readonly CodeReferencing[]
  risks: readonly CodeReferencing[]
}

export type CodeFindingRef = { id: string; path: (string | number)[] }

export const codeFindingRefs = (spec: CodeFindingRefTarget): CodeFindingRef[] =>
  (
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
  )

export const referencedCodeFindingIds = (spec: CodeFindingRefTarget): string[] => [
  ...new Set(codeFindingRefs(spec).map((ref) => ref.id)),
]
