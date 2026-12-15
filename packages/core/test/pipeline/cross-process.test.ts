import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'tsup'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type RunResult, RunSnapshot } from '../../src'
import { createFileRunStore } from '../../src/adapters/file'
import { sample } from '../agents/intake/load-fixtures'
import type { ChildTask } from './cross-process/child'
import { noFindings, pmResponseFor } from './helpers'

const root = mkdtempSync(join(tmpdir(), 'kuroko-cross-process-'))
const childJs = join(root, 'bin', 'child.mjs')
const storeDir = join(root, 'store')
let jobs = 0

type ChildOutput = { pid: number; result: RunResult; modelCalls: number; left: number }

const runChild = (job: ChildTask): ChildOutput => {
  const n = ++jobs
  const out = join(root, `out-${n}.json`)
  const jobPath = join(root, `job-${n}.json`)
  writeFileSync(jobPath, JSON.stringify({ ...job, storeDir, out }))
  const child = spawnSync(process.execPath, [childJs, jobPath], { encoding: 'utf8' })
  if (child.status !== 0) throw new Error(`child exited with ${child.status}:\n${child.stderr}`)
  return JSON.parse(readFileSync(out, 'utf8')) as ChildOutput
}

beforeAll(async () => {
  await build({
    entry: { child: fileURLToPath(new URL('./cross-process/child.ts', import.meta.url)) },
    outDir: join(root, 'bin'),
    format: ['esm'],
    platform: 'node',
    target: 'node26',
    outExtension: () => ({ js: '.mjs' }),
    noExternal: [/.*/],
    config: false,
    silent: true,
    dts: false,
    sourcemap: false,
    splitting: false,
  })
}, 60_000)

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('suspend and resume across Node processes', () => {
  it('starts in one process, waits at the gate, and completes in another', async () => {
    const s = sample('synthetic-01')
    const started = runChild({
      mode: 'start',
      feedback: s.feedback,
      responses: [
        { object: s.modelResponse },
        { object: pmResponseFor(s, { inferredAssumption: true }) },
        noFindings(),
      ],
    })
    expect(started.pid).not.toBe(process.pid)
    expect(started.left).toBe(0)
    expect(started.result.status).toBe('awaiting_human')
    if (started.result.status !== 'awaiting_human') return
    const { runId, gate } = started.result

    const decision = {
      type: 'choose',
      optionId: 'revise',
      comment: 'A1 は不要',
      decidedBy: 'pm-1',
    } as const
    const resumed = runChild({
      mode: 'resume',
      runId,
      gateId: gate.id,
      decision,
      responses: [{ object: pmResponseFor(s) }, noFindings()],
    })
    expect(resumed.pid).not.toBe(started.pid)
    expect(resumed.left).toBe(0)
    expect(resumed.result).toMatchObject({ status: 'completed', runId, spec: { version: 2 } })

    const again = runChild({ mode: 'resume', runId, gateId: gate.id, decision, responses: [] })
    expect(again.modelCalls).toBe(0)
    expect(again.result).toEqual(resumed.result)

    const run = await createFileRunStore({ dir: storeDir }).load(runId)
    expect(RunSnapshot.safeParse(run).success).toBe(true)
    expect(run).toMatchObject({ status: 'completed', spec: { version: 2 } })
    expect(run?.decisions).toEqual([
      expect.objectContaining({
        decision: expect.objectContaining({ optionId: 'revise', decidedBy: 'pm-1' }),
        auto: false,
      }),
    ])
    expect(run?.events.map((e) => e.seq)).toEqual(run?.events.map((_, i) => i))
    expect(run?.events.map((e) => e.type)).toEqual([
      'run_started',
      'stage_started',
      'stage_completed',
      'stage_started',
      'stage_completed',
      'stage_started',
      'critique_recorded',
      'gate_opened',
      'gate_decided',
      'stage_started',
      'spec_revised',
      'stage_started',
      'critique_recorded',
      'run_completed',
    ])
  })
})
