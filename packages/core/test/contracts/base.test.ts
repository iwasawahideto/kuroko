import { describe, expect, it } from 'vitest'
import {
  AcceptanceCriterionBase,
  AssumptionBase,
  HumanGateBase,
  RubricBase,
  RubricDimensionBase,
  RunSnapshotBase,
  SpecBase,
  TriageResultBase,
} from '../../src'
import { humanGate, spec, triageResult } from '../fixtures'
import { expectValid } from '../helpers'

describe('Base schemas', () => {
  it('can be derived with omit / pick / partial for model output', () => {
    const SpecModelOutput = SpecBase.omit({ provenance: true, traceability: true })
    const { provenance: _p, traceability: _t, ...modelSpec } = spec()
    expect(expectValid(SpecModelOutput, modelSpec)).not.toHaveProperty('provenance')

    const TriageModelOutput = TriageResultBase.omit({ schemaVersion: true })
    const { schemaVersion: _s, ...modelTriage } = triageResult()
    expectValid(TriageModelOutput, modelTriage)

    const GateModelOutput = HumanGateBase.omit({ schemaVersion: true, id: true, runId: true })
    const { schemaVersion: _g, id: _i, runId: _r, ...modelGate } = humanGate()
    expectValid(GateModelOutput, modelGate)

    expect(() =>
      AcceptanceCriterionBase.pick({ given: true, when: true, then: true }),
    ).not.toThrow()
    expect(() => AssumptionBase.partial()).not.toThrow()
    expect(() => RubricDimensionBase.omit({ anchors: true })).not.toThrow()
    expect(() => RubricBase.omit({ schemaVersion: true })).not.toThrow()
    expect(() => RunSnapshotBase.pick({ id: true, status: true })).not.toThrow()
  })

  it('keeps refinements only on the published schemas', () => {
    const duplicated = {
      ...triageResult(),
      facts: [...triageResult().facts, ...triageResult().facts],
    }
    expect(TriageResultBase.safeParse(duplicated).success).toBe(true)
  })
})
