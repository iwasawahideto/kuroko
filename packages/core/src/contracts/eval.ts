import { z } from 'zod'
import { checkUniqueIds, schemaVersion, schemaVersionWithDefault } from './common'
import { RUBRIC_WEIGHT_TOLERANCE } from './limits'

export const RubricAnchorScore = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
])
export type RubricAnchorScore = z.infer<typeof RubricAnchorScore>

export const RubricAnchor = z.object({
  score: RubricAnchorScore,
  description: z.string(),
})
export type RubricAnchor = z.infer<typeof RubricAnchor>

export const RubricDimensionBase = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** 重み（0〜1）。全軸の合計は 1.0 */
  weight: z.number().min(0).max(1),
  /** 0〜4 点それぞれのアンカー文（5件、点数の重複なし） */
  anchors: z.array(RubricAnchor).length(5),
})

export const RubricDimension = RubricDimensionBase.superRefine((dimension, ctx) => {
  const scores = new Set(dimension.anchors.map((anchor) => anchor.score))
  if (scores.size !== dimension.anchors.length) {
    ctx.addIssue({
      code: 'custom',
      message: 'Anchors must cover each score from 0 to 4 exactly once',
      path: ['anchors'],
    })
  }
})
export type RubricDimension = z.infer<typeof RubricDimension>

export const RubricBase = z.object({
  schemaVersion: schemaVersionWithDefault,
  id: z.string(),
  version: z.string(),
  dimensions: z.array(RubricDimension).min(3),
  passThreshold: z.number().min(0).max(1).default(0.8),
  minDimensionScore: z.number().int().min(0).max(4).default(2),
})

export const Rubric = RubricBase.superRefine((rubric, ctx) => {
  checkUniqueIds(ctx, rubric.dimensions, ['dimensions'])
  const total = rubric.dimensions.reduce((sum, dimension) => sum + dimension.weight, 0)
  if (Math.abs(total - 1) > RUBRIC_WEIGHT_TOLERANCE) {
    ctx.addIssue({
      code: 'custom',
      message: `Dimension weights must sum to 1.0 (±${RUBRIC_WEIGHT_TOLERANCE}), got ${total}`,
      path: ['dimensions'],
    })
  }
})
export type Rubric = z.infer<typeof Rubric>
export type RubricInit = z.input<typeof Rubric>

export const DimensionScore = z.object({
  id: z.string(),
  score: z.number().int().min(0).max(4),
  rationale: z.string(),
  evidence: z.array(z.string()).default([]),
})
export type DimensionScore = z.infer<typeof DimensionScore>

export const DeterministicChecks = z.object({
  schemaValid: z.boolean(),
  acCount: z.number().int(),
  hasOutOfScope: z.boolean(),
  hasPriorityRules: z.boolean(),
  untestableAcs: z.array(z.string()),
  unsupportedClaims: z.array(z.string()),
  traceabilityComplete: z.boolean(),
})
export type DeterministicChecks = z.infer<typeof DeterministicChecks>

export const EvalScore = z.object({
  schemaVersion,
  specId: z.string(),
  rubricId: z.string(),
  rubricVersion: z.string(),
  weightedScore: z.number().min(0).max(1),
  /** 素点の満点 */
  maxTotal: z.number(),
  dimensions: z.array(DimensionScore),
  deterministic: DeterministicChecks,
  passed: z.boolean(),
  judge: z.object({ modelId: z.string(), promptVersion: z.string() }),
})
export type EvalScore = z.infer<typeof EvalScore>
