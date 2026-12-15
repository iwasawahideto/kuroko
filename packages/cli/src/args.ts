import { type ParseArgsConfig, parseArgs } from 'node:util'

type Options = NonNullable<ParseArgsConfig['options']>

export type CommandName = 'spec' | 'score' | 'validate' | 'resume'

export type OutputFormat = 'json' | 'markdown' | 'both'

type OptionDoc = { flag: string; description: string }

type CommandSpec = {
  summary: string
  usage: string
  required: readonly string[]
  options: Options
  docs: readonly OptionDoc[]
}

const pipelineOptions = {
  out: { type: 'string' },
  format: { type: 'string' },
  interactive: { type: 'boolean' },
  'non-interactive': { type: 'boolean' },
  'yes-recommended': { type: 'boolean' },
  rubric: { type: 'string' },
  store: { type: 'string' },
  'max-gates': { type: 'string' },
  model: { type: 'string' },
} as const satisfies Options

const pipelineDocs: readonly OptionDoc[] = [
  {
    flag: '--out <path>',
    description: '出力先。既定は標準出力（--format both はカレントディレクトリ）',
  },
  { flag: '--format <fmt>', description: 'json | markdown | both（既定 both）' },
  { flag: '--interactive', description: 'ゲートを対話で提示する（標準入力が TTY なら既定）' },
  { flag: '--non-interactive', description: 'ゲートを提示せず、人間の判断が要れば exit 3' },
  {
    flag: '--yes-recommended',
    description:
      '推奨の選択肢を自動で選ぶ（risk ゲート・推奨のないゲート・確認が要る推測の前提の承認は対象外。対話なら聞き、非対話なら exit 3）',
  },
  { flag: '--rubric <file>', description: '採点に使うルーブリック JSON（既定 default-v1）' },
  {
    flag: '--store <dir>',
    description: 'run の保存先（既定 <OS の一時ディレクトリ>/kuroko-<uid>/runs）',
  },
  { flag: '--max-gates <n>', description: '1 run で開くゲートの上限（既定 3）' },
  { flag: '--model <provider:model>', description: '使うモデル（既定は環境変数 KUROKO_MODEL）' },
]

export const commands: Record<CommandName, CommandSpec> = {
  spec: {
    summary: 'フィードバックから Spec を作る',
    usage:
      'kuroko spec --in <file|-> [--out <path>] [--format json|markdown|both]\n' +
      '            [--interactive | --non-interactive] [--yes-recommended]\n' +
      '            [--rubric <file>] [--store <dir>] [--max-gates <n>] [--model <provider:model>]\n' +
      '            [--code-findings <file|->]',
    required: ['in'],
    options: { in: { type: 'string' }, 'code-findings': { type: 'string' }, ...pipelineOptions },
    docs: [
      { flag: '--in <file|->', description: 'フィードバックのファイル。- は標準入力' },
      {
        flag: '--code-findings <file|->',
        description: '既存コードを調べた事実（CodeFinding の配列の JSON）。- は標準入力',
      },
      ...pipelineDocs,
    ],
  },
  resume: {
    summary: 'ゲートで止まった run を人間の決定で再開する',
    usage:
      'kuroko resume --run <id> --gate <id> --decision <json|-> [--in <file|->]\n' +
      '              [spec と同じ出力・ゲート・モデルのオプション]',
    required: ['run', 'gate', 'decision'],
    options: {
      run: { type: 'string' },
      gate: { type: 'string' },
      decision: { type: 'string' },
      in: { type: 'string' },
      ...pipelineOptions,
    },
    docs: [
      { flag: '--run <id>', description: '再開する run の ID' },
      { flag: '--gate <id>', description: '決定を送るゲートの ID' },
      { flag: '--decision <json|->', description: 'HumanDecision の JSON。- は標準入力' },
      {
        flag: '--in <file|->',
        description: '元のフィードバック（Intake 段階のゲートに answer するときは必須）',
      },
      ...pipelineDocs,
    ],
  },
  score: {
    summary: '既存の Spec をルーブリックで採点する',
    usage:
      'kuroko score --spec <file|-> [--in <file|->] [--rubric <file>] [--out <file>] [--model <provider:model>]\n' +
      '             [--code-findings <file|->]',
    required: ['spec'],
    options: {
      spec: { type: 'string' },
      in: { type: 'string' },
      rubric: { type: 'string' },
      out: { type: 'string' },
      model: { type: 'string' },
      'code-findings': { type: 'string' },
    },
    docs: [
      { flag: '--spec <file|->', description: '採点する Spec の JSON。- は標準入力' },
      { flag: '--in <file|->', description: '元のフィードバック（任意。引用・数値の照合に使う）' },
      { flag: '--rubric <file>', description: 'ルーブリック JSON（既定 default-v1）' },
      { flag: '--out <file>', description: '採点結果（EvalScore JSON）の出力先。既定は標準出力' },
      {
        flag: '--model <provider:model>',
        description: '採点モデル（既定は環境変数 KUROKO_MODEL）',
      },
      {
        flag: '--code-findings <file|->',
        description: 'Spec が codeFindingIds で参照するコードの事実（JSON）。照合と採点に使う',
      },
    ],
  },
  validate: {
    summary: '既存の Spec を検証する（スキーマ + SpecLint）',
    usage: 'kuroko validate --spec <file|->',
    required: ['spec'],
    options: { spec: { type: 'string' } },
    docs: [{ flag: '--spec <file|->', description: '検証する Spec の JSON。- は標準入力' }],
  },
}

