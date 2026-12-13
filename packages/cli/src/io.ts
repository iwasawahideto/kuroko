export const ExitCode = {
  ok: 0,
  usage: 2,
  awaitingHuman: 3,
  validation: 4,
  failure: 5,
} as const

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode]

export class CliError extends Error {
  readonly exitCode: ExitCode

  constructor(message: string, exitCode: ExitCode = ExitCode.usage) {
    super(message)
    this.name = 'CliError'
    this.exitCode = exitCode
  }
}

export type Io = {
  stdin: NodeJS.ReadableStream
  stdinIsTTY: boolean
  stdout: (text: string) => void
  stderr: (text: string) => void
  stderrIsTTY: boolean
  env: Readonly<Record<string, string | undefined>>
  cwd: string
}
