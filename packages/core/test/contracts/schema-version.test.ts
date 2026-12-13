import { describe, expect, it } from 'vitest'
import type { ZodType } from 'zod'
import {
  CritiqueReport,
  EvalScore,
  FeedbackInput,
  HumanDecision,
  HumanGate,
  Rubric,
  RunEvent,
  RunResult,
  RunSnapshot,
  SCHEMA_VERSION,
  Spec,
  SpecDraft,
  TriageResult,
} from '../../src'
import {
  evalScore,
  feedbackInput,
  humanGate,
  rubricInit,
  runSnapshot,
  spec,
  triageResult,
} from '../fixtures'

const fixtures: [string, ZodType, Record<string, unknown>][] = [
  ['FeedbackInput', FeedbackInput, feedbackInput()],
  ['TriageResult', TriageResult, triageResult()],
  ['Spec', Spec, spec()],
  ['SpecDraft', SpecDraft, spec()],
  ['CritiqueReport', CritiqueReport, { schemaVersion: '1', findings: [] }],
  ['HumanGate', HumanGate, humanGate()],
  ['HumanDecision', HumanDecision, { type: 'answer', text: 'a' }],
  ['Rubric', Rubric, rubricInit()],
  ['EvalScore', EvalScore, evalScore()],
  ['RunEvent', RunEvent, runSnapshot().events[0] ?? {}],
  ['RunSnapshot', RunSnapshot, runSnapshot()],
  [
    'RunResult',
    RunResult,
    { schemaVersion: '1', status: 'failed', runId: 'r', reason: 'gate_timeout' },
  ],
]

describe('schemaVersion', () => {
  it('is fixed to "1"', () => {
    expect(SCHEMA_VERSION).toBe('1')
  })

  it.each(fixtures)(
    '%s outputs schemaVersion "1" and rejects other versions',
    (_, schema, value) => {
      const parsed = schema.parse(value) as { schemaVersion: unknown }
      expect(parsed.schemaVersion).toBe('1')
      expect(schema.safeParse({ ...value, schemaVersion: '2' }).success).toBe(false)
    },
  )
})
