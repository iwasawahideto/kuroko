import { readFileSync } from 'node:fs'
import { type GoldenRecord, parseGoldenDataset } from '../../src/eval'

export const goldenFiles = ['dev', 'holdout'].map((split) => ({
  name: `test/golden/${split}.jsonl`,
  text: readFileSync(new URL(`../golden/${split}.jsonl`, import.meta.url), 'utf8'),
}))

export const goldenRecords = (): GoldenRecord[] => parseGoldenDataset(goldenFiles).records
