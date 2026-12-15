import { describe, expect, expectTypeOf, it } from 'vitest'
import * as core from '../src'
import { scoreSpec } from '../src/eval'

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
      'Prohibition',
      'DecisionRow',
      'Scenario',
      'PriorityRule',
      'CodeFinding',
      'CodeFindings',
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
    expect(core.formatSpecMarkdown).toBeTypeOf('function')
    expect(core.formatSpecJson).toBeTypeOf('function')
    expect(core.KurokoError).toBeTypeOf('function')
    expect(core.isKurokoError).toBeTypeOf('function')
  })

  it('keeps tuning constants internal', () => {
    const exported = new Set(Object.keys(core))
    for (const name of [
      'SCOPE_CREEP_MIN_COVERAGE',
      'MAX_MISSING_COMBINATIONS',
      'MAX_COVERAGE_STEPS',
      'HUMAN_GATE_MIN_OPTIONS',
      'HUMAN_GATE_MAX_OPTIONS',
      'RUBRIC_WEIGHT_TOLERANCE',
    ]) {
      expect(exported.has(name), name).toBe(false)
    }
    expectTypeOf(core.UNVERIFIABLE_TERMS).toEqualTypeOf<readonly string[]>()
  })

  it('keeps the eval subpath free of tuning constants and internals', async () => {
    const evalExports = new Set(Object.keys(await import('../src/eval')))
    for (const name of [
      'defineRubric',
      'EXPECTATION_MIN_COVERAGE',
      'REGRESSION_MAX_DROP',
      'CASE_REGRESSION_MAX_DROP',
      'summarize',
      'JUDGE_PROMPT_VERSION',
      'GoldenSplit',
      'GoldenExpectations',
      'evaluateSpec',
    ]) {
      expect(evalExports.has(name), name).toBe(false)
    }
    expect([...evalExports].sort()).toEqual([
      'EvalBaseline',
      'GoldenRecord',
      'checkCaseRegression',
      'checkRegression',
      'checkSpec',
      'createEvalBaseline',
      'defaultRubric',
      'evaluateGate',
      'formatEvalReport',
      'parseGoldenDataset',
      'runDataset',
      'scoreSpec',
    ])
  })

  it('aligns option and input types across entry points', () => {
    expectTypeOf<core.ValidateSpecOptions>().not.toHaveProperty('phase')
    expectTypeOf(scoreSpec).parameter(1).toEqualTypeOf<core.FeedbackInputInit | undefined>()
  })
})
