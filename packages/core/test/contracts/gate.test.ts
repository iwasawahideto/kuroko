import { describe, expect, it } from 'vitest'
import { DecisionRecord, HumanDecision, HumanGate } from '../../src'
import { HUMAN_GATE_MAX_OPTIONS } from '../../src/contracts/limits'
import { humanGate } from '../fixtures'
import { expectInvalid, expectValid } from '../helpers'

const option = (id: string, recommended = false) => ({
  id,
  label: id,
  consequences: `${id} を選ぶと変わること`,
  recommended,
})

describe('HumanGate', () => {
  it('accepts a valid gate', () => {
    const parsed = expectValid(HumanGate, humanGate())
    expect(parsed.defaultOnTimeout).toBeUndefined()
  })

  it('rejects 1 option and 5 options', () => {
    expectInvalid(HumanGate, { ...humanGate(), options: [option('A', true)] }, ['options'])
    const five = ['A', 'B', 'C', 'D', 'E'].map((id) => option(id))
    expect(five.length).toBe(HUMAN_GATE_MAX_OPTIONS + 1)
    expectInvalid(HumanGate, { ...humanGate(), options: five }, ['options'])
  })

  it('accepts 4 options with no recommendation', () => {
    expectValid(HumanGate, {
      ...humanGate(),
      options: ['A', 'B', 'C', 'D'].map((id) => option(id)),
    })
  })

  it('rejects two recommended options', () => {
    expectInvalid(HumanGate, { ...humanGate(), options: [option('A', true), option('B', true)] }, [
      'options',
    ])
  })

  it('rejects duplicate option ids', () => {
    expectInvalid(HumanGate, { ...humanGate(), options: [option('A'), option('A')] }, [
      'options',
      1,
      'id',
    ])
  })

  it('allows a missing_info gate without options but not other kinds', () => {
    expectValid(HumanGate, { ...humanGate(), kind: 'missing_info', options: [] })
    expectValid(HumanGate, { ...humanGate(), kind: 'missing_info', options: [option('A')] })
    expectInvalid(HumanGate, { ...humanGate(), kind: 'scope', options: [] }, ['options'])
    const five = ['A', 'B', 'C', 'D', 'E'].map((id) => option(id))
    expectInvalid(HumanGate, { ...humanGate(), kind: 'missing_info', options: five }, ['options'])
  })

  it('rejects defaultOnTimeout pointing to an unknown option', () => {
    expectValid(HumanGate, { ...humanGate(), defaultOnTimeout: { optionId: 'A' } })
    expectInvalid(HumanGate, { ...humanGate(), defaultOnTimeout: { optionId: 'Z' } }, [
      'defaultOnTimeout',
      'optionId',
    ])
  })

  it('rejects a non-blocking risk gate', () => {
    expectValid(HumanGate, { ...humanGate(), kind: 'risk', blocking: true })
    expectInvalid(HumanGate, { ...humanGate(), kind: 'risk', blocking: false }, ['blocking'])
  })

  it('rejects a title over 80 characters', () => {
    expectInvalid(HumanGate, { ...humanGate(), title: 'あ'.repeat(81) }, ['title'])
  })
})

describe('HumanDecision', () => {
  it.each([
    { type: 'choose', optionId: 'A', comment: '推奨どおり', decidedBy: 'pm@example.com' },
    { type: 'answer', text: '管理者のみです' },
    { type: 'edit', patch: 'AC-1 の then を修正' },
    { type: 'reject', reason: '今期はやらない' },
  ])('accepts $type and fills schemaVersion', (decision) => {
    expect(expectValid(HumanDecision, decision).schemaVersion).toBe('1')
  })

  it('rejects an unknown type and a choose without optionId', () => {
    expectInvalid(HumanDecision, { type: 'approve' })
    expectInvalid(HumanDecision, { type: 'choose' }, ['optionId'])
  })
})

describe('DecisionRecord', () => {
  const record = {
    gateId: 'gate-1',
    gateKind: 'decision',
    decision: { type: 'choose', optionId: 'A', decidedBy: 'pm@example.com' },
    decidedAt: '2026-12-01T00:00:00.000Z',
  }

  it('records a human decision and defaults auto to false', () => {
    const parsed = expectValid(DecisionRecord, record)
    expect(parsed.auto).toBe(false)
    expect(parsed.decision.schemaVersion).toBe('1')
    expect(expectValid(DecisionRecord, { ...record, auto: true }).auto).toBe(true)
  })

  it('rejects a record without gateId, an unknown gate kind and a non-ISO timestamp', () => {
    const { gateId: _, ...withoutGateId } = record
    expectInvalid(DecisionRecord, withoutGateId, ['gateId'])
    expectInvalid(DecisionRecord, { ...record, gateKind: 'approval' }, ['gateKind'])
    expectInvalid(DecisionRecord, { ...record, decidedAt: 'now' }, ['decidedAt'])
  })
})
