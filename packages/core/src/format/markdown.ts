import type {
  AcceptanceCriterion,
  Assumption,
  Constraint,
  DecisionCondition,
  DecisionRow,
  RelatedTicket,
  Spec,
} from '../contracts'
import { markdownInline as inline, markdownTable } from './table'

export interface FormatSpecMarkdownOptions {
  /** 見出しと項目名の言語。既定 'ja'。Spec の本文は翻訳しない */
  language?: 'ja' | 'en'
}

type Level = 'high' | 'medium' | 'low'

type Labels = {
  specId: string
  version: string
  feedback: string
  facts: string
  codeFindings: string
  provenance: (p: Spec['provenance']) => string
  problem: string
  relatedTickets: string
  relations: Record<RelatedTicket['relation'], string>
  goals: string
  acceptanceCriteria: string
  verification: string
  verifications: Record<AcceptanceCriterion['verification'], string>
  metric: string
  target: string
  window: string
  evidence: string
  codeEvidence: string
  outOfScope: string
  handoffs: string
  reason: string
  constraints: string
  constraintKinds: Record<Constraint['kind'], string>
  prohibitions: string
  affectedAreas: string
  priorityRules: string
  rationale: string
  assumptions: string
  sources: Record<Assumption['source'], string>
  riskIfWrong: string
  needsConfirmation: string
  proposalQuestion: string
  effort: string
  alternative: string
  openQuestions: string
  blocking: string
  nonBlocking: string
  owner: string
  risks: string
  likelihood: string
  impact: string
  mitigation: string
  levels: Record<Level, string>
  dependencies: string
  testPlan: string
  scenarios: string
  scenarioColumns: readonly [string, string, string, string, string]
  unchanged: string
  decisionTable: string
  decisionColumns: readonly [string, string, string, string, string]
  folded: (covers: string, reason: string) => string
  decisionRows: string
  separator: string
  paren: (text: string) => string
}

const LABELS: Record<'ja' | 'en', Labels> = {
  ja: {
    specId: 'Spec ID',
    version: '版',
    feedback: '根拠のフィードバック',
    facts: '根拠の事実',
    codeFindings: '根拠のコードの事実',
    provenance: (p) =>
      `生成: run \`${p.runId}\` / モデル \`${p.modelId}\` / プロンプト \`${p.promptVersion}\` / Intake ${p.intakeVersion} 回目 / ${p.createdAt}`,
    problem: '課題',
    relatedTickets: '関連チケット',
    relations: { duplicate: '重複（元のチケット）', related: '関連' },
    goals: 'ゴール',
    acceptanceCriteria: '完了条件',
    verification: '検証',
    verifications: {
      automated_test: '自動テスト',
      manual_check: '手動確認',
      metric: '指標',
      demo: 'デモ',
    },
    metric: '指標',
    target: '目標',
    window: '期間',
    evidence: '根拠',
    codeEvidence: 'コードの事実',
    outOfScope: '非対象',
    handoffs: '担当の分かれ',
    reason: '理由',
    constraints: '制約',
    constraintKinds: { technical: '技術', business: 'ビジネス', legal: '法務', design: 'デザイン' },
    prohibitions: '禁止事項',
    affectedAreas: '影響範囲',
    priorityRules: '優先順位ルール',
    rationale: '理由',
    assumptions: '前提',
    sources: {
      stated_by_customer: '顧客の発言',
      stated_by_stakeholder: '関係者の発言',
      inferred: '推測',
      default: '既定',
    },
    riskIfWrong: '外れた場合のリスク',
    needsConfirmation: '要確認',
    proposalQuestion: '問い',
    effort: '作る重さ',
    alternative: 'ほかの案',
    openQuestions: '未確定事項',
    blocking: 'ブロッキング',
    nonBlocking: '非ブロッキング',
    owner: '担当',
    risks: 'リスク',
    likelihood: '発生可能性',
    impact: '影響',
    mitigation: '対策',
    levels: { high: '高', medium: '中', low: '低' },
    dependencies: '依存',
    testPlan: 'テスト計画',
    scenarios: '場面ごとの見え方',
    scenarioColumns: ['#', '誰が', 'どの場面で', '今', '変更後'],
    unchanged: '変えない',
    decisionTable: '付録: 判定表',
    decisionColumns: ['ID', '条件', '今', '変更後', '見え方'],
    folded: (covers, reason) => `（${covers} は値を問わない。理由: ${reason}）`,
    decisionRows: '判定表の行',
    separator: ' / ',
    paren: (text) => `（${text}）`,
  },
  en: {
    specId: 'Spec ID',
    version: 'Version',
    feedback: 'Source feedback',
    facts: 'Source facts',
    codeFindings: 'Source code findings',
    provenance: (p) =>
      `Generated: run \`${p.runId}\` / model \`${p.modelId}\` / prompt \`${p.promptVersion}\` / intake attempt ${p.intakeVersion} / ${p.createdAt}`,
    problem: 'Problem',
    relatedTickets: 'Related tickets',
    relations: { duplicate: 'duplicate (original ticket)', related: 'related' },
    goals: 'Goals',
    acceptanceCriteria: 'Acceptance criteria',
    verification: 'Verification',
    verifications: {
      automated_test: 'automated test',
      manual_check: 'manual check',
      metric: 'metric',
      demo: 'demo',
    },
    metric: 'Metric',
    target: 'target',
    window: 'window',
    evidence: 'Evidence',
    codeEvidence: 'Code findings',
    outOfScope: 'Out of scope',
    handoffs: 'Handoffs',
    reason: 'reason',
    constraints: 'Constraints',
    constraintKinds: {
      technical: 'technical',
      business: 'business',
      legal: 'legal',
      design: 'design',
    },
    prohibitions: 'Must not',
    affectedAreas: 'Affected areas',
    priorityRules: 'Priority rules',
    rationale: 'rationale',
    assumptions: 'Assumptions',
    sources: {
      stated_by_customer: 'stated by customer',
      stated_by_stakeholder: 'stated by stakeholder',
      inferred: 'inferred',
      default: 'default',
    },
    riskIfWrong: 'risk if wrong',
    needsConfirmation: 'needs confirmation',
    proposalQuestion: 'Question',
    effort: 'Effort',
    alternative: 'Alternative',
    openQuestions: 'Open questions',
    blocking: 'blocking',
    nonBlocking: 'non-blocking',
    owner: 'owner',
    risks: 'Risks',
    likelihood: 'likelihood',
    impact: 'impact',
    mitigation: 'mitigation',
    levels: { high: 'high', medium: 'medium', low: 'low' },
    dependencies: 'Dependencies',
    testPlan: 'Test plan',
    scenarios: 'What each person sees',
    scenarioColumns: ['#', 'Who', 'When', 'Now', 'After'],
    unchanged: 'No change',
    decisionTable: 'Appendix: decision table',
    decisionColumns: ['ID', 'Conditions', 'Now', 'After', 'Scenarios'],
    folded: (covers, reason) => ` (any value of ${covers}; reason: ${reason})`,
    decisionRows: 'Decision table rows',
    separator: ', ',
    paren: (text) => ` (${text})`,
  },
}

