import { describe, expect, it } from 'vitest'
import {
  AcceptanceCriterion,
  Assumption,
  Constraint,
  OutOfScope,
  PriorityRule,
  Prohibition,
  Spec,
  SpecDraft,
  specLint,
} from '../../src'
import { provisionalAnswer, spec } from '../fixtures'
import { expectInvalid, expectValid } from '../helpers'

const ac = () => spec().acceptanceCriteria[0]

describe('AcceptanceCriterion', () => {
  it('accepts a metric criterion with a metric', () => {
    expectValid(AcceptanceCriterion, {
      ...ac(),
      verification: 'metric',
      metric: { name: 'manual_fix_count', target: 0, window: '7d' },
    })
  })

  it('requires metric when verification is metric', () => {
    expectInvalid(AcceptanceCriterion, { ...ac(), verification: 'metric' }, ['metric'])
  })

  it('requires at least one fact reference', () => {
    expectInvalid(AcceptanceCriterion, { ...ac(), factIds: [] }, ['factIds'])
  })
})

describe('OutOfScope / Constraint / PriorityRule', () => {
  it('accepts valid items', () => {
    expectValid(OutOfScope, spec().outOfScope[0])
    expectValid(Constraint, spec().constraints[0])
    expectValid(PriorityRule, spec().priorityRules[0])
  })

  it('rejects missing reason, unknown kind and missing rationale', () => {
    expectInvalid(OutOfScope, { id: 'O', statement: 's' }, ['reason'])
    expectInvalid(Constraint, { id: 'C', statement: 's', kind: 'political' }, ['kind'])
    expectInvalid(PriorityRule, { id: 'P', when: 'w', prefer: 'p' }, ['rationale'])
  })
})

describe('Prohibition', () => {
  it('accepts an item with or without a reason', () => {
    expectValid(Prohibition, { id: 'PH-1', statement: '既存の API のレスポンス形式を変えない' })
    expectValid(Prohibition, {
      id: 'PH-1',
      statement: '新しい依存を足さない',
      reason: '顧客が今の構成のままでよいと言った',
    })
  })

  it('requires a statement', () => {
    expectInvalid(Prohibition, { id: 'PH-1' }, ['statement'])
  })
})

describe('Assumption', () => {
  const base = {
    id: 'A1',
    statement: 's',
    source: 'inferred',
    riskIfWrong: 'high',
    needsConfirmation: true,
  } as const

  it('accepts an inferred high-risk assumption that needs confirmation', () => {
    expectValid(Assumption, base)
    expectValid(Assumption, { ...base, source: 'stated_by_customer', needsConfirmation: false })
  })

  it('rejects an inferred high-risk assumption without needsConfirmation', () => {
    expectInvalid(Assumption, { ...base, needsConfirmation: false }, ['needsConfirmation'])
  })

  it('accepts a provisional answer with one to three alternatives', () => {
    const answer = provisionalAnswer()
    const alternative = answer.proposal?.alternatives[0]
    expectValid(Assumption, answer)
    expectInvalid(Assumption, { ...answer, proposal: { ...answer.proposal, alternatives: [] } }, [
      'proposal',
      'alternatives',
    ])
    expectInvalid(
      Assumption,
      { ...answer, proposal: { ...answer.proposal, alternatives: Array(4).fill(alternative) } },
      ['proposal', 'alternatives'],
    )
    expectInvalid(
      Assumption,
      { ...answer, proposal: { question: 'q', alternatives: [alternative] } },
      ['proposal', 'effort'],
    )
  })
})

