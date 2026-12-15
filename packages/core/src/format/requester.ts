import type { Assumption, Spec, SpecDraft } from '../contracts'
import { markdownInline as inline, markdownTable } from './table'

export interface FormatRequesterConfirmationOptions {
  /** 見出しと決まり文句の言語。既定 'ja'。Spec の本文は翻訳しない */
  language?: 'ja' | 'en'
}

type Labels = {
  scenarios: string
  columns: readonly [string, string, string, string, string]
  unchanged: string
  decisions: string
  recommended: string
  alternative: string
  effort: (text: string) => string
  okWithRecommended: string
  okWithScenarios: string
  rowNumbers: string
}

const LABELS: Record<'ja' | 'en', Labels> = {
  ja: {
    scenarios: '場面ごとの見え方',
    columns: ['行', '誰が', 'どの場面で', '今', '変更後'],
    unchanged: '変えない',
    decisions: '決めてほしいこと',
    recommended: '推す案（仮）',
    alternative: 'ほかの案',
    effort: (text) => `（作る重さ: ${text}）`,
    okWithRecommended: '推す案でよければ OK とだけ返してください。',
    okWithScenarios: 'この見え方でよければ OK とだけ返してください。',
    rowNumbers: '違う場面があれば行の番号で教えてください。',
  },
  en: {
    scenarios: 'What each person sees',
    columns: ['Row', 'Who', 'When', 'Now', 'After'],
    unchanged: 'No change',
    decisions: 'What we need you to decide',
    recommended: 'Recommended (provisional)',
    alternative: 'Other option',
    effort: (text) => ` (effort: ${text})`,
    okWithRecommended: 'If the recommended answers work for you, just reply "OK".',
    okWithScenarios: 'If this works for you, just reply "OK".',
    rowNumbers: 'If anything should look different, tell us the row number.',
  },
}

const provisionalAnswers = (assumptions: readonly Assumption[]) =>
  assumptions.flatMap(({ statement, needsConfirmation, proposal }) =>
    needsConfirmation && proposal ? [{ statement, proposal }] : [],
  )

/** 起票者に送る確認の文面（Markdown）。場面ごとの見え方の表（行の番号つき）、仮の答えごとの決めてほしいこと（推す案が先頭）、締めの一文の順に並べる。起票者が読むので、Spec の ID とコードの事実は出さない。行の番号は scenarios の並び順 */
export function formatRequesterConfirmation(
  spec: Spec | SpecDraft,
  options: FormatRequesterConfirmationOptions = {},
): string {
  const l = LABELS[options.language ?? 'ja']
  const scenarios = spec.scenarios ?? []
  const provisional = provisionalAnswers(spec.assumptions)
  const table = markdownTable(
    l.columns,
    scenarios.map((scenario, i) => [
      String(i + 1),
      scenario.who,
      scenario.situation,
      scenario.now,
      scenario.after ?? l.unchanged,
    ]),
  )
  const decisions = provisional.flatMap(({ statement, proposal }, i) => [
    `${i + 1}. ${inline(proposal.question)}`,
    `   - ${l.recommended}: ${inline(statement)}${l.effort(inline(proposal.effort))}`,
    ...proposal.alternatives.map(
      (alt) => `   - ${l.alternative}: ${inline(alt.statement)}${l.effort(inline(alt.effort))}`,
    ),
  ])
  const closing = [
    provisional.length > 0 ? l.okWithRecommended : l.okWithScenarios,
    ...(scenarios.length > 0 ? [l.rowNumbers] : []),
  ]
  return [
    ...(scenarios.length > 0 ? [`## ${l.scenarios}`, '', ...table, ''] : []),
    ...(decisions.length > 0 ? [`## ${l.decisions}`, '', ...decisions, ''] : []),
    closing.join(options.language === 'en' ? ' ' : ''),
  ]
    .join('\n')
    .concat('\n')
}
