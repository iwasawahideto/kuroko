import { readFile } from 'node:fs/promises'
import { anthropic } from '@ai-sdk/anthropic'
import { createReqPmAgent, formatSpecMarkdown, type HumanGateHandler } from '@wasao/kuroko'
import { type AiSdkLanguageModel, createAiSdkModel } from '@wasao/kuroko/adapters/ai-sdk'
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'
import { autoApprove } from '@wasao/kuroko/testing'
import { createMockLanguageModel } from './mock-model.ts'

const args = process.argv.slice(2)
const feedbackPath = args.find((arg) => !arg.startsWith('--'))
const useMock = args.includes('--mock') || !process.env.ANTHROPIC_API_KEY

if (useMock && feedbackPath) {
  console.error('The mock model only answers for the bundled feedback.txt. Set ANTHROPIC_API_KEY.')
  process.exit(2)
}

const text = await readFile(feedbackPath ?? new URL('./feedback.txt', import.meta.url), 'utf8')

const modelId = process.env.KUROKO_EXAMPLE_MODEL ?? 'claude-haiku-5-5'
const languageModel: AiSdkLanguageModel = useMock ? createMockLanguageModel() : anthropic(modelId)
console.error(useMock ? '→ model: mock (no API call)' : `→ model: anthropic:${modelId}`)

const recommended = autoApprove({ decidedBy: 'example-auto' })
const chooseRecommended: HumanGateHandler = async (gate, ctx) => {
  const decision = await recommended(gate, ctx)
  if (decision?.type === 'choose') {
    const label = gate.options.find((option) => option.id === decision.optionId)?.label
    console.error(`✔ gate "${gate.title}" → ${label ?? decision.optionId}`)
  }
  return decision
}

const agent = createReqPmAgent({
  model: createAiSdkModel({
    model: languageModel,
    ...(!useMock && { providerOptions: { anthropic: { thinking: { type: 'disabled' } } } }),
  }),
  store: inMemoryStore(),
  onHumanGate: chooseRecommended,
})

const run = await agent.start({ feedback: { source: { kind: 'support_ticket' }, text } })

switch (run.status) {
  case 'completed':
    process.stdout.write(formatSpecMarkdown(run.spec))
    console.error(`✔ completed: run ${run.runId}, ${run.spec.acceptanceCriteria.length} AC`)
    break
  case 'awaiting_human':
    console.error(`■ a person must decide: [${run.gate.kind}] ${run.gate.title}`)
    console.error(`  ${run.gate.question}`)
    console.error('  Try examples/ai-sdk-human to answer the gate in the terminal.')
    process.exitCode = 3
    break
  case 'failed':
    console.error(`✖ failed: ${run.reason}${run.detail ? ` (${run.detail})` : ''}`)
    process.exitCode = 1
    break
  case 'cancelled':
    console.error(`✖ cancelled${run.reason ? `: ${run.reason}` : ''}`)
    process.exitCode = 1
    break
}
