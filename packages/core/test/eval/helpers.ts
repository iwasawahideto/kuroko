import { readFileSync } from 'node:fs'
import type { Rubric } from '../../src'
import { defaultRubric, type GoldenRecord, parseGoldenDataset } from '../../src/eval'

export const judgeOutput = (
  scores: Partial<Record<string, number>> = {},
  rubric: Rubric = defaultRubric,
) => ({
  dimensions: rubric.dimensions.map((dimension) => ({
    id: dimension.id,
    score: scores[dimension.id] ?? 4,
    rationale: `${dimension.id} の根拠`,
    evidence: ['AC-1'],
  })),
})

export const goldenFiles = (['dev', 'holdout'] as const).map((split) => ({
  name: `test/golden/${split}.jsonl`,
  text: readFileSync(new URL(`../golden/${split}.jsonl`, import.meta.url), 'utf8'),
  split,
}))

export const goldenRecords = (): GoldenRecord[] => parseGoldenDataset(goldenFiles).records
