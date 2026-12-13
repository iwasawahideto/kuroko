import { describe, expect, it } from 'vitest'
import { ExitCode, run } from '../src/run'

function invoke(...argv: string[]) {
  let stdout = ''
  let stderr = ''
  const code = run(argv, {
    stdout: (text) => {
      stdout += text
    },
    stderr: (text) => {
      stderr += text
    },
  })
  return { code, stdout, stderr }
}

describe('kuroko CLI skeleton', () => {
  it('prints help with --help', () => {
    const result = invoke('--help')
    expect(result.code).toBe(ExitCode.ok)
    expect(result.stdout).toContain('kuroko <command> [options]')
    for (const command of ['spec', 'score', 'validate', 'resume']) {
      expect(result.stdout).toContain(command)
    }
  })

  it('prints the package version with --version', () => {
    const result = invoke('--version')
    expect(result.code).toBe(ExitCode.ok)
    expect(result.stdout).toBe('0.0.0\n')
  })

  it('prints command help with <command> --help', () => {
    const result = invoke('spec', '--help')
    expect(result.code).toBe(ExitCode.ok)
    expect(result.stdout).toContain('kuroko spec --in <file|->')
  })

  it.each([
    [[], 'a command is required'],
    [['unknown'], 'unknown command: unknown'],
    [['spec'], 'missing required option: --in'],
    [['spec', '--in', 'a.md', '--bogus'], "Unknown option '--bogus'"],
    [['resume', '--run', 'r1'], 'missing required option: --gate, --decision'],
  ])('exits with usage error for %j', (argv, message) => {
    const result = invoke(...argv)
    expect(result.code).toBe(ExitCode.usage)
    expect(result.stderr).toContain(message)
  })

  it('reports not_implemented for a valid command', () => {
    const result = invoke('validate', '--spec', 'spec.json')
    expect(result.code).toBe(ExitCode.failure)
    expect(result.stderr).toContain('kuroko validate is not implemented yet')
  })
})
