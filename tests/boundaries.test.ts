import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const fixture = (path: string) => fileURLToPath(new URL(`fixtures/${path}`, import.meta.url))

function depcruise(cwd: string) {
  const result = spawnSync(
    process.execPath,
    [
      join(repoRoot, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
      'packages',
      '--config',
      join(repoRoot, '.dependency-cruiser.cjs'),
    ],
    { cwd, encoding: 'utf8' },
  )
  return { status: result.status, output: result.stdout + result.stderr }
}

describe('import boundaries (dependency-cruiser)', () => {
  it('passes on this repository', () => {
    expect(depcruise(repoRoot).status).toBe(0)
  })

  it('passes on the clean fixture', () => {
    expect(depcruise(fixture('boundaries/clean')).status).toBe(0)
  })

  it('fails on import violations in the fixture', () => {
    const { status, output } = depcruise(fixture('boundaries/violations'))
    expect(status).not.toBe(0)
    for (const violation of [
      'core-imports-no-other-workspace: packages/core/src/index.ts → packages/cli/src/index.ts',
      'core-imports-no-other-workspace: packages/core/src/index.ts → @wasao/kuroko-cli',
      'consumer-no-core-relative-path: packages/cli/src/index.ts → packages/core/src/index.ts',
      'consumer-only-core-exports: packages/cli/src/index.ts → @wasao/kuroko/src/index',
      'consumer-only-core-exports: packages/cli/src/index.ts → @wasao/kuroko/dist/index.js',
    ]) {
      expect(output).toContain(violation)
    }
  })
})

describe('core purity (Biome override for packages/core/src)', () => {
  const purityRules = [
    'lint/suspicious/noConsole',
    'lint/correctness/noProcessGlobal',
    'lint/style/noRestrictedImports',
  ]
  let workDir: string
  let diagnostics: { rule: string; file: string; line: number }[]

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'kuroko-purity-'))
    cpSync(fixture('core-purity'), workDir, { recursive: true })
    const { $schema: _schema, ...config } = JSON.parse(
      readFileSync(join(repoRoot, 'biome.json'), 'utf8'),
    )
    writeFileSync(join(workDir, 'biome.json'), JSON.stringify(config))
    const result = spawnSync(
      join(repoRoot, 'node_modules/.bin/biome'),
      ['lint', '--vcs-enabled=false', '--reporter=github', '--max-diagnostics=200', '.'],
      { cwd: workDir, encoding: 'utf8' },
    )
    diagnostics = [...result.stdout.matchAll(/^::\w+ title=([^,]+),file=([^,]+),line=(\d+)/gm)]
      .map(([, rule = '', file = '', line = '0']) => ({
        rule,
        file: file.slice(file.indexOf('packages/')),
        line: Number(line),
      }))
      .filter((diagnostic) => purityRules.includes(diagnostic.rule))
  })

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true })
  })

  it('detects process and console usage in core', () => {
    const violations = 'packages/core/src/violations.ts'
    expect(diagnostics).toEqual(
      expect.arrayContaining([
        { rule: 'lint/style/noRestrictedImports', file: violations, line: 1 },
        { rule: 'lint/style/noRestrictedImports', file: violations, line: 2 },
        { rule: 'lint/correctness/noProcessGlobal', file: violations, line: 4 },
        { rule: 'lint/suspicious/noConsole', file: violations, line: 5 },
      ]),
    )
  })

  it('does not flag members, properties or methods named console', () => {
    expect(diagnostics.filter((d) => d.file === 'packages/core/src/allowed.ts')).toEqual([])
  })
})

describe('core package.json', () => {
  it('has no bin (CLIs ship from packages/cli)', () => {
    const corePackage = JSON.parse(
      readFileSync(join(repoRoot, 'packages/core/package.json'), 'utf8'),
    )
    expect(corePackage).not.toHaveProperty('bin')
  })
})
