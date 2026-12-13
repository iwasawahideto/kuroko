import { type ParseArgsConfig, parseArgs } from 'node:util'

type Options = NonNullable<ParseArgsConfig['options']>

export type CommandName = 'spec' | 'score' | 'validate' | 'resume'

type CommandSpec = {
  summary: string
  usage: string
  required: readonly string[]
  options: Options
}

export const commands: Record<CommandName, CommandSpec> = {
  spec: {
    summary: 'Turn feedback into a Spec',
    usage: 'kuroko spec --in <file|-> [--out <file>] [--format json|markdown|both]',
    required: ['in'],
    options: {
      in: { type: 'string' },
      out: { type: 'string' },
      format: { type: 'string' },
      interactive: { type: 'boolean' },
      'non-interactive': { type: 'boolean' },
      'yes-recommended': { type: 'boolean' },
      rubric: { type: 'string' },
      store: { type: 'string' },
      'max-gates': { type: 'string' },
    },
  },
  score: {
    summary: 'Score an existing Spec with a rubric',
    usage: 'kuroko score --spec <file> [--rubric <file>] [--out <file>]',
    required: ['spec'],
    options: {
      spec: { type: 'string' },
      rubric: { type: 'string' },
      out: { type: 'string' },
    },
  },
  validate: {
    summary: 'Validate an existing Spec',
    usage: 'kuroko validate --spec <file>',
    required: ['spec'],
    options: {
      spec: { type: 'string' },
    },
  },
  resume: {
    summary: 'Resume a run waiting at a human gate',
    usage: 'kuroko resume --run <id> --gate <id> --decision <json|->',
    required: ['run', 'gate', 'decision'],
    options: {
      run: { type: 'string' },
      gate: { type: 'string' },
      decision: { type: 'string' },
    },
  },
}

export type ParsedArgs =
  | { kind: 'help'; command?: CommandName }
  | { kind: 'version' }
  | { kind: 'command'; command: CommandName; values: Record<string, string | boolean> }
  | { kind: 'error'; message: string }

const helpOptions = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const satisfies Options

function isCommandName(name: string): name is CommandName {
  return Object.hasOwn(commands, name)
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const [first, ...rest] = argv

  if (first === undefined || first.startsWith('-')) {
    try {
      const { values } = parseArgs({ args: [...argv], options: helpOptions, strict: true })
      if (values.version) return { kind: 'version' }
      if (values.help) return { kind: 'help' }
      return { kind: 'error', message: 'a command is required' }
    } catch (error) {
      return { kind: 'error', message: (error as Error).message }
    }
  }

  if (!isCommandName(first)) return { kind: 'error', message: `unknown command: ${first}` }

  const command = commands[first]
  let values: Record<string, string | boolean | (string | boolean)[] | undefined>
  try {
    values = parseArgs({
      args: rest,
      options: { ...command.options, help: helpOptions.help },
      strict: true,
      allowPositionals: false,
    }).values
  } catch (error) {
    return { kind: 'error', message: (error as Error).message }
  }

  if (values.help) return { kind: 'help', command: first }

  const missing = command.required.filter((name) => values[name] === undefined)
  if (missing.length > 0) {
    return {
      kind: 'error',
      message: `missing required option: ${missing.map((name) => `--${name}`).join(', ')}`,
    }
  }

  const defined = Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string | boolean] =>
        typeof entry[1] === 'string' || typeof entry[1] === 'boolean',
    ),
  )
  return { kind: 'command', command: first, values: defined }
}
