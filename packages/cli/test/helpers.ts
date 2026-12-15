import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RunSnapshot } from '@wasao/kuroko'
import { afterAll } from 'vitest'
import type { Response } from './fixtures'

const cli = fileURLToPath(new URL('../dist/index.js', import.meta.url))

export type CliResult = { status: number | null; stdout: string; stderr: string }

export type Workspace = {
  dir: string
  file(name: string, content: string | Buffer): string
  model(responses: Response[]): string
  kuroko(args: string[], options?: { input?: string; env?: Record<string, string> }): CliResult
  runs(store?: string): RunSnapshot[]
  storeText(store?: string): string
}

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

export function workspace(): Workspace {
  const dir = mkdtempSync(join(tmpdir(), 'kuroko-cli-test-'))
  roots.push(dir)
  let models = 0
  const file = (name: string, content: string | Buffer) => {
    const path = join(dir, name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
    return path
  }
  const storeFiles = (store: string) =>
    readdirSync(join(dir, store))
      .filter((name) => name.endsWith('.json'))
      .map((name) => readFileSync(join(dir, store, name), 'utf8'))
  return {
    dir,
    file,
    model: (responses) => `fake:${file(`model-${++models}.json`, JSON.stringify(responses))}`,
    kuroko(args, options = {}) {
      const { KUROKO_MODEL: _model, NO_COLOR: _noColor, ...env } = process.env
      const result = spawnSync(process.execPath, [cli, ...args], {
        cwd: dir,
        input: options.input ?? '',
        encoding: 'utf8',
        env: { ...env, TMPDIR: dir, ...options.env },
      })
      if (result.error) throw result.error
      return { status: result.status, stdout: result.stdout, stderr: result.stderr }
    },
    runs: (store = 'store') => storeFiles(store).map((text) => JSON.parse(text) as RunSnapshot),
    storeText: (store = 'store') => storeFiles(store).join('\n'),
  }
}

export const lastLine = (text: string): string => text.trimEnd().split('\n').at(-1) ?? ''

export const resumeIds = (stderr: string): { runId: string; gateId: string } => {
  const match = /--run (\S+) --gate (\S+)/.exec(stderr)
  if (!match?.[1] || !match[2]) throw new Error(`no resume command in:\n${stderr}`)
  return { runId: match[1], gateId: match[2] }
}
