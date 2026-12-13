import { describe, it } from 'vitest'
import { CritiqueReport } from '../../src'
import { expectInvalid, expectValid } from '../helpers'

describe('CritiqueReport', () => {
  it('accepts findings and an empty report', () => {
    expectValid(CritiqueReport, {
      schemaVersion: '1',
      findings: [
        {
          id: 'C1',
          aspect: 'unverifiable',
          severity: 'high',
          message: 'then が観測不能',
          targetIds: ['AC-1'],
        },
      ],
    })
    expectValid(CritiqueReport, { schemaVersion: '1', findings: [] })
  })

  it('rejects an unknown severity', () => {
    expectInvalid(
      CritiqueReport,
      {
        schemaVersion: '1',
        findings: [{ id: 'C1', aspect: 'missing', severity: 'critical', message: 'm' }],
      },
      ['findings', 0, 'severity'],
    )
  })
})
