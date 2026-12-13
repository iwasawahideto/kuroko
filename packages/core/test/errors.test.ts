import { describe, expect, it } from 'vitest'
import { isKurokoError, KUROKO_ERROR_CODES, KurokoError } from '../src'

describe('isKurokoError', () => {
  it('recognizes a KurokoError and narrows its code', () => {
    const error: unknown = new KurokoError('not_implemented', 'x', { cause: 'c' })
    expect(isKurokoError(error)).toBe(true)
    if (isKurokoError(error)) expect(error.code).toBe('not_implemented')
  })

  it('recognizes a KurokoError from another module instance (dual package)', () => {
    class ForeignKurokoError extends Error {
      readonly code = 'version_conflict'
      override name = 'KurokoError'
    }
    const foreign = new ForeignKurokoError('conflict')
    expect(foreign).not.toBeInstanceOf(KurokoError)
    expect(isKurokoError(foreign)).toBe(true)
  })

  it.each([
    ['a plain Error', new Error('x')],
    ['an unknown code', Object.assign(new Error('x'), { name: 'KurokoError', code: 'boom' })],
    ['a missing code', Object.assign(new Error('x'), { name: 'KurokoError' })],
    ['null', null],
    ['a string', 'KurokoError'],
  ])('rejects %s', (_, value) => {
    expect(isKurokoError(value)).toBe(false)
  })

  it('lists every error code', () => {
    expect(KUROKO_ERROR_CODES).toEqual([
      'invalid_config',
      'invalid_rubric',
      'invalid_human_decision',
      'invalid_input',
      'invalid_model_output',
      'model_unavailable',
      'not_implemented',
      'run_not_found',
      'version_conflict',
    ])
  })
})
