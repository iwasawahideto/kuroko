import { notImplemented } from '../errors'
import type { EvalScore, FeedbackInput, Spec } from '../types'

export async function scoreSpec(_spec: Spec, _input?: FeedbackInput): Promise<EvalScore> {
  throw notImplemented('scoreSpec')
}

export async function runDataset(_options: { path: string }): Promise<EvalScore[]> {
  throw notImplemented('runDataset')
}
