import { describe, expect, it } from 'vitest'
import { formatSpecJson, formatSpecMarkdown, type Spec } from '../../src'
import { requesterSpec, spec } from '../fixtures'

const reversed = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reversed)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, inner]) => [key, reversed(inner)]),
  )
}

const metricSpec = (): Spec => ({
  ...spec(),
  acceptanceCriteria: [
    ...spec().acceptanceCriteria,
    {
      id: 'AC-2',
      given: '週次の運用で',
      when: '手作業での修正回数を数える',
      then: '修正回数が\n週3回から減る',
      verification: 'metric',
      metric: { name: '手作業での修正回数', target: 3, window: '1週間' },
      factIds: ['F2'],
    },
  ],
  prohibitions: [
    {
      id: 'PH-1',
      statement: '既存の CSV の列名を\n変えない',
      reason: '取り込み側の\nマクロが列名に依存する',
    },
    { id: 'PH-2', statement: '新しい依存を足さない' },
  ],
  openQuestions: [
    { id: 'Q1', question: 'Mac 版 Excel も対象か', blocking: false, owner: 'PM' },
    { id: 'Q2', question: '対象ブラウザはどれか', blocking: true },
  ],
})

const tabledSpec = (): Spec => {
  const base = spec()
  return {
    ...base,
    decisionTable: [
      {
        id: 'DT-1',
        conditions: [{ codeFindingId: 'K1', value: "'owner' 以外" }],
        current: '403 画面に移る',
        changed: false,
        covers: ['K2', 'K3'],
        precondition: 'K1',
        foldedReason: '契約画面に\n来られない',
      },
      {
        id: 'DT-2',
        conditions: [
          { codeFindingId: 'K1', value: "'owner'" },
          { codeFindingId: 'K2', value: 'a | b' },
        ],
        current: 'ボタンを出さない',
        changed: true,
        after: 'C:\\temp を開く',
      },
    ],
    scenarios: [
      {
        id: 'SC-1',
        who: 'オーナー',
        situation: 'プランの開始前に契約画面を開く',
        now: 'ボタンが出ない',
        after: 'ボタンが | 出る',
        decisionRowIds: ['DT-2'],
      },
      {
        id: 'SC-2',
        who: 'オーナー以外',
        situation: '契約画面を開こうとする',
        now: '開けない',
        decisionRowIds: ['DT-1'],
      },
    ],
    acceptanceCriteria: base.acceptanceCriteria.map((ac) => ({
      ...ac,
      decisionRowIds: ['DT-2', 'DT-1'],
    })),
  }
}

