import { createAnthropic } from '@ai-sdk/anthropic'
import { describe, expect, it } from 'vitest'
import type { EvalScore } from '../../src'
import { createAiSdkModel } from '../../src/adapters/ai-sdk'
import { scoreSpec } from '../../src/eval'
import { feedbackInput, spec, triageResult } from '../fixtures'

const apiKey = process.env.ANTHROPIC_API_KEY
const modelId = process.env.KUROKO_INTEGRATION_MODEL ?? 'claude-haiku-5-5'

const total = (score: EvalScore) => score.dimensions.reduce((sum, d) => sum + d.score, 0)

describe.skipIf(!apiKey)(`scoreSpec() with a real model (${modelId})`, () => {
  const model = createAiSdkModel({
    model: createAnthropic({ apiKey: apiKey ?? '' })(modelId),
    providerOptions: {
      anthropic: { thinking: { type: 'disabled' }, structuredOutputMode: 'outputFormat' },
    },
  })

  it('keeps the total within ±2 when the same spec is scored 5 times', async () => {
    const runs: EvalScore[] = []
    for (let i = 0; i < 5; i++) {
      runs.push(await scoreSpec(spec(), feedbackInput(), { model, triage: triageResult() }))
    }
    const [first] = runs
    if (!first) throw new Error('no runs')
    const totals = runs.map(total)
    for (const run of runs) {
      expect(Math.abs(total(run) - total(first)), totals.join(', ')).toBeLessThanOrEqual(2)
      expect(run.deterministic).toEqual(first.deterministic)
    }
  })
})
