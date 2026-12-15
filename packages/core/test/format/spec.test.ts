import { describe, expect, it } from 'vitest'
import { formatSpecJson, formatSpecMarkdown, type Spec } from '../../src'
import { spec } from '../fixtures'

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
