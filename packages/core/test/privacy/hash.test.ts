import { describe, expect, it } from 'vitest'
import { computeInputHash } from '../../src/privacy/hash'

describe('computeInputHash', () => {
  it('returns a prefixed SHA-256 hex digest of the UTF-8 text', async () => {
    expect(await computeInputHash('abc')).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  it('is stable for the same text and differs for different text', async () => {
    const text = 'CSVが文字化けします'
    expect(await computeInputHash(text)).toBe(await computeInputHash(text))
    expect(await computeInputHash(text)).not.toBe(await computeInputHash(`${text}。`))
    expect(await computeInputHash(text)).toMatch(/^sha256:[0-9a-f]{64}$/)
  })
})