const idList = (ids: readonly string[]): string => ids.map(inline).join(', ')

const section = (title: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [] : [`## ${title}`, '', ...lines, '']

const table = (columns: readonly string[], rows: readonly (readonly string[])[]): string[] =>
  rows.length === 0 ? [] : markdownTable(columns, rows)

const conditionText = (condition: DecisionCondition): string =>
  `${condition.codeFindingId} = ${condition.value}`

/** 人間向けの Markdown。場面ごとの見え方があれば題の直後に表で出し、判定表は付録として最後に出す。任意項目が空のセクションは出さず、本文中の改行は空白1つにまとめ、`<` は `&lt;` にして HTML として解釈させない */
export function formatSpecMarkdown(spec: Spec, options: FormatSpecMarkdownOptions = {}): string {
  const l = LABELS[options.language ?? 'ja']
  const join = (parts: readonly string[]) => parts.join(l.separator)
  const { paren } = l
  const codeRefs = (ids: readonly string[] | undefined): string[] =>
    ids && ids.length > 0 ? [`${l.codeEvidence}: ${idList(ids)}`] : []

  const scenarios = table(
    l.scenarioColumns,
    (spec.scenarios ?? []).map((scenario) => [
      scenario.id,
      scenario.who,
      scenario.situation,
      scenario.now,
      scenario.after ?? l.unchanged,
    ]),
  )
  const scenarioIdsOf = (row: DecisionRow): string =>
    (spec.scenarios ?? [])
      .filter((scenario) => scenario.decisionRowIds.includes(row.id))
      .map((scenario) => scenario.id)
      .join(', ')
  const decisionTable = table(
    l.decisionColumns,
    (spec.decisionTable ?? []).map((row) => [
      row.id,
      `${row.conditions.map(conditionText).join(', ')}${
        row.covers && row.covers.length > 0
          ? l.folded(row.covers.join(', '), row.foldedReason ?? '')
          : ''
      }`,
      row.current,
      row.changed ? (row.after ?? '') : l.unchanged,
      scenarioIdsOf(row),
    ]),
  )

  const criteria = spec.acceptanceCriteria.flatMap((ac) => [
    `### ${inline(ac.id)}`,
    '',
    `- **Given** ${inline(ac.given)}`,
    `- **When** ${inline(ac.when)}`,
    `- **Then** ${inline(ac.then)}`,
    `- ${l.verification}: ${l.verifications[ac.verification]}`,
    ...(ac.metric
      ? [
          `- ${l.metric}: ${inline(ac.metric.name)}${paren(
            join([`${l.target} ${ac.metric.target}`, `${l.window} ${inline(ac.metric.window)}`]),
          )}`,
        ]
      : []),
    `- ${l.evidence}: ${idList(ac.factIds)}`,
    ...codeRefs(ac.codeFindingIds).map((line) => `- ${line}`),
    ...(ac.decisionRowIds && ac.decisionRowIds.length > 0
      ? [`- ${l.decisionRows}: ${idList(ac.decisionRowIds)}`]
      : []),
    '',
  ])

  return [
    `# ${inline(spec.title)}`,
    '',
    ...section(l.scenarios, scenarios),
    `- ${l.specId}: \`${spec.specId}\`${l.separator}${l.version}: ${spec.version}`,
    `- ${l.feedback}: ${idList(spec.traceability.feedbackIds)}`,
    `- ${l.facts}: ${idList(spec.traceability.factIds)}`,
    ...(spec.traceability.codeFindingIds && spec.traceability.codeFindingIds.length > 0
      ? [`- ${l.codeFindings}: ${idList(spec.traceability.codeFindingIds)}`]
      : []),
    `- ${l.provenance(spec.provenance)}`,
    '',
    ...section(l.problem, [inline(spec.problemStatement)]),
    ...section(
      l.relatedTickets,
      (spec.relatedTickets ?? []).map(
        (t) => `- **${inline(t.ticketId)}** ${inline(t.reason)}${paren(l.relations[t.relation])}`,
      ),
    ),
    ...section(
      l.goals,
      spec.goals.map((goal) => `- **${inline(goal.id)}** ${inline(goal.statement)}`),
    ),
    ...(criteria.length > 0 ? [`## ${l.acceptanceCriteria}`, '', ...criteria] : []),
    ...section(
      l.outOfScope,
      spec.outOfScope.map(
        (oos) =>
          `- **${inline(oos.id)}** ${inline(oos.statement)}${paren(`${l.reason}: ${inline(oos.reason)}`)}`,
      ),
    ),
    ...section(
      l.handoffs,
      (spec.handoffs ?? []).map(
        (h) =>
          `- **${inline(h.id)}** ${inline(h.statement)}${h.owner ? paren(`${l.owner}: ${inline(h.owner)}`) : ''}`,
      ),
    ),
    ...section(
      l.constraints,
      spec.constraints.map(
        (c) => `- **${inline(c.id)}** [${l.constraintKinds[c.kind]}] ${inline(c.statement)}`,
      ),
    ),
    ...section(
      l.prohibitions,
      (spec.prohibitions ?? []).map((p) => {
        const notes = [
          ...(p.reason ? [`${l.reason}: ${inline(p.reason)}`] : []),
          ...codeRefs(p.codeFindingIds),
        ]
        return `- **${inline(p.id)}** ${inline(p.statement)}${notes.length > 0 ? paren(join(notes)) : ''}`
      }),
    ),
    ...section(
      l.affectedAreas,
      spec.affectedAreas.map((area) => `- ${inline(area)}`),
    ),
    ...section(
      l.priorityRules,
      spec.priorityRules.map(
        (rule, i) =>
          `${i + 1}. **${inline(rule.id)}** ${inline(rule.when)} → ${inline(rule.prefer)}${paren(`${l.rationale}: ${inline(rule.rationale)}`)}`,
      ),
    ),
    ...section(
      l.assumptions,
      spec.assumptions.flatMap((a) => [
        `- **${inline(a.id)}** ${inline(a.statement)}${paren(
          join([
            l.sources[a.source],
            `${l.riskIfWrong}: ${l.levels[a.riskIfWrong]}`,
            ...(a.needsConfirmation ? [l.needsConfirmation] : []),
            ...codeRefs(a.codeFindingIds),
          ]),
        )}`,
        ...(a.proposal
          ? [
              `  - ${l.proposalQuestion}: ${inline(a.proposal.question)}`,
              `  - ${l.effort}: ${inline(a.proposal.effort)}`,
              ...a.proposal.alternatives.map(
                (alt) =>
                  `  - ${l.alternative}: ${inline(alt.statement)}${paren(
                    join([`${l.effort}: ${inline(alt.effort)}`, ...codeRefs(alt.codeFindingIds)]),
                  )}`,
              ),
            ]
          : []),
      ]),
    ),
    ...section(
      l.openQuestions,
      spec.openQuestions.map(
        (q) =>
          `- **${inline(q.id)}** ${inline(q.question)}${paren(
            join([
              q.blocking ? l.blocking : l.nonBlocking,
              ...(q.owner ? [`${l.owner}: ${inline(q.owner)}`] : []),
              ...codeRefs(q.codeFindingIds),
            ]),
          )}`,
      ),
    ),
    ...section(
      l.risks,
      spec.risks.map(
        (r) =>
          `- **${inline(r.id)}** ${inline(r.statement)}${paren(
            join([
              `${l.likelihood}: ${l.levels[r.likelihood]}`,
              `${l.impact}: ${l.levels[r.impact]}`,
              ...(r.mitigation ? [`${l.mitigation}: ${inline(r.mitigation)}`] : []),
              ...codeRefs(r.codeFindingIds),
            ]),
          )}`,
      ),
    ),
    ...section(
      l.dependencies,
      spec.dependencies.map((d) => `- ${inline(d)}`),
    ),
    ...section(
      l.testPlan,
      spec.testPlan.map((item) => `- **${inline(item.criterionId)}** ${inline(item.approach)}`),
    ),
    ...section(l.decisionTable, decisionTable),
  ]
    .join('\n')
    .trimEnd()
    .concat('\n')
}
