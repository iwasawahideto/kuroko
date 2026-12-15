import { describe, expect, it } from 'vitest'
import { formatRequesterConfirmation, type Spec } from '../../src'
import { codeFindings, provisionalAnswer, requesterSpec, spec } from '../fixtures'
import { codeWordsIn } from '../helpers'

describe('formatRequesterConfirmation', () => {
  it('puts the scenarios with row numbers, the decisions with the recommendation first, and the closing line together', () => {
    expect(formatRequesterConfirmation(requesterSpec())).toBe(`## 場面ごとの見え方

| 行 | 誰が | どの場面で | 今 | 変更後 |
|---|---|---|---|---|
| 1 | 文字コードを指定していない組織の経理担当 | 書き出した CSV を Excel で開く | 日本語が文字化けする | 日本語がそのまま読める |
| 2 | 文字コードを指定済みの組織の経理担当 | CSV を書き出す | 指定した文字コードで書き出される | 変えない |

## 決めてほしいこと

1. 文字コードを指定済みの組織の書き出しも変えますか？
   - 推す案（仮）: 文字コードを指定済みの組織の書き出しは今のままにする（作る重さ: 今の書き出しのまま。作り足しはない）
   - ほかの案: 文字コードを指定済みの組織も Excel で開ける形に変える（作る重さ: 文字コードの設定を変えるので、同じ設定を使う取り込みにも効く）

推す案でよければ OK とだけ返してください。違う場面があれば行の番号で教えてください。
`)
  })

  it('writes the English labels and closing line when asked', () => {
    const en = formatRequesterConfirmation(requesterSpec(), { language: 'en' })
    expect(en).toContain('## What each person sees\n\n| Row | Who | When | Now | After |')
    expect(en).toContain(
      '| 2 | 文字コードを指定済みの組織の経理担当 | CSV を書き出す | 指定した文字コードで書き出される | No change |',
    )
    expect(en).toContain('## What we need you to decide\n\n1. ')
    expect(en).toContain(
      '   - Recommended (provisional): 文字コードを指定済みの組織の書き出しは今のままにする (effort: ',
    )
    expect(en).toContain('   - Other option: ')
    expect(
      en.endsWith(
        'If the recommended answers work for you, just reply "OK". If anything should look different, tell us the row number.\n',
      ),
    ).toBe(true)
  })

  it('never shows ids, code findings or field names, even when every item cites them', () => {
    const base = requesterSpec()
    const [finding] = codeFindings()
    const cited: Spec = {
      ...base,
      assumptions: [
        ...base.assumptions,
        { ...provisionalAnswer(), id: 'A3', codeFindingIds: ['K1', 'K2'] },
        {
          ...provisionalAnswer(),
          id: 'A4',
          needsConfirmation: false,
          source: 'stated_by_stakeholder',
        },
      ],
    }
    for (const language of ['ja', 'en'] as const) {
      const text = formatRequesterConfirmation(cited, { language })
      expect(codeWordsIn(text)).toEqual([])
      expect(text).not.toContain(finding?.location ?? '-')
      expect(text).not.toContain(finding?.condition ?? '-')
      expect(text).not.toContain(base.decisionTable?.[0]?.current ?? '-')
    }
  })

  it('lists only the answers that are still provisional', () => {
    const confirmed = requesterSpec()
    confirmed.assumptions = confirmed.assumptions.map((a) => ({
      ...a,
      source: 'stated_by_stakeholder',
      needsConfirmation: false,
    }))
    const text = formatRequesterConfirmation(confirmed)
    expect(text).not.toContain('## 決めてほしいこと')
    expect(
      text.endsWith(
        'この見え方でよければ OK とだけ返してください。違う場面があれば行の番号で教えてください。\n',
      ),
    ).toBe(true)
  })

  it('leaves the table and the row numbers out when the spec has no scenarios', () => {
    const { scenarios: _scenarios, ...rest } = requesterSpec()
    const text = formatRequesterConfirmation(rest)
    expect(text.startsWith('## 決めてほしいこと\n')).toBe(true)
    expect(text.endsWith('推す案でよければ OK とだけ返してください。\n')).toBe(true)
    expect(formatRequesterConfirmation({ ...spec(), assumptions: [] })).toBe(
      'この見え方でよければ OK とだけ返してください。\n',
    )
  })

  it('escapes table cells and keeps each line on one line', () => {
    const base = requesterSpec()
    const [scenario] = base.scenarios ?? []
    const answer = provisionalAnswer()
    if (!scenario || !answer.proposal) throw new Error('fixture')
    const text = formatRequesterConfirmation({
      ...base,
      scenarios: [{ ...scenario, who: '経理 | 担当\n<b>' }],
      assumptions: [{ ...answer, proposal: { ...answer.proposal, question: '変えますか\n？' } }],
    })
    expect(text).toContain('| 1 | 経理 \\| 担当 &lt;b> |')
    expect(text).toContain('1. 変えますか ？\n')
  })
})
