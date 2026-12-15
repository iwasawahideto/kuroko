import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { anthropic } from '@ai-sdk/anthropic'
import {
  createReqPmAgent,
  formatSpecMarkdown,
  type HumanDecisionInit,
  type HumanGate,
  type HumanGateHandler,
} from '@wasao/kuroko'
import { type AiSdkLanguageModel, createAiSdkModel } from '@wasao/kuroko/adapters/ai-sdk'
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'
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

const terminal = createInterface({ input: process.stdin, terminal: false })
const lines = terminal[Symbol.asyncIterator]()
const ask = async (prompt: string): Promise<string | undefined> => {
  process.stderr.write(prompt)
  const line = await lines.next()
  return line.done ? undefined : line.value.trim()
}

const decidedBy = process.env.USER ?? 'example-human'

function showGate(gate: HumanGate, quotes: Map<string, string>): void {
  console.error(`\n? ${gate.title} [${gate.kind}${gate.blocking ? '' : ', non-blocking'}]`)
  console.error(`  ${gate.contextSummary.replaceAll('\n', '\n  ')}`)
  console.error(`\n  ${gate.question}`)
  for (const factId of gate.evidence) {
    console.error(`    - ${factId}: ${quotes.get(factId) ?? '(no quote)'}`)
  }
  gate.options.forEach((option, index) => {
    const mark = option.recommended ? ' (recommended)' : ''
    console.error(`  ${index + 1}) ${option.label} — ${option.consequences}${mark}`)
  })
  console.error('  o) answer in your own words')
  console.error('  s) decide later (the run stays awaiting_human)')
}

const askPerson: HumanGateHandler = async (gate, ctx) => {
  const snapshot = await agent.getRun(ctx.runId)
  const quotes = new Map(
    (snapshot.triage?.facts ?? []).map((fact) => [fact.id, fact.evidence[0]?.quote ?? '']),
  )
  showGate(gate, quotes)
  for (;;) {
    const answer = await ask('> ')
    if (answer === undefined || answer === 's') return undefined
    if (answer === 'o') {
      const reply = await ask('your answer: ')
      if (!reply) return undefined
      return { type: 'answer', text: reply, decidedBy } satisfies HumanDecisionInit
    }
    const option = gate.options[Number(answer) - 1]
    if (option) {
      console.error(`✔ decided: ${option.label}`)
      return { type: 'choose', optionId: option.id, decidedBy }
    }
    console.error(`  choose 1-${gate.options.length}, o or s`)
  }
}

const agent = createReqPmAgent({
  model: createAiSdkModel({
    model: languageModel,
    ...(!useMock && { providerOptions: { anthropic: { thinking: { type: 'disabled' } } } }),
  }),
  store: inMemoryStore(),
  onHumanGate: askPerson,
})

const run = await agent.start({ feedback: { source: { kind: 'support_ticket' }, text } })
terminal.close()

switch (run.status) {
  case 'completed':
    process.stdout.write(formatSpecMarkdown(run.spec))
    console.error(`✔ completed: run ${run.runId}, ${run.spec.acceptanceCriteria.length} AC`)
    break
  case 'awaiting_human':
    console.error(`■ waiting for a decision: run ${run.runId}, gate ${run.gate.id}`)
    console.error(
      '  Resume later with agent.resume({ runId, gateId, decision }) and a persistent RunStore.',
    )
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
