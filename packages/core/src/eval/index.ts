import type { EvalScore } from '../contracts'
import { notImplemented } from '../errors'

export {
  type CheckSpecOptions,
  checkSpec,
  type DeterministicReport,
  type EvalIssue,
  type EvalIssueCode,
} from './deterministic'
export {
  GoldenExpectations,
  type GoldenExpectationsInit,
  type GoldenParseError,
  type GoldenParseResult,
  GoldenRecord,
  type GoldenRecordInit,
  type GoldenSource,
  GoldenSplit,
  parseGoldenDataset,
} from './golden'
export { JUDGE_PROMPT_VERSION } from './prompts'
export { defaultRubric, defineRubric } from './rubric'
export { type ScoreSpecOptions, scoreSpec } from './score'

export async function runDataset(_options: { path: string }): Promise<EvalScore[]> {
  throw notImplemented('runDataset')
}
