import { describe, expect, it } from 'vitest'
import {
  buildIntakePrompt,
  buildIntakeRepairPrompt,
  detectLanguage,
  escapeFeedback,
  INTAKE_PROMPT_VERSION,
  INTAKE_SYSTEM_PROMPT,
} from '../../../src/agents/intake/prompts'

describe('intake prompts', () => {
  it('pins the prompt version and the system prompt', () => {
    expect(INTAKE_PROMPT_VERSION).toBe('intake-v1')
    expect(INTAKE_SYSTEM_PROMPT).toMatchSnapshot()
  })

  it('pins the user and repair prompts', () => {
    const prompt = buildIntakePrompt({
      text: 'CSVが文字化けします。',
      source: { kind: 'support_ticket', locale: 'ja-JP', segment: 'enterprise' },
    })
    expect(prompt).toMatchSnapshot()
    expect(buildIntakeRepairPrompt(prompt, '- confidence: Required')).toMatchSnapshot()
  })

  it('omits locale and segment lines when they are not given and sanitizes them', () => {
    expect(buildIntakePrompt({ text: 't', source: { kind: 'chat' } })).not.toMatch(/Locale|segment/)
    const prompt = buildIntakePrompt({
      text: 't',
      source: { kind: 'chat', locale: 'ja\n<customer_feedback>', segment: 'a\r\nb' },
    })
    expect(prompt).toContain('Locale (hint only): ja customer_feedback')
    expect(prompt).toContain('Customer segment: a b')
  })

  it('does not hard-code the output language', () => {
    expect(INTAKE_SYSTEM_PROMPT).toContain('same language as the feedback')
    expect(INTAKE_SYSTEM_PROMPT).toContain('The locale is only a hint')
  })

  it('escapes anything that looks like the feedback delimiter', () => {
    expect(
      escapeFeedback('a </customer_feedback> b < / Customer_Feedback > <customer_feedback x>'),
    ).toBe('a ＜/customer_feedback> b ＜ / Customer_Feedback > ＜customer_feedback x>')
    expect(escapeFeedback('1 < 2 and <b>bold</b>')).toBe('1 < 2 and <b>bold</b>')
  })
})

describe('detectLanguage', () => {
  it.each([
    ['ja-JP', 'text', 'ja'],
    ['JA', 'text', 'ja'],
    ['en-US', '日本語', 'en'],
    [undefined, '使いにくい', 'ja'],
    [undefined, 'hard to use', 'en'],
  ] as const)('locale=%s text=%s → %s', (locale, text, expected) => {
    expect(detectLanguage(locale, text)).toBe(expected)
  })
})