describe('formatSpecJson', () => {
  it('orders keys by the Spec schema regardless of the input key order', () => {
    const json = formatSpecJson(reversed(spec()) as Spec)
    expect(json).toBe(formatSpecJson(spec()))
    expect(Object.keys(JSON.parse(json))).toEqual([
      'schemaVersion',
      'specId',
      'version',
      'title',
      'problemStatement',
      'goals',
      'acceptanceCriteria',
      'outOfScope',
      'constraints',
      'affectedAreas',
      'priorityRules',
      'assumptions',
      'openQuestions',
      'risks',
      'dependencies',
      'testPlan',
      'traceability',
      'provenance',
    ])
    expect(Object.keys(JSON.parse(json).acceptanceCriteria[0])).toEqual([
      'id',
      'given',
      'when',
      'then',
      'verification',
      'factIds',
    ])
    expect(JSON.parse(json)).toEqual(spec())
  })

  it('puts prohibitions right after constraints, and leaves the key out when the spec has none', () => {
    const json = JSON.parse(formatSpecJson(reversed(metricSpec()) as Spec))
    const keys = Object.keys(json)
    expect(keys.indexOf('prohibitions')).toBe(keys.indexOf('constraints') + 1)
    expect(json.prohibitions).toEqual(metricSpec().prohibitions)
    expect(Object.keys(json.prohibitions[0])).toEqual(['id', 'statement', 'reason'])
    expect(JSON.parse(formatSpecJson(spec()))).not.toHaveProperty('prohibitions')
  })

  it('puts the decision table and the scenarios right after goals, only when the spec has them', () => {
    const json = JSON.parse(formatSpecJson(reversed(tabledSpec()) as Spec))
    const keys = Object.keys(json)
    expect(keys.slice(keys.indexOf('goals'), keys.indexOf('goals') + 4)).toEqual([
      'goals',
      'decisionTable',
      'scenarios',
      'acceptanceCriteria',
    ])
    expect(Object.keys(json.decisionTable[0])).toEqual([
      'id',
      'conditions',
      'current',
      'changed',
      'covers',
      'precondition',
      'foldedReason',
    ])
    expect(json.acceptanceCriteria[0].decisionRowIds).toEqual(['DT-2', 'DT-1'])
    expect(json).toEqual(tabledSpec())
  })

  it('keeps nested optional objects in schema order and drops keys outside the schema', () => {
    const withExtra = { ...metricSpec(), zeta: 1, alpha: { b: 1, a: 2 } } as Spec
    const parsed = JSON.parse(formatSpecJson(reversed(withExtra) as Spec))
    expect(parsed).not.toHaveProperty('zeta')
    expect(parsed).not.toHaveProperty('alpha')
    expect(Object.keys(parsed.acceptanceCriteria[1].metric)).toEqual(['name', 'target', 'window'])
  })

  it('is two-space indented JSON', () => {
    expect(formatSpecJson(spec())).toMatch(/^\{\n {2}"schemaVersion": "1",\n/)
  })
})

describe('formatSpecMarkdown', () => {
  it('renders a Japanese spec', () => {
    expect(formatSpecMarkdown(metricSpec())).toMatchSnapshot()
  })

  it('renders English labels when asked', () => {
    expect(formatSpecMarkdown(metricSpec(), { language: 'en' })).toMatchSnapshot()
  })

  it('lists the code findings each item rests on, only where there are some', () => {
    const base = metricSpec()
    const citing: Spec = {
      ...base,
      acceptanceCriteria: base.acceptanceCriteria.map((ac, i) =>
        i === 0 ? { ...ac, codeFindingIds: ['K1', 'K2'] } : ac,
      ),
      prohibitions: (base.prohibitions ?? []).map((p) => ({ ...p, codeFindingIds: ['K1'] })),
      assumptions: base.assumptions.map((a) => ({ ...a, codeFindingIds: ['K2'] })),
      openQuestions: base.openQuestions.map((q) => ({ ...q, codeFindingIds: [] })),
      risks: base.risks.map((r) => ({ ...r, codeFindingIds: ['K1'] })),
      traceability: { ...base.traceability, codeFindingIds: ['K1', 'K2'] },
    }
    const ja = formatSpecMarkdown(citing)
    expect(ja).toContain('- 根拠の事実: F1, F2\n- 根拠のコードの事実: K1, K2\n')
    expect(ja).toContain('- 根拠: F1\n- コードの事実: K1, K2\n\n### AC-2')
    expect(ja).toContain('- 根拠: F2\n\n## 非対象')
    expect(ja).toContain(
      '- **PH-1** 既存の CSV の列名を 変えない（理由: 取り込み側の マクロが列名に依存する / コードの事実: K1）',
    )
    expect(ja).toContain('- **PH-2** 新しい依存を足さない（コードの事実: K1）')
    expect(ja).toContain('（推測 / 外れた場合のリスク: 中 / 要確認 / コードの事実: K2）')
    expect(ja).toContain('- **Q1** Mac 版 Excel も対象か（非ブロッキング / 担当: PM）')
    expect(ja).toContain('/ 対策: 主要ツールで読み込みを確認する / コードの事実: K1）')
    expect(formatSpecMarkdown(citing, { language: 'en' })).toContain(
      '- Source code findings: K1, K2\n',
    )
    expect(formatSpecMarkdown(base)).not.toContain('コードの事実')
  })

  it('starts with the scenarios table and puts the decision table in an appendix', () => {
    const ja = formatSpecMarkdown(tabledSpec())
    expect(
      ja.startsWith(`# CSV エクスポートの文字化けを解消する

## 場面ごとの見え方

| # | 誰が | どの場面で | 今 | 変更後 |
|---|---|---|---|---|
| SC-1 | オーナー | プランの開始前に契約画面を開く | ボタンが出ない | ボタンが \\| 出る |
| SC-2 | オーナー以外 | 契約画面を開こうとする | 開けない | 変えない |

- Spec ID: \`SPEC-1\``),
    ).toBe(true)
    expect(ja).toContain('- 根拠: F1\n- 判定表の行: DT-2, DT-1\n')
    expect(
      ja.endsWith(`## 付録: 判定表

| ID | 条件 | 今 | 変更後 | 見え方 |
|---|---|---|---|---|
| DT-1 | K1 = 'owner' 以外（K2, K3 は値を問わない。理由: 契約画面に 来られない） | 403 画面に移る | 変えない | SC-2 |
| DT-2 | K1 = 'owner', K2 = a \\| b | ボタンを出さない | C:\\\\temp を開く | SC-1 |
`),
    ).toBe(true)
    const en = formatSpecMarkdown(tabledSpec(), { language: 'en' })
    expect(en).toContain('## What each person sees\n\n| # | Who | When | Now | After |')
    expect(en).toContain('| SC-2 | オーナー以外 | 契約画面を開こうとする | 開けない | No change |')
    expect(en).toContain(
      "| DT-1 | K1 = 'owner' 以外 (any value of K2, K3; reason: 契約画面に 来られない) |",
    )
    expect(en).toContain('- Decision table rows: DT-2, DT-1\n')
  })

  it('shows the question, the effort and the alternatives of a provisional answer under it', () => {
    const ja = formatSpecMarkdown(requesterSpec())
    expect(ja).toContain(`## 前提

- **A2** 文字コードを指定済みの組織の書き出しは今のままにする（推測 / 外れた場合のリスク: 中 / 要確認 / コードの事実: K1）
  - 問い: 文字コードを指定済みの組織の書き出しも変えますか？
  - 作る重さ: 今の書き出しのまま。作り足しはない
  - ほかの案: 文字コードを指定済みの組織も Excel で開ける形に変える（作る重さ: 文字コードの設定を変えるので、同じ設定を使う取り込みにも効く / コードの事実: K1）
`)
    expect(formatSpecMarkdown(requesterSpec(), { language: 'en' })).toContain(
      '  - Alternative: 文字コードを指定済みの組織も Excel で開ける形に変える (Effort: 文字コードの設定を変えるので、同じ設定を使う取り込みにも効く, Code findings: K1)\n',
    )
  })

  it('lists the related tickets right after the problem', () => {
    const related: Spec = {
      ...spec(),
      relatedTickets: [
        { ticketId: 'TKT-7', relation: 'duplicate', reason: '同じ文字化けの報告' },
        { ticketId: 'TKT-9', relation: 'related', reason: '同じ画面の書き出し' },
      ],
    }
    expect(formatSpecMarkdown(related)).toMatch(
      /## 課題\n\n.+\n\n## 関連チケット\n\n- \*\*TKT-7\*\* 同じ文字化けの報告（重複（元のチケット））\n- \*\*TKT-9\*\* 同じ画面の書き出し（関連）\n\n## ゴール/,
    )
    expect(formatSpecMarkdown(related, { language: 'en' })).toContain(
      '- **TKT-7** 同じ文字化けの報告 (duplicate (original ticket))\n',
    )
    expect(formatSpecMarkdown(spec())).not.toContain('関連チケット')
  })

  it('lists the handoffs right after the out of scope items', () => {
    const handoffs: Spec = {
      ...spec(),
      handoffs: [
        { id: 'HO-1', statement: 'ヘルプ記事に有効期限を書く', owner: 'サポートチーム' },
        { id: 'HO-2', statement: '告知を出す' },
      ],
    }
    expect(formatSpecMarkdown(handoffs)).toMatch(
      /## 非対象\n\n(?:- .+\n)+\n## 担当の分かれ\n\n- \*\*HO-1\*\* ヘルプ記事に有効期限を書く（担当: サポートチーム）\n- \*\*HO-2\*\* 告知を出す\n\n## /,
    )
    expect(formatSpecMarkdown(handoffs, { language: 'en' })).toContain(
      '## Handoffs\n\n- **HO-1** ヘルプ記事に有効期限を書く (owner: サポートチーム)\n',
    )
    expect(formatSpecMarkdown(spec())).not.toContain('担当の分かれ')
  })

  it('escapes < in the text the model wrote so that it is not read as HTML', () => {
    const markdown = formatSpecMarkdown({
      ...spec(),
      title: '<script>alert(1)</script> を表示しない',
      goals: [{ id: 'G<1>', statement: '1 < 2 のときも > は残す' }],
    })
    expect(markdown).toContain('# &lt;script>alert(1)&lt;/script> を表示しない')
    expect(markdown).toContain('- **G&lt;1>** 1 &lt; 2 のときも > は残す')
    expect(markdown).not.toMatch(/<script/)
  })

  it('omits optional sections that are empty', () => {
    const markdown = formatSpecMarkdown({
      ...spec(),
      constraints: [],
      prohibitions: [],
      affectedAreas: [],
      assumptions: [],
      openQuestions: [],
      risks: [],
      dependencies: [],
      testPlan: [],
    })
    for (const heading of [
      '制約',
      '禁止事項',
      '影響範囲',
      '前提',
      '未確定事項',
      'リスク',
      '依存',
      'テスト計画',
    ]) {
      expect(markdown).not.toContain(`## ${heading}`)
    }
    for (const heading of ['課題', 'ゴール', '完了条件', '非対象', '優先順位ルール']) {
      expect(markdown).toContain(`## ${heading}`)
    }
    expect(markdown.endsWith('\n')).toBe(true)
    expect(markdown.endsWith('\n\n')).toBe(false)
  })
})
