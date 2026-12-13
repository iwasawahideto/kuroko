import { readFileSync } from 'node:fs'
import { KurokoError } from '@kuroko/core'
import { type CommandName, commands, parseCliArgs } from './args'

export const ExitCode = {
  ok: 0,
  usage: 2,
  awaitingHuman: 3,
  validation: 4,
  failure: 5,
} as const

export type Io = {
  stdout: (text: string) => void
  stderr: (text: string) => void
}

function readVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  return String(pkg.version)
}

function helpText(command?: CommandName): string {
  if (command) {
    const { usage, summary } = commands[command]
    return `${summary}\n\nUsage:\n  ${usage}\n`
  }
  const lines = Object.entries(commands).map(
    ([name, { summary }]) => `  ${name.padEnd(10)}${summary}`,
  )
  return [
    'kuroko - turn customer feedback into executable specs',
    '',
    'Usage:',
    '  kuroko <command> [options]',
    '',
    'Commands:',
    ...lines,
    '',
    'Options:',
    '  -h, --help     Show help',
    '  -v, --version  Show version',
    '',
  ].join('\n')
}

function execute(command: CommandName): never {
  throw new KurokoError('not_implemented', `kuroko ${command} is not implemented yet`)
}

export function run(argv: readonly string[], io: Io): number {
  const parsed = parseCliArgs(argv)

  switch (parsed.kind) {
    case 'help':
      io.stdout(helpText(parsed.command))
      return ExitCode.ok
    case 'version':
      io.stdout(`${readVersion()}\n`)
      return ExitCode.ok
    case 'error':
      io.stderr(`kuroko: ${parsed.message}\n\n${helpText()}`)
      return ExitCode.usage
    case 'command':
      try {
        execute(parsed.command)
      } catch (error) {
        io.stderr(`kuroko: ${(error as Error).message}\n`)
        return ExitCode.failure
      }
  }
}
