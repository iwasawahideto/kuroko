import type { EvalScore, FeedbackInputInit, Spec } from '../contracts'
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
export { defaultRubric, defineRubric } from './rubric'

export async function scoreSpec(_spec: Spec, _input?: FeedbackInputInit): Promise<EvalScore> {
  throw notImplemented('scoreSpec')
}

export async function runDataset(_options: { path: string }): Promise<EvalScore[]> {
  throw notImplemented('runDataset')
}
