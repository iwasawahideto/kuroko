import type { CodeFinding, DecisionCondition, DecisionRow, Spec, SpecDraft } from '../contracts'
import {
  MAX_COVERAGE_STEPS,
  MAX_MISSING_COMBINATIONS,
  type SpecIssue,
  type SpecLintRuleId,
} from './rules'

export type LintCodeFinding = Pick<CodeFinding, 'id'> &
  Partial<Pick<CodeFinding, 'values' | 'relevance'>>

type Report = (code: SpecLintRuleId, message: string, path: SpecIssue['path']) => void

const ANY = Symbol('any')

type Cell = string | typeof ANY

type Dimension = { id: string; values: { label: string; key: string }[] }

const valueKey = (value: string): string => value.normalize('NFKC').replace(/\s+/g, ' ').trim()

const sameCondition = (a: DecisionCondition, b: DecisionCondition): boolean =>
  a.codeFindingId === b.codeFindingId && valueKey(a.value) === valueKey(b.value)

const isBlank = (text: string | undefined): boolean => (text ?? '').trim() === ''

const isFolded = (row: DecisionRow): boolean => (row.covers ?? []).length > 0

const overlaps = (folded: DecisionRow, other: DecisionRow): boolean =>
  folded.conditions.every((condition) => {
    const theirs = other.conditions.find((c) => c.codeFindingId === condition.codeFindingId)
    return theirs === undefined || valueKey(theirs.value) === valueKey(condition.value)
  })

const checkFolds = (rows: readonly DecisionRow[], report: Report): void => {
  rows.forEach((row, i) => {
    if (!isFolded(row)) return
    const { precondition } = row
    if (precondition === undefined || isBlank(row.foldedReason)) {
      report(
        'FOLDED_WITHOUT_PRECONDITION',
        `${row.id}: a folded row needs a precondition and a foldedReason`,
        ['decisionTable', i],
      )
      return
    }
    if (!row.conditions.some((condition) => sameCondition(condition, precondition))) {
      report(
        'FOLDED_WITHOUT_PRECONDITION',
        `${row.id}: the precondition must be one of the row's conditions`,
        ['decisionTable', i, 'precondition'],
      )
      return
    }
    const splitting = rows.filter((other) => other !== row && overlaps(row, other))
    if (splitting.length > 0) {
      report(
        'FOLDED_PRECONDITION_NOT_FALSE',
        `${row.id}: ${precondition.codeFindingId} = ${precondition.value} does not make ${(row.covers ?? []).join(', ')} irrelevant, because ${splitting.map((other) => other.id).join(', ')} also applies to it`,
        ['decisionTable', i, 'precondition'],
      )
    }
  })
}

const checkConditionValues = (
  rows: readonly DecisionRow[],
  findings: ReadonlyMap<string, LintCodeFinding>,
  report: Report,
): void => {
  const check = (condition: DecisionCondition, rowId: string, path: SpecIssue['path']) => {
    const values = findings.get(condition.codeFindingId)?.values
    if (values === undefined) return
    if (values.some((v) => valueKey(v.value) === valueKey(condition.value))) return
    report(
      'DECISION_CONDITION_UNKNOWN',
      `${rowId}: "${condition.value}" is not a value of ${condition.codeFindingId}`,
      path,
    )
  }
  rows.forEach((row, i) => {
    row.conditions.forEach((condition, j) => {
      check(condition, row.id, ['decisionTable', i, 'conditions', j, 'value'])
    })
    if (row.precondition) {
      check(row.precondition, row.id, ['decisionTable', i, 'precondition', 'value'])
    }
  })
}

const relevantDimensions = (
  findings: readonly LintCodeFinding[],
  rows: readonly DecisionRow[],
): Dimension[] => {
  const conditioned = new Set(rows.flatMap((row) => row.conditions.map((c) => c.codeFindingId)))
  return findings.flatMap((finding) =>
    (finding.relevance === 'context' && !conditioned.has(finding.id)) ||
    finding.values === undefined ||
    finding.values.length === 0
      ? []
      : [
          {
            id: finding.id,
            values: finding.values.map((v) => ({ label: v.value, key: valueKey(v.value) })),
          },
        ],
  )
}

