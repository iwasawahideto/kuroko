import { readFileSync, writeFileSync } from 'node:fs'
import { createReqPmAgent, type FeedbackInputInit, type HumanDecisionInit } from '../../../src'
import { createFileRunStore } from '../../../src/adapters/file'
import { createFakeModel, type FakeModelResponse } from '../../../src/testing'

export type ChildTask = { responses: FakeModelResponse[] } & (
  | { mode: 'start'; feedback: FeedbackInputInit }
  | { mode: 'resume'; runId: string; gateId: string; decision: HumanDecisionInit }
)

type ChildJob = ChildTask & { storeDir: string; out: string }

const jobPath = process.argv[2]
if (!jobPath) throw new Error('usage: child <job.json>')
const job = JSON.parse(readFileSync(jobPath, 'utf8')) as ChildJob
const model = createFakeModel(job.responses)
const agent = createReqPmAgent({
  model,
  store: createFileRunStore({ dir: job.storeDir }),
  onHumanGate: async () => undefined,
})
const result =
  job.mode === 'start'
    ? await agent.start({ feedback: job.feedback })
    : await agent.resume({ runId: job.runId, gateId: job.gateId, decision: job.decision })
writeFileSync(
  job.out,
  JSON.stringify({
    pid: process.pid,
    result,
    modelCalls: model.calls.length,
    left: model.remaining,
  }),
)
