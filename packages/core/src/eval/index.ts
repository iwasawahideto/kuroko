import type { EvalScore, FeedbackInputInit, Spec } from '../contracts'
import { notImplemented } from '../errors'

export { defaultRubric, defineRubric } from './rubric'

export async function scoreSpec(_spec: Spec, _input?: FeedbackInputInit): Promise<EvalScore> {
  throw notImplemented('scoreSpec')
}

export async function runDataset(_options: { path: string }): Promise<EvalScore[]> {
  throw notImplemented('runDataset')
}
