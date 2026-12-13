import { closeSync, createReadStream, openSync, type ReadStream } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import type { HumanDecisionInit, HumanGate, HumanGateHandler, RunSnapshot } from '@kuroko/core'
import { autoApprove } from '@kuroko/core/testing'
import { CliError, type Io } from './io'
import type { Ui } from './output'

export const DECIDED_BY_HUMAN = 'kuroko-cli'
export const DECIDED_BY_RECOMMENDED = 'kuroko-cli (recommended)'

export type LineReader = {
  read(prompt: string): Promise<string | undefined>
  close(): void
}

function openTerminal(): ReadStream {
  let fd: number
  try {
    fd = openSync('/dev/tty', 'r')
  } catch {
    throw new CliError(
      '標準入力を入力に使っているため、対話できる端末がありません。--non-interactive を付けるか、--in にファイルを渡してください',
    )
  }
  try {
    return createReadStream('', { fd })
  } catch (error) {
    closeSync(fd)
    throw error
  }
}
export function createLineReader(io: Io, stdinConsumed: boolean): LineReader {
  let state: { lines: AsyncIterator<string>; close(): void } | undefined
  const open = () => {
    if (state) return state
    const terminal = stdinConsumed ? openTerminal() : undefined
    const rl = createInterface({ input: terminal ?? io.stdin, terminal: false })
    state = {
      lines: rl[Symbol.asyncIterator](),
      close: () => {
        rl.close()
        terminal?.destroy()
      },
    }
    return state
  }
  return {
    async read(prompt) {
      const { lines } = open()
      io.stderr(prompt)
      const next = await lines.next()
      if (!stdinConsumed && !io.stdinIsTTY) io.stderr(`${next.done ? '' : next.value}\n`)
      return next.done ? undefined : next.value
    },
    close() {
      state?.close()
    },
  }
}

type GateUiOptions = {
  interactive: boolean
  yesRecommended: boolean
  reader: LineReader
  ui: Ui
  loadRun: (runId: string) => Promise<RunSnapshot | undefined>
}

const indent = (text: string, prefix = '  ') =>
  text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n')

function evidenceLines(gate: HumanGate, run: RunSnapshot | undefined): string[] {
  const facts = new Map((run?.triage?.facts ?? []).map((fact) => [fact.id, fact]))
  return gate.evidence.map((ref) => {
    const fact = facts.get(ref)
    if (!fact) return `- ${ref}`
    const quotes = fact.evidence.map((e) => `「${e.quote}」`).join(' ')
    return `- ${ref}: ${quotes}`
  })
}

function renderGate(gate: HumanGate, run: RunSnapshot | undefined, ui: Ui): void {
  const kind = gate.blocking ? gate.kind : `${gate.kind}, non-blocking`
  ui.line()
  ui.line(
    `${ui.style('?', 'cyan', 'bold')} ${ui.style(gate.title, 'bold')} ${ui.style(`[${kind}]`, 'dim')}`,
  )
  ui.line(indent(gate.contextSummary))
  ui.line()
  ui.line(indent(`質問: ${gate.question}`))
  const evidence = evidenceLines(gate, run)
  if (evidence.length > 0) {
    ui.line(indent('根拠:'))
    ui.line(indent(evidence.join('\n'), '    '))
  }
  ui.line(indent('選択肢:'))
  gate.options.forEach((option, i) => {
    const mark = option.recommended ? ` ${ui.style('（推奨）', 'green')}` : ''
    ui.line(indent(`${i + 1}) ${option.label} — ${option.consequences}${mark}`, '    '))
  })
  ui.line(indent('o) その他（自由記述）', '    '))
  ui.line(indent('s) 保留（中断して、後で kuroko resume で再開する）', '    '))
  const recommended = gate.options.findIndex((option) => option.recommended)
  const chosen = gate.options[recommended]
  if (chosen) {
    ui.line(indent(`推奨: ${recommended + 1}) ${chosen.label} — 理由: ${chosen.consequences}`))
  }
}

async function askHuman(
  gate: HumanGate,
  options: GateUiOptions,
): Promise<HumanDecisionInit | undefined> {
  const { reader, ui } = options
  renderGate(gate, await options.loadRun(gate.runId), ui)
  const numbers = gate.options.length > 0 ? `1-${gate.options.length}, ` : ''
  for (;;) {
    const line = await reader.read(`選んでください [${numbers}o, s]: `)
    if (line === undefined) {
      ui.warn('入力が終わったため保留します')
      return undefined
    }
    const answer = line.trim().toLowerCase()
    if (answer === 's') return undefined
    if (answer === 'o') {
      const text = await reader.read('自由記述: ')
      if (text === undefined) {
        ui.warn('入力が終わったため保留します')
        return undefined
      }
      if (text.trim() === '') {
        ui.warn('自由記述が空です。もう一度選んでください')
        continue
      }
      ui.ok('決定: その他（自由記述）')
      return { type: 'answer', text: text.trim(), decidedBy: DECIDED_BY_HUMAN }
    }
    const option = /^\d+$/.test(answer) ? gate.options[Number(answer) - 1] : undefined
    if (option) {
      ui.ok(`決定: ${answer}) ${option.label}`)
      return { type: 'choose', optionId: option.id, decidedBy: DECIDED_BY_HUMAN }
    }
    ui.warn(`${numbers}o, s のいずれかを入力してください`)
  }
}
export function createGateHandler(options: GateUiOptions): HumanGateHandler {
  const { interactive, yesRecommended, ui } = options
  const recommended = autoApprove({ decidedBy: DECIDED_BY_RECOMMENDED })
  return async (gate, ctx) => {
    if (yesRecommended || (!interactive && !gate.blocking)) {
      const decision = await recommended(gate, ctx)
      if (decision?.type === 'choose') {
        const label = gate.options.find((option) => option.id === decision.optionId)?.label
        ui.ok(`推奨を自動で選びました: ${label ?? decision.optionId}（${gate.title}）`)
        return decision
      }
      if (yesRecommended) {
        ui.warn(
          `${gate.kind} ゲートは --yes-recommended の対象外です（risk ゲートと推奨のないゲートは自動で選びません）。人間の判断が必要です`,
        )
      }
    }
    if (!interactive) return undefined
    return askHuman(gate, options)
  }
}