export type CommandValues = Readonly<Record<string, string | boolean | undefined>>

export type ParsedArgs =
  | { kind: 'help'; command?: CommandName }
  | { kind: 'version' }
  | { kind: 'command'; command: CommandName; values: CommandValues }
  | { kind: 'error'; message: string }

const helpOptions = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const satisfies Options

const FORMATS: readonly OutputFormat[] = ['json', 'markdown', 'both']

function isCommandName(name: string): name is CommandName {
  return Object.hasOwn(commands, name)
}

function invalidArgs(error: unknown): ParsedArgs {
  return {
    kind: 'error',
    message: `引数が不正です（invalid arguments）: ${(error as Error).message}`,
  }
}

function checkValues(values: CommandValues): string | undefined {
  const format = values.format
  if (typeof format === 'string' && !FORMATS.includes(format as OutputFormat)) {
    return `--format は json / markdown / both のいずれかです（got "${format}"）`
  }
  const maxGates = values['max-gates']
  if (typeof maxGates === 'string' && !/^[1-9]\d*$/.test(maxGates)) {
    return `--max-gates は 1 以上の整数です（got "${maxGates}"）`
  }
  if (values.interactive && values['non-interactive']) {
    return '--interactive と --non-interactive は同時に指定できません'
  }
  if (values.in === '-' && values.decision === '-') {
    return '--in と --decision の両方に標準入力（-）は使えません'
  }
  if (values['code-findings'] === '-') {
    if (values.in === '-') return '--in と --code-findings の両方に標準入力（-）は使えません'
    if (values.spec === '-') return '--spec と --code-findings の両方に標準入力（-）は使えません'
  }
  for (const [name, value] of Object.entries(values)) {
    if (value === '') return `--${name} の値が空です`
  }
  return undefined
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const [first, ...rest] = argv

  if (first === undefined || first.startsWith('-')) {
    try {
      const { values } = parseArgs({ args: [...argv], options: helpOptions, strict: true })
      if (values.version) return { kind: 'version' }
      if (values.help) return { kind: 'help' }
      return { kind: 'error', message: 'コマンドを指定してください（a command is required）' }
    } catch (error) {
      return invalidArgs(error)
    }
  }

  if (!isCommandName(first)) {
    return { kind: 'error', message: `不明なコマンドです（unknown command）: ${first}` }
  }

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
    return invalidArgs(error)
  }

  if (values.help) return { kind: 'help', command: first }

  const missing = command.required.filter((name) => values[name] === undefined)
  if (missing.length > 0) {
    return {
      kind: 'error',
      message: `必須のオプションがありません（missing required option）: ${missing.map((name) => `--${name}`).join(', ')}`,
    }
  }

  const defined: CommandValues = Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string | boolean] =>
        typeof entry[1] === 'string' || typeof entry[1] === 'boolean',
    ),
  )
  const problem = checkValues(defined)
  if (problem) return { kind: 'error', message: problem }
  return { kind: 'command', command: first, values: defined }
}
