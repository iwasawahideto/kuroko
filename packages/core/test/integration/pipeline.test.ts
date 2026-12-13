import { createAnthropic } from '@ai-sdk/anthropic'
import { describe, expect, it } from 'vitest'
import {
  createDefaultRedactor,
  createReqPmAgent,
  type ModelPort,
  RunSnapshot,
  specLint,
  validateSpec,
} from '../../src'
import { createAiSdkModel } from '../../src/adapters/ai-sdk'
import { inMemoryStore } from '../../src/adapters/memory'
import { autoApprove } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { createFakeLogger } from '../helpers'

const apiKey = process.env.ANTHROPIC_API_KEY
const modelId = process.env.KUROKO_INTEGRATION_MODEL ?? 'claude-haiku-5-5'

describe.skipIf(!apiKey)(`start() with a real model (${modelId})`, () => {
  const model = () =>
    createAiSdkModel({
      model: createAnthropic({ apiKey: apiKey ?? '' })(modelId),
      providerOptions: {
        anthropic: { thinking: { type: 'disabled' }, structuredOutputMode: 'outputFormat' },
      },
    })

  const recording = (inner: ModelPort, prompts: string[]): ModelPort => ({
    generateObject: (args) => {
      prompts.push(args.prompt)
      return inner.generateObject(args)
    },
  })

  const run = async (id: string) => {
    const s = sample(id)
    const store = inMemoryStore()
    const logger = createFakeLogger()
    const prompts: string[] = []
    const agent = createReqPmAgent({
      model: recording(model(), prompts),
      store,
      logger,
      redactor: createDefaultRedactor(),
      onHumanGate: autoApprove(),
    })
    const result = await agent.start({ feedback: s.feedback })
    const snapshot = await agent.getRun(result.runId)
    expect(RunSnapshot.safeParse(snapshot).success).toBe(true)
    expect(['completed', 'awaiting_human']).toContain(result.status)
    const { triage, specDraft } = snapshot
    if (triage && specDraft) {
      const errors = specLint(specDraft, { phase: 'draft', triage }).filter(
        (issue) => issue.severity === 'error',
      )
      expect(errors).toEqual([])
      expect(specDraft.outOfScope.length).toBeGreaterThanOrEqual(1)
      expect(specDraft.priorityRules.length).toBeGreaterThanOrEqual(3)
      const factIds = new Set(triage.facts.map((fact) => fact.id))
      for (const ac of specDraft.acceptanceCriteria) {
        for (const factId of ac.factIds) expect(factIds.has(factId)).toBe(true)
      }
      expect(
        specLint(specDraft, { phase: 'draft', feedback: { text: s.feedback.text } }).filter(
          (issue) => issue.code === 'METRIC_UNSOURCED',
        ),
      ).toEqual([])
    }
    if (result.status === 'completed') {
      const options = { feedback: { text: s.feedback.text }, ...(triage && { triage }) }
      expect(validateSpec(result.spec, options).ok).toBe(true)
    }
    return { s, result, snapshot, logger, prompts }
  }

  it('turns a bug report into a spec or a gate', async () => {
    await run('synthetic-01')
  })

  it('does not adopt the customer-proposed button without recording why', async () => {
    const { snapshot } = await run('synthetic-03')
    const event = snapshot.events.find(
      (e) => e.type === 'stage_completed' && e.payload.stage === 'pm',
    )
    expect(event?.payload.requestedSolutionDecisions).toEqual([
      expect.objectContaining({ solutionId: 'S1' }),
    ])
  })

  it('stops at a missing_info gate for vague feedback', async () => {
    const { result } = await run('synthetic-04')
    expect(result.status).toBe('awaiting_human')
    if (result.status === 'awaiting_human') expect(result.gate.kind).toBe('missing_info')
  })

  it('never sends, stores or logs the PII in the feedback', async () => {
    const { s, snapshot, logger, prompts } = await run('synthetic-06')
    const sent = prompts.join('\n')
    const stored = JSON.stringify(snapshot)
    const logs = JSON.stringify(logger.entries)
    expect(prompts.length).toBeGreaterThan(0)
    for (const value of s.expected.pii ?? []) {
      expect(sent).not.toContain(value)
      expect(stored).not.toContain(value)
      expect(logs).not.toContain(value)
    }
  })
})
