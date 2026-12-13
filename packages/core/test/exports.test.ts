import { describe, expect, it } from 'vitest'
import * as core from '../src'

describe('root exports', () => {
  it('exposes every contract schema from the package root', () => {
    const exported = new Map(Object.entries(core))
    for (const name of [
      'FeedbackSource',
      'FeedbackInput',
      'Evidence',
      'Fact',
      'Problem',
      'Unknown',
      'TriageResult',
      'AcceptanceCriterion',
      'OutOfScope',
      'Constraint',
      'PriorityRule',
      'Assumption',
      'Spec',
      'SpecDraft',
      'CritiqueReport',
      'HumanGate',
      'HumanDecision',
      'RubricDimension',
      'Rubric',
      'EvalScore',
      'RunStatus',
      'RunEvent',
      'RunSnapshot',
      'RunResult',
      'RunFailureReason',
    ]) {
      expect(exported.get(name), name).toHaveProperty('safeParse')
    }
  })

  it('exposes the facade', () => {
    expect(core.createReqPmAgent).toBeTypeOf('function')
    expect(core.defineRubric).toBeTypeOf('function')
    expect(core.validateSpec).toBeTypeOf('function')
    expect(core.specLint).toBeTypeOf('function')
    expect(core.KurokoError).toBeTypeOf('function')
    expect(core.isKurokoError).toBeTypeOf('function')
  })
})
