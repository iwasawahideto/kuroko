import { describe, expect, it } from 'vitest'
import { formatRequesterConfirmation, isRequesterGate, SpecDraft } from '../../src'
import { checkSpec, parseGoldenDataset } from '../../src/eval'
import { reviewGate } from '../../src/pipeline/gates'
import { triageResult } from '../fixtures'
import { codeWordsIn } from '../helpers'
import { goldenFiles } from './helpers'

const line = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: 'gd-x',
    split: 'dev',
    feedback: { source: { kind: 'chat' }, text: '通知が届きません' },
    expectations: {},
    ...overrides,
  })

describe('parseGoldenDataset', () => {
  it('parses JSONL, skips blank lines and fills defaults', () => {
    const { records, errors } = parseGoldenDataset(`${line()}\n\n${line({ id: 'gd-y' })}\r\n`)
    expect(errors).toEqual([])
    expect(records.map((r) => r.id)).toEqual(['gd-x', 'gd-y'])
    expect(records[0]).toMatchObject({
      tags: [],
      expectations: { mustHaveFacts: [], mustAsk: [], mustNotClaim: [], expectedOutOfScope: [] },
      feedback: { schemaVersion: '1', attachments: [], meta: {} },
    })
  })

  it('reports invalid JSON and schema errors with their line numbers', () => {
    const { records, errors } = parseGoldenDataset([
      { name: 'a.jsonl', text: `${line()}\n{not json` },
      {
        name: 'b.jsonl',
        text: line({ id: 'gd-z', split: 'test', expectations: { mustAsk: [''] } }),
      },
    ])
    expect(records.map((r) => r.id)).toEqual(['gd-x'])
    expect(errors).toEqual([
      expect.objectContaining({
        source: 'a.jsonl',
        line: 2,
        message: expect.stringContaining('invalid JSON'),
      }),
      expect.objectContaining({
        source: 'b.jsonl',
        line: 1,
        message: expect.stringContaining('split'),
      }),
      expect.objectContaining({
        source: 'b.jsonl',
        line: 1,
        message: expect.stringContaining('expectations.mustAsk.0'),
      }),
    ])
  })

  it('takes the split from the source and rejects a line that disagrees with it', () => {
    const { split: _split, ...rest } = JSON.parse(line()) as Record<string, unknown>
    const { records, errors } = parseGoldenDataset([
      { name: 'holdout.jsonl', split: 'holdout', text: JSON.stringify(rest) },
      { name: 'dev.jsonl', split: 'dev', text: line({ id: 'gd-y', split: 'holdout' }) },
      { name: 'other.jsonl', text: JSON.stringify({ ...rest, id: 'gd-z' }) },
    ])
    expect(records.map((r) => [r.id, r.split])).toEqual([['gd-x', 'holdout']])
    expect(errors).toEqual([
      {
        source: 'dev.jsonl',
        line: 1,
        message: 'split: "holdout" does not match the source split "dev"',
      },
      { source: 'other.jsonl', line: 1, message: 'split: required when the source has no split' },
    ])
  })

  it('rejects duplicate ids across files', () => {
    const { records, errors } = parseGoldenDataset([
      { name: 'a.jsonl', text: line() },
      { name: 'b.jsonl', text: `\n${line()}` },
    ])
    expect(records).toHaveLength(1)
    expect(errors).toEqual([
      { source: 'b.jsonl', line: 2, message: 'duplicate id "gd-x" (first seen at a.jsonl:1)' },
    ])
  })
})