describe('Spec', () => {
  it('accepts a valid spec', () => {
    expectValid(Spec, spec())
  })

  it('rejects zero acceptance criteria, outOfScope and priorityRules', () => {
    expectInvalid(Spec, { ...spec(), acceptanceCriteria: [] }, ['acceptanceCriteria'])
    expectInvalid(Spec, { ...spec(), outOfScope: [] }, ['outOfScope'])
    expectInvalid(Spec, { ...spec(), priorityRules: [] }, ['priorityRules'])
  })

  it('accepts a light spec with one priority rule and without the optional lists', () => {
    const {
      constraints: _constraints,
      affectedAreas: _affectedAreas,
      risks: _risks,
      dependencies: _dependencies,
      testPlan: _testPlan,
      ...light
    } = spec()
    const parsed = Spec.parse({ ...light, priorityRules: spec().priorityRules.slice(0, 1) })
    expect(parsed).toMatchObject({
      constraints: [],
      affectedAreas: [],
      risks: [],
      dependencies: [],
      testPlan: [],
    })
    expect(specLint(parsed).filter((issue) => issue.severity === 'error')).toEqual([])
  })

  it('rejects missing or empty traceability', () => {
    const { traceability: _, ...withoutTraceability } = spec()
    expectInvalid(Spec, withoutTraceability, ['traceability'])
    expectInvalid(Spec, { ...spec(), traceability: { feedbackIds: ['T'], factIds: [] } }, [
      'traceability',
      'factIds',
    ])
  })

  it('rejects nested refinement failures', () => {
    const invalid = spec()
    invalid.assumptions = [
      {
        id: 'A',
        statement: 's',
        source: 'inferred',
        riskIfWrong: 'high',
        needsConfirmation: false,
      },
    ]
    expectInvalid(Spec, invalid, ['assumptions', 0, 'needsConfirmation'])
  })

  it('enforces length limits and version', () => {
    expectInvalid(Spec, { ...spec(), title: 'あ'.repeat(121) }, ['title'])
    expectInvalid(Spec, { ...spec(), problemStatement: 'あ'.repeat(401) }, ['problemStatement'])
    expectInvalid(Spec, { ...spec(), version: 0 }, ['version'])
  })

  it('rejects duplicate ids and test plans for unknown criteria', () => {
    const base = spec()
    const [ac] = base.acceptanceCriteria
    const [goal] = base.goals
    if (!ac || !goal) throw new Error('fixture')
    expectInvalid(Spec, { ...base, acceptanceCriteria: [ac, ac] }, ['acceptanceCriteria', 1, 'id'])
    expectInvalid(Spec, { ...base, goals: [goal, goal] }, ['goals', 1, 'id'])
    expectInvalid(Spec, { ...base, testPlan: [{ criterionId: 'AC-9', approach: 'a' }] }, [
      'testPlan',
      0,
      'criterionId',
    ])
    const { provenance: _, ...draft } = base
    expectInvalid(SpecDraft, { ...draft, testPlan: [{ criterionId: 'AC-9', approach: 'a' }] }, [
      'testPlan',
      0,
      'criterionId',
    ])
  })

  it('leaves prohibitions undefined when a spec has none, without adding an empty list', () => {
    const parsed = expectValid(Spec, spec())
    expect(parsed.prohibitions).toBeUndefined()
    expect(parsed).not.toHaveProperty('prohibitions')
    expect(Spec.parse(JSON.parse(JSON.stringify(parsed)))).not.toHaveProperty('prohibitions')
    expect(parsed.schemaVersion).toBe('1')
  })

  it('accepts prohibitions, an empty list included, and rejects duplicate ids', () => {
    const prohibition = { id: 'PH-1', statement: '既存の CSV 列名を変えない' }
    expect(expectValid(Spec, { ...spec(), prohibitions: [prohibition] }).prohibitions).toEqual([
      prohibition,
    ])
    expect(expectValid(Spec, { ...spec(), prohibitions: [] }).prohibitions).toEqual([])
    expectInvalid(Spec, { ...spec(), prohibitions: [prohibition, prohibition] }, [
      'prohibitions',
      1,
      'id',
    ])
    const { provenance: _, ...draft } = spec()
    expectInvalid(SpecDraft, { ...draft, prohibitions: [prohibition, prohibition] }, [
      'prohibitions',
      1,
      'id',
    ])
  })

  it('accepts handoffs with or without an owner, and rejects duplicate ids', () => {
    const handoff = { id: 'HO-1', statement: 'ヘルプ記事に有効期限を書く', owner: 'サポートチーム' }
    expect(expectValid(Spec, spec())).not.toHaveProperty('handoffs')
    expect(
      expectValid(Spec, { ...spec(), handoffs: [handoff, { id: 'HO-2', statement: '告知を出す' }] })
        .handoffs,
    ).toEqual([handoff, { id: 'HO-2', statement: '告知を出す' }])
    expectInvalid(Spec, { ...spec(), handoffs: [handoff, handoff] }, ['handoffs', 1, 'id'])
  })

  it('requires provenance, which SpecDraft omits', () => {
    const { provenance: _, ...draft } = spec()
    expectInvalid(Spec, draft, ['provenance'])
    expect(expectValid(SpecDraft, draft)).not.toHaveProperty('provenance')
  })
})
