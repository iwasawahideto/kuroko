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
  /** 点数（0〜4） */
  score: RubricAnchorScore,
  /** その点数に当たる具体例 */
  description: z.string(),
})
export type RubricAnchor = z.infer<typeof RubricAnchor>

export const RubricDimensionBase = z.object({
  /** 評価軸の ID */
  id: z.string(),
  /** 評価軸の名前 */
  name: z.string(),
  /** 何を見るか */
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
  /** 契約のバージョン。省略時は '1' */
  schemaVersion: schemaVersionWithDefault,
  /** ルーブリックの ID */
  id: z.string(),
  /** ルーブリック自体の版 */
  version: z.string(),
  /** 評価軸（3件以上） */
  dimensions: z.array(RubricDimension).min(3),
  /** 合格に必要な重み付きスコア（0〜1） */
  passThreshold: z.number().min(0).max(1).default(0.8),
  /** 全軸に求める最低点（0〜4） */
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
  /** 評価軸の ID */
  id: z.string(),
  /** 点数（0〜4） */
  score: z.number().int().min(0).max(4),
  /** 採点理由 */
  rationale: z.string(),
  /** 根拠（原文の引用・要素 ID） */
  evidence: z.array(z.string()).default([]),
})
export type DimensionScore = z.infer<typeof DimensionScore>

export const DeterministicChecks = z.object({
  /** スキーマ検証を通ったか */
  schemaValid: z.boolean(),
  /** 完了条件の件数 */
  acCount: z.number().int(),
  /** 非対象が1件以上あるか */
  hasOutOfScope: z.boolean(),
  /** 優先ルールが1件以上あるか */
  hasPriorityRules: z.boolean(),
  /** 検証不能と判定された完了条件の ID */
  untestableAcs: z.array(z.string()),
  /** 原文に根拠のない主張 */
  unsupportedClaims: z.array(z.string()),
  /** traceability が欠けなく繋がっているか */
  traceabilityComplete: z.boolean(),
})
export type DeterministicChecks = z.infer<typeof DeterministicChecks>

export const EvalScore = z.object({
  /** 契約のバージョン */
  schemaVersion,
  /** 採点した Spec の ID */
  specId: z.string(),
  /** 使ったルーブリックの ID */
  rubricId: z.string(),
  /** 使ったルーブリックの版 */
  rubricVersion: z.string(),
  /** 重み付きスコア（0〜1） */
  weightedScore: z.number().min(0).max(1),
  /** 素点の満点 */
  maxTotal: z.number(),
  /** 軸ごとの採点 */
  dimensions: z.array(DimensionScore),
  /** 決定論チェックの結果 */
  deterministic: DeterministicChecks,
  /** 合否 */
  passed: z.boolean(),
  /** 採点に使ったモデルとプロンプト */
  judge: z.object({ modelId: z.string(), promptVersion: z.string() }),
})
export type EvalScore = z.infer<typeof EvalScore>