const checkCoverage = (
  rows: readonly DecisionRow[],
  dimensions: readonly Dimension[],
  report: Report,
): void => {
  const cubes: Map<string, Cell>[] = []
  rows.forEach((row, i) => {
    const cube = new Map<string, Cell>()
    const unstated: string[] = []
    for (const dimension of dimensions) {
      const condition = row.conditions.find((c) => c.codeFindingId === dimension.id)
      if (condition) cube.set(dimension.id, valueKey(condition.value))
      else if (row.covers?.includes(dimension.id)) cube.set(dimension.id, ANY)
      else unstated.push(dimension.id)
    }
    if (unstated.length > 0) {
      report(
        'DECISION_COMBINATION_MISSING',
        `${row.id}: neither sets nor folds ${unstated.join(', ')}; add a condition or list it in covers`,
        ['decisionTable', i],
      )
      return
    }
    cubes.push(cube)
  })

  const fixedCount = (id: string) => cubes.filter((cube) => cube.get(id) !== ANY).length
  const order = [...dimensions].sort((a, b) => fixedCount(b.id) - fixedCount(a.id))
  let steps = 0
  let missing = 0
  let stopped = false

  const search = (depth: number, candidates: Map<string, Cell>[], prefix: string[]): void => {
    if (stopped) return
    steps += 1
    if (steps > MAX_COVERAGE_STEPS) {
      stopped = true
      report(
        'DECISION_COMBINATION_MISSING',
        `could not confirm within ${MAX_COVERAGE_STEPS} steps that every combination is covered; fold rows whose precondition is false`,
        ['decisionTable'],
      )
      return
    }
    const rest = order.slice(depth)
    if (candidates.length === 0) {
      if (missing === MAX_MISSING_COMBINATIONS) {
        stopped = true
        report(
          'DECISION_COMBINATION_MISSING',
          `more combinations are missing; only the first ${MAX_MISSING_COMBINATIONS} are listed`,
          ['decisionTable'],
        )
        return
      }
      missing += 1
      const anyOf = rest.map((dimension) => dimension.id).join(', ')
      const combination =
        prefix.length === 0
          ? `any combination of ${anyOf}`
          : `${prefix.join(', ')}${anyOf === '' ? '' : ` with any value of ${anyOf}`}`
      report('DECISION_COMBINATION_MISSING', `no row of the decision table covers ${combination}`, [
        'decisionTable',
      ])
      return
    }
    const [dimension] = rest
    if (dimension === undefined) return
    if (candidates.some((cube) => rest.every((d) => cube.get(d.id) === ANY))) return
    for (const value of dimension.values) {
      search(
        depth + 1,
        candidates.filter((cube) => {
          const cell = cube.get(dimension.id)
          return cell === ANY || cell === value.key
        }),
        [...prefix, `${dimension.id} = ${value.label}`],
      )
    }
  }

  search(0, cubes, [])
}

const checkReferences = (spec: Spec | SpecDraft, report: Report): void => {
  const rowIds = new Set((spec.decisionTable ?? []).map((row) => row.id))
  const check = (ids: readonly string[], owner: string, path: SpecIssue['path']) => {
    ids.forEach((id, j) => {
      if (!rowIds.has(id)) {
        report('DECISION_ROW_UNKNOWN', `${owner}: decision table row "${id}" does not exist`, [
          ...path,
          j,
        ])
      }
    })
  }
  spec.acceptanceCriteria.forEach((ac, i) => {
    check(ac.decisionRowIds ?? [], ac.id, ['acceptanceCriteria', i, 'decisionRowIds'])
  })
  const scenarios = spec.scenarios ?? []
  scenarios.forEach((scenario, i) => {
    check(scenario.decisionRowIds, scenario.id, ['scenarios', i, 'decisionRowIds'])
  })
}

const checkRows = (spec: Spec | SpecDraft, rows: readonly DecisionRow[], report: Report): void => {
  const acRows = new Set(spec.acceptanceCriteria.flatMap((ac) => ac.decisionRowIds ?? []))
  const scenarios = spec.scenarios ?? []
  const scenarioRows = new Set(scenarios.flatMap((scenario) => scenario.decisionRowIds))
  rows.forEach((row, i) => {
    if (row.changed && isBlank(row.after)) {
      report('DECISION_AFTER_EMPTY', `${row.id}: a changed row needs the result after the change`, [
        'decisionTable',
        i,
        'after',
      ])
    }
    if (row.changed && !acRows.has(row.id)) {
      report(
        'DECISION_AC_UNCOVERED',
        `${row.id}: no acceptance criterion checks this changed row`,
        ['decisionTable', i],
      )
    }
    if (row.changed && !scenarioRows.has(row.id)) {
      report(
        'SCENARIO_CHANGE_MISSING',
        `${row.id}: this changed row does not appear in the scenarios`,
        ['decisionTable', i],
      )
    }
  })
  const unchanged = rows.filter((row) => !row.changed)
  if (unchanged.length > 0 && !unchanged.some((row) => acRows.has(row.id))) {
    report(
      'DECISION_AC_UNCOVERED',
      `no acceptance criterion keeps any unchanged row (${unchanged.map((row) => row.id).join(', ')})`,
      ['acceptanceCriteria'],
    )
  }
  const byId = new Map(rows.map((row) => [row.id, row]))
  scenarios.forEach((scenario, i) => {
    const sources = scenario.decisionRowIds.flatMap((id) => byId.get(id) ?? [])
    if (sources.length === 0) return
    const changes = sources.some((row) => row.changed)
    if (changes && isBlank(scenario.after)) {
      report(
        'SCENARIO_MISMATCH',
        `${scenario.id}: cites a changed row, so it needs what is seen after the change`,
        ['scenarios', i, 'after'],
      )
    } else if (!changes && scenario.after !== undefined) {
      report(
        'SCENARIO_MISMATCH',
        `${scenario.id}: cites only unchanged rows, so after must be omitted`,
        ['scenarios', i, 'after'],
      )
    }
  })
}

export const lintDecisionTable = (
  spec: Spec | SpecDraft,
  codeFindings: readonly LintCodeFinding[] | undefined,
  report: Report,
): void => {
  checkReferences(spec, report)
  const rows = spec.decisionTable
  const dimensions = relevantDimensions(codeFindings ?? [], rows ?? [])
  if (rows === undefined) {
    if (dimensions.length > 0) {
      report(
        'DECISION_TABLE_MISSING',
        `the code findings ${dimensions.map((d) => d.id).join(', ')} are relevant, but the spec has no decision table`,
        ['decisionTable'],
      )
    }
    return
  }
  checkRows(spec, rows, report)
  checkFolds(rows, report)
  if (codeFindings === undefined) return
  checkConditionValues(rows, new Map(codeFindings.map((f) => [f.id, f])), report)
  if (dimensions.length > 0) checkCoverage(rows, dimensions, report)
}
