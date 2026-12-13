import { describe, expect, it } from 'vitest'
import { defaultRubric } from '../../src/eval'
import { buildJudgePrompt, JUDGE_PROMPT_VERSION, JUDGE_SYSTEM_PROMPT } from '../../src/eval/prompts'
import { feedbackText, spec } from '../fixtures'

const inputHash = `sha256:${'ab'.repeat(32)}`

describe('judge prompts', () => {
  it('pins the prompt version and the system prompt', () => {
    expect(JUDGE_PROMPT_VERSION).toBe('judge-v1')
    expect(JUDGE_SYSTEM_PROMPT).toMatchSnapshot()
  })

  it('pins the prompt with feedback, expectations and a reference spec', () => {
    expect(
      buildJudgePrompt({
        rubric: defaultRubric,
        spec: spec(),
        language: 'ja',
        inputHash,
        feedbackText,
        expectations: {
          mustHaveFacts: ['Excelで開くと文字化け'],
          mustAsk: ['Excel のバージョン'],
          mustNotClaim: ['対応済み'],
          expectedOutOfScope: ['管理画面のデザイン'],
        },
        idealSpec: { title: 'CSV を Excel で開いても文字化けしない' },
      }),
    ).toMatchSnapshot()
  })
})
