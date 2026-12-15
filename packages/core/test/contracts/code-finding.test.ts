import { describe, expect, it } from 'vitest'
import { CodeFinding, CodeFindings, Spec } from '../../src'
import { spec } from '../fixtures'
import { expectInvalid, expectValid } from '../helpers'

const finding = () => ({
  id: 'K1',
  condition: 'subscription.planStartDate == null',
  values: [
    { value: 'null', result: 'ボタンを出さない' },
    { value: '日付あり', result: 'ボタンを出す' },
  ],
  location: 'src/web/PlanSection.tsx:57',
  history: { change: 'PR #402', intent: { statement: '開始前は変更させない', source: 'PR #402' } },
})

describe('CodeFinding', () => {
  it('fills relevance and alsoUsedAt, and records an unknown intent as null', () => {
    const parsed = expectValid(CodeFinding, { ...finding(), history: { intent: null } })
    expect(parsed).toMatchObject({
      relevance: 'relevant',
      alsoUsedAt: [],
      history: { intent: null },
    })
    expectInvalid(CodeFinding, { ...finding(), history: {} }, ['history', 'intent'])
  })

  it('takes ids with the K prefix only, so they never mix with fact ids', () => {
    expectValid(CodeFinding, { ...finding(), id: 'K12' })
    for (const id of ['F1', 'k1', 'K', 'K1a']) {
      expectInvalid(CodeFinding, { ...finding(), id }, ['id'])
    }
  })

  it('requires contextReason for a context branch and at least one value', () => {
    expectInvalid(CodeFinding, { ...finding(), relevance: 'context' }, ['contextReason'])
    expectValid(CodeFinding, {
      ...finding(),
      relevance: 'context',
      contextReason: '色だけを決める',
    })
    expectInvalid(CodeFinding, { ...finding(), values: [] }, ['values'])
  })
})

describe('CodeFindings', () => {
  it('rejects duplicate ids and an alsoUsedAt that points to an unknown finding', () => {
    expectInvalid(CodeFindings, [finding(), finding()], [1, 'id'])
    const elsewhere = { location: 'src/web/InvoiceList.tsx:31', area: '請求書一覧' }
    expectValid(CodeFindings, [
      { ...finding(), alsoUsedAt: [{ ...elsewhere, findingId: 'K2' }] },
      { ...finding(), id: 'K2' },
    ])
    expectInvalid(
      CodeFindings,
      [{ ...finding(), alsoUsedAt: [{ ...elsewhere, findingId: 'K9' }] }],
      [0, 'alsoUsedAt', 0, 'findingId'],
    )
  })
})

describe('Spec code finding references', () => {
  it('leaves codeFindingIds out of a spec that cites no code finding', () => {
    const parsed = expectValid(Spec, spec())
    expect(parsed.acceptanceCriteria[0]).not.toHaveProperty('codeFindingIds')
    expect(parsed.traceability).not.toHaveProperty('codeFindingIds')
  })
})
