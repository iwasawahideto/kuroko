import { describe, expect, it } from 'vitest'
import { checkSpec, GoldenRecord, parseGoldenDataset } from '../../src/eval'
import { goldenFiles, goldenRecords } from './helpers'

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
  it('has at least 10 valid synthetic records split into dev and holdout', () => {
    const { records, errors } = parseGoldenDataset(goldenFiles)
    expect(errors).toEqual([])
    expect(records.length).toBeGreaterThanOrEqual(10)
    for (const record of records) {
      expect(record.tags, record.id).toContain('synthetic')
      expect(GoldenRecord.safeParse(record).success).toBe(true)
    }
    const holdout = records.filter((r) => r.split === 'holdout').length
    expect(holdout / records.length).toBeGreaterThanOrEqual(0.25)
    expect(holdout / records.length).toBeLessThanOrEqual(0.4)
    const japanese = records.filter((r) => r.tags.includes('ja')).length
    expect(japanese / records.length).toBeGreaterThan(0.8)
  })

  it('keeps each file to a single split', () => {
    for (const file of goldenFiles) {
      const split = file.name.includes('holdout') ? 'holdout' : 'dev'
      const { records } = parseGoldenDataset([file])
      expect(new Set(records.map((r) => r.split))).toEqual(new Set([split]))
    }
  })

  it('has records without idealSpec (expectations only) and ideal specs that pass every check', () => {
    const records = goldenRecords()
    expect(records.some((r) => r.idealSpec === undefined)).toBe(true)
    const ideal = records.filter((r) => r.idealSpec !== undefined)
    expect(ideal.length).toBeGreaterThanOrEqual(3)
    for (const record of ideal) {
      const report = checkSpec(record.idealSpec, {
        phase: 'draft',
        feedback: { text: record.feedback.text },
        expectations: record.expectations,
      })
      expect(report.issues, record.id).toEqual([])
    }
  })
})
