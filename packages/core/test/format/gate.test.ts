import { describe, expect, it } from 'vitest'
import { gateEvidence } from '../../src'
import { codeFindings, triageResult } from '../fixtures'

describe('gateEvidence', () => {
  it('resolves each evidence id to its quotes, code finding or ticket in the order of the gate', () => {
    const run = {
      triage: triageResult(),
      codeFindings: codeFindings(),
      tickets: [{ id: '#12', title: 'CSV の文字コードを選べるようにする' }],
    }
    expect(gateEvidence({ evidence: ['#12', 'K1', 'F1', 'F9'] }, run)).toEqual([
      { kind: 'ticket', id: '#12', title: 'CSV の文字コードを選べるようにする' },
      {
        kind: 'code_finding',
        id: 'K1',
        condition: "org.csvEncoding === 'shift_jis'",
        location: 'src/export/csv.ts:12',
      },
      {
        kind: 'fact',
        id: 'F1',
        quotes: ['CSVをダウンロードしてExcelで開くと日本語が文字化けします'],
      },
      { kind: 'not_found', id: 'F9' },
    ])
  })
})
