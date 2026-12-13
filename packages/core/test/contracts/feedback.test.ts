import { describe, expect, it } from 'vitest'
import { FeedbackInput, FeedbackSource } from '../../src'
import { feedbackInput } from '../fixtures'
import { expectInvalid, expectValid } from '../helpers'

describe('FeedbackSource', () => {
  it('accepts a known kind', () => {
    expectValid(FeedbackSource, { kind: 'chat', locale: 'ja-JP', segment: 'enterprise' })
  })

  it('rejects an unknown kind and a malformed receivedAt', () => {
    expectInvalid(FeedbackSource, { kind: 'phone' }, ['kind'])
    expectInvalid(FeedbackSource, { kind: 'chat', receivedAt: '2026/12/01' }, ['receivedAt'])
  })
})

describe('FeedbackInput', () => {
  it('fills defaults including schemaVersion', () => {
    const parsed = expectValid(FeedbackInput, feedbackInput())
    expect(parsed.schemaVersion).toBe('1')
    expect(parsed.attachments).toEqual([])
    expect(parsed.meta).toEqual({})
  })

  it('rejects empty and oversized text', () => {
    expectInvalid(FeedbackInput, { ...feedbackInput(), text: '' }, ['text'])
    expectInvalid(FeedbackInput, { ...feedbackInput(), text: 'a'.repeat(20_001) }, ['text'])
  })

  it('rejects an unknown attachment kind', () => {
    expectInvalid(
      FeedbackInput,
      { ...feedbackInput(), attachments: [{ kind: 'video', ref: 'x' }] },
      ['attachments', 0, 'kind'],
    )
  })
})
