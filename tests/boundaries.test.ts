import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const fixture = (name: string) =>
  fileURLToPath(new URL(`fixtures/boundaries/${name}`, import.meta.url))

function depcruise(cwd: string) {
  const result = spawnSync(
    process.execPath,
    [
      `${repoRoot}node_modules/dependency-cruiser/bin/dependency-cruiser.mjs`,
      'packages',
      '--config',
      `${repoRoot}.dependency-cruiser.cjs`,
    ],
    { cwd, encoding: 'utf8' },
  )
  return { status: result.status, output: result.stdout + result.stderr }
}

function purity(cwd: string) {
  const result = spawnSync(process.execPath, [`${repoRoot}scripts/check-core-purity.mjs`, cwd], {
    encoding: 'utf8',
  })
  return { status: result.status, output: result.stdout + result.stderr }
}

describe('package boundaries', () => {
  it('passes on this repository', () => {
    expect(depcruise(repoRoot).status).toBe(0)
    expect(purity(repoRoot).status).toBe(0)
  })

  it('passes on the clean fixture', () => {
    expect(depcruise(fixture('clean')).status).toBe(0)
    expect(purity(fixture('clean')).status).toBe(0)
  })

  it('fails on import violations in the fixture', () => {
    const { status, output } = depcruise(fixture('violations'))
    expect(status).not.toBe(0)
    expect(output).toContain(
      'core-imports-no-other-workspace: packages/core/src/index.ts → packages/cli/src/index.ts',
    )
    expect(output).toContain(
      'core-imports-no-other-workspace: packages/core/src/index.ts → @kuroko/cli',
    )
    expect(output).toContain(
      'consumer-no-core-relative-path: packages/cli/src/index.ts → packages/core/src/index.ts',
    )
    expect(output).toContain(
      'consumer-only-core-exports: packages/cli/src/index.ts → @kuroko/core/src/index',
    )
    expect(output).toContain(
      'consumer-only-core-exports: packages/cli/src/index.ts → @kuroko/core/dist/index.js',
    )
  })

  it('fails on console, process.stdin and bin in the core fixture', () => {
    const { status, output } = purity(fixture('violations'))
    expect(status).toBe(1)
    expect(output).toContain('packages/core/package.json: "bin" is not allowed in core')
    expect(output).toContain('packages/core/src/index.ts:4:1: `console` is not allowed')
    expect(output).toContain('packages/core/src/index.ts:5:1: `process.stdin` is not allowed')
    expect(output).toContain('packages/core/src/index.ts:6:7: `process.stdin` is not allowed')
    expect(output).toContain('packages/core/src/index.ts:7:1: `console` is not allowed')
  })
})
