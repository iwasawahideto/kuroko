import { readFileSync } from 'node:fs'
import { isKurokoError, type KurokoErrorCode } from '@kuroko/core'
import { type CommandName, type CommandValues, commands, parseCliArgs } from './args'
import { resumeCommand, scoreCommand, specCommand, validateCommand } from './commands'
import { CliError, ExitCode, type Io } from './io'
import { MODEL_ENV } from './model'

export { ExitCode, type Io } from './io'

function readVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  return String(pkg.version)
}

function helpText(command?: CommandName): string {
  if (command) {
    const { usage, summary, docs } = commands[command]
    const width = Math.max(...docs.map((doc) => doc.flag.length))
    return [
      summary,
      '',
      'Usage:',
      `  ${usage}`,
      '',
      'Options:',
      ...docs.map((doc) => `  ${doc.flag.padEnd(width)}  ${doc.description}`),
      `  ${'-h, --help'.padEnd(width)}  ヘルプを表示する`,
      '',
    ].join('\n')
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
    '  -h, --help     ヘルプを表示する（kuroko <command> --help でコマンドごとのヘルプ）',
    '  -v, --version  バージョンを表示する',
    '',
    'Environment:',
    `  ${MODEL_ENV}   --model を省略したときのモデル（provider:model）`,
    '  NO_COLOR       色を付けない',
    '',
    'Exit codes:',
    '  0 完了 / 2 引数・入力の誤り / 3 人間の判断待ち / 4 検証エラー / 5 実行失敗',
    '',
  ].join('\n')
}

const USAGE_ERROR_CODES: readonly KurokoErrorCode[] = [
  'invalid_input',
  'invalid_human_decision',
  'invalid_rubric',
  'invalid_config',
  'run_not_found',
]

const execute: Record<CommandName, (values: CommandValues, io: Io) => Promise<ExitCode>> = {
  spec: specCommand,
  resume: resumeCommand,
  score: scoreCommand,
  validate: validateCommand,
}

export async function run(argv: readonly string[], io: Io): Promise<number> {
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
        return await execute[parsed.command](parsed.values, io)
      } catch (error) {
        if (error instanceof CliError) {
          io.stderr(`kuroko: ${error.message}\n`)
          return error.exitCode
        }
        if (isKurokoError(error)) {
          io.stderr(`kuroko: ${error.code}: ${error.message}\n`)
          return USAGE_ERROR_CODES.includes(error.code) ? ExitCode.usage : ExitCode.failure
        }
        io.stderr(
          `kuroko: 実行に失敗しました: ${error instanceof Error ? error.message : String(error)}\n`,
        )
        return ExitCode.failure
      }
  }
}