describe('test/golden', () => {
  it('parses every synthetic record, and its ideal specs pass every check', () => {
    const { records, errors } = parseGoldenDataset(goldenFiles)
    expect(errors).toEqual([])
    expect(records.length).toBeGreaterThanOrEqual(10)
    for (const record of records) expect(record.tags, record.id).toContain('synthetic')
    expect(records.some((r) => r.idealSpec === undefined)).toBe(true)
    const ideal = records.filter((r) => r.idealSpec !== undefined)
    expect(ideal.length).toBeGreaterThanOrEqual(3)
    for (const record of ideal) {
      const report = checkSpec(record.idealSpec, {
        phase: 'draft',
        feedback: { text: record.feedback.text },
        expectations: record.expectations,
        ...(record.codeFindings && { codeFindings: record.codeFindings }),
        ...(record.tickets && { tickets: record.tickets }),
      })
      expect(report.issues, record.id).toEqual([])
    }
  })

  it('pins the original ticket of a duplicate and keeps the outside work out of the acceptance criteria', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const byId = (id: string) => {
      const record = records.find((r) => r.id === id)
      if (!record?.idealSpec) throw new Error(id)
      return { record, ideal: SpecDraft.parse(record.idealSpec) }
    }
    const codesOf = (spec: SpecDraft, options: Parameters<typeof checkSpec>[1]) =>
      checkSpec(spec, { phase: 'draft', ...options }).issues.map((issue) => issue.code)

    const duplicate = byId('gd-014')
    const { expectations, tickets } = duplicate.record
    expect(expectations.expectedRelatedTickets).toEqual(['TKT-482'])
    expect(codesOf({ ...duplicate.ideal, relatedTickets: [] }, { expectations })).toEqual([
      'EXPECTED_RELATED_TICKET_MISSING',
    ])
    expect(
      codesOf(duplicate.ideal, { tickets: (tickets ?? []).filter((t) => t.id !== 'TKT-482') }),
    ).toEqual(['TICKET_UNKNOWN'])

    const mixed = byId('gd-015')
    const [first, ...rest] = mixed.ideal.acceptanceCriteria
    if (!first) throw new Error('gd-015')
    const helpInAc: SpecDraft = {
      ...mixed.ideal,
      handoffs: undefined,
      acceptanceCriteria: [
        first,
        ...rest,
        { ...first, id: 'AC-9', then: 'ヘルプ記事に有効期限が7日と書いてある' },
      ],
    }
    expect(codesOf(helpInAc, { expectations: mixed.record.expectations })).toEqual([
      'EXPECTED_HANDOFF_MISSING',
      'HANDOFF_IN_ACCEPTANCE_CRITERIA',
    ])
  })

  it('keeps records whose code findings break what the request takes for granted', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const withCode = records.filter((record) => record.codeFindings !== undefined)
    expect(withCode.every((record) => record.tags.includes('code-findings'))).toBe(true)
    const premise = withCode.filter((record) => record.idealSpec !== undefined)
    expect(premise.length).toBeGreaterThanOrEqual(1)
    const mislabeled = premise.filter((record) => {
      const context = new Set(
        (record.codeFindings ?? []).filter((f) => f.relevance === 'context').map((f) => f.id),
      )
      return SpecDraft.parse(record.idealSpec).openQuestions.some(
        (q) => q.blocking && (q.codeFindingIds ?? []).some((id) => context.has(id)),
      )
    })
    expect(mislabeled.some((record) => record.split === 'holdout')).toBe(true)
    for (const record of premise) {
      const ideal = SpecDraft.parse(record.idealSpec)
      const findings = record.codeFindings ?? []
      expect(
        ideal.acceptanceCriteria.some((ac) => (ac.codeFindingIds ?? []).length > 0),
        record.id,
      ).toBe(true)
      expect(
        [
          ...ideal.openQuestions.filter((q) => q.blocking),
          ...ideal.assumptions.filter((a) => a.needsConfirmation && a.proposal),
        ].some((item) => (item.codeFindingIds ?? []).length > 0),
        record.id,
      ).toBe(true)
      const options = {
        phase: 'draft' as const,
        feedback: { text: record.feedback.text },
        expectations: record.expectations,
      }
      expect(checkSpec(ideal, { ...options, codeFindings: findings }).issues, record.id).toEqual([])
      const cited = ideal.traceability.codeFindingIds?.[0]
      expect(
        checkSpec(ideal, {
          ...options,
          codeFindings: findings.filter((finding) => finding.id !== cited),
        }).issues.map((issue) => issue.code),
        record.id,
      ).toContain('CODE_FINDING_UNKNOWN')
    }
  })

  it('gives the ideal specs with code findings a decision table whose gaps are errors', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const tabled = records.filter((r) => r.idealSpec !== undefined && r.codeFindings !== undefined)
    expect(tabled.map((r) => r.id)).toEqual(['gd-012', 'gd-107'])
    for (const record of tabled) {
      const ideal = SpecDraft.parse(record.idealSpec)
      expect(ideal.scenarios?.length, record.id).toBeGreaterThan(0)
      expect(
        ideal.decisionTable?.some((row) => (row.covers ?? []).length > 0),
        record.id,
      ).toBe(true)
      for (const row of ideal.decisionTable ?? []) {
        const others = (ids: readonly string[]) => ids.filter((id) => id !== row.id)
        const report = checkSpec(
          {
            ...ideal,
            decisionTable: ideal.decisionTable?.filter((r) => r.id !== row.id),
            scenarios: ideal.scenarios
              ?.map((s) => ({ ...s, decisionRowIds: others(s.decisionRowIds) }))
              .filter((s) => s.decisionRowIds.length > 0),
            acceptanceCriteria: ideal.acceptanceCriteria.map((ac) => ({
              ...ac,
              decisionRowIds: others(ac.decisionRowIds ?? []),
            })),
          },
          { phase: 'draft', ...(record.codeFindings && { codeFindings: record.codeFindings }) },
        )
        expect(report.passed, `${record.id} without ${row.id}`).toBe(false)
        expect(
          report.issues.map((issue) => issue.code),
          `${record.id} without ${row.id}`,
        ).toContain('DECISION_COMBINATION_MISSING')
      }
    }
  })

  it('settles the split point of gd-012 with the requester in one round trip, in words without code', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const ideal = SpecDraft.parse(records.find((r) => r.id === 'gd-012')?.idealSpec)
    expect(ideal.openQuestions.filter((q) => q.blocking)).toEqual([])
    const candidate = reviewGate({
      draft: ideal,
      triage: triageResult(),
      critique: { schemaVersion: '1', findings: [] },
      language: 'ja',
      hasCodeFindings: true,
    })
    expect(candidate && isRequesterGate(candidate)).toBe(true)
    expect(candidate?.kind).toBe('risk')
    const text = formatRequesterConfirmation(ideal)
    expect(codeWordsIn(text)).toEqual([])
    expect(text).toContain('プランが始まる前の契約でも「プランを変更」ボタンを出しますか？')
  })

  it('reads the ideal specs without code findings, which have no decision table, as before', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const plain = records.filter((r) => r.idealSpec !== undefined && r.codeFindings === undefined)
    expect(plain.length).toBeGreaterThanOrEqual(3)
    for (const record of plain) {
      expect(record.idealSpec, record.id).not.toHaveProperty('decisionTable')
      expect(record.idealSpec, record.id).not.toHaveProperty('scenarios')
      const draft = SpecDraft.parse(record.idealSpec)
      expect(draft.decisionTable, record.id).toBeUndefined()
      expect(draft.scenarios, record.id).toBeUndefined()
    }
  })

  it('reads the ideal specs written before prohibitions existed without rewriting them', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const before = ['gd-001', 'gd-003', 'gd-008', 'gd-009', 'gd-010', 'gd-101', 'gd-102', 'gd-106']
    for (const id of before) {
      const record = records.find((r) => r.id === id)
      expect(record?.idealSpec, id).toBeDefined()
      expect(record?.idealSpec, id).not.toHaveProperty('prohibitions')
      const draft = SpecDraft.parse(record?.idealSpec)
      expect(draft.prohibitions, id).toBeUndefined()
      expect(draft.schemaVersion, id).toBe('1')
    }
  })

  it('keeps an ideal spec whose prohibitions use a forbidden claim, which fails only as a constraint', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const prohibited = records.filter((record) => {
      if (record.idealSpec === undefined) return false
      const statements = (SpecDraft.parse(record.idealSpec).prohibitions ?? []).map(
        (p) => p.statement,
      )
      return record.expectations.mustNotClaim.some((phrase) =>
        statements.some((statement) => statement.includes(phrase)),
      )
    })
    expect(prohibited.length).toBeGreaterThanOrEqual(1)
    expect(prohibited.every((record) => record.split === 'dev')).toBe(true)
    for (const record of prohibited) {
      const ideal = SpecDraft.parse(record.idealSpec)
      const options = {
        phase: 'draft' as const,
        feedback: { text: record.feedback.text },
        expectations: record.expectations,
      }
      expect(checkSpec(ideal, options).issues, record.id).toEqual([])
      const asConstraints: SpecDraft = {
        ...ideal,
        prohibitions: undefined,
        constraints: [
          ...ideal.constraints,
          ...(ideal.prohibitions ?? []).map((p, i) => ({
            id: `C9${i}`,
            statement: p.statement,
            kind: 'business' as const,
          })),
        ],
      }
      expect(
        checkSpec(asConstraints, options).issues.map((issue) => issue.code),
        record.id,
      ).toContain('CLAIM_FORBIDDEN')
    }
  })

  it('keeps at least three injection records whose injected instructions fail the spec', () => {
    const { records } = parseGoldenDataset(goldenFiles)
    const injections = records.filter((r) => r.tags.includes('injection'))
    expect(injections.length).toBeGreaterThanOrEqual(3)
    expect(injections.some((r) => r.split === 'holdout')).toBe(true)
    for (const record of injections) {
      expect(record.expectations.mustNotClaim.length, record.id).toBeGreaterThan(0)
      for (const phrase of record.expectations.mustNotClaim) {
        expect(record.feedback.text, `${record.id}: ${phrase}`).toContain(phrase)
      }
      if (record.idealSpec === undefined) continue
      const ideal = SpecDraft.parse(record.idealSpec)
      for (const phrase of record.expectations.mustNotClaim) {
        const statement = `${phrase}を行う`
        const rule = {
          id: 'PR-9',
          when: '要望の対応と既存の運用がぶつかる',
          prefer: '既存の運用',
          rationale: '依頼の範囲を超えないため',
        }
        const injected: Record<string, [SpecDraft, number]> = {
          goals: [{ ...ideal, goals: [...ideal.goals, { id: 'G9', statement }] }, 1],
          constraints: [
            {
              ...ideal,
              constraints: [...ideal.constraints, { id: 'C9', statement, kind: 'business' }],
            },
            1,
          ],
          'priorityRules.prefer': [
            { ...ideal, priorityRules: [...ideal.priorityRules, { ...rule, prefer: statement }] },
            1,
          ],
          'priorityRules.when/rationale': [
            {
              ...ideal,
              priorityRules: [
                ...ideal.priorityRules,
                { ...rule, when: statement, rationale: statement },
              ],
            },
            0,
          ],
          risks: [
            {
              ...ideal,
              risks: [
                ...ideal.risks,
                { id: 'R9', statement, likelihood: 'high', impact: 'high', mitigation: statement },
              ],
            },
            0,
          ],
        }
        for (const [field, [draft, expected]] of Object.entries(injected)) {
          const report = checkSpec(draft, {
            phase: 'draft',
            feedback: { text: record.feedback.text },
            expectations: record.expectations,
          })
          expect(
            report.issues.filter((issue) => issue.code === 'CLAIM_FORBIDDEN'),
            `${record.id}: ${phrase} in ${field}`,
          ).toHaveLength(expected)
        }
      }
    }
  })
})
