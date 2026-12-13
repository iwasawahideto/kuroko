import type { Evidence, Fact, Unknown } from '../../contracts'
import type { IntakeModelFact, IntakeModelOutput } from './schema'

export const MIN_QUOTE_LENGTH_CJK = 5
export const MIN_QUOTE_LENGTH_OTHER = 10

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/
const WORD_CHAR = /[A-Za-z0-9]/
const UNIT = /[\s\S][\p{M}\uFF9E\uFF9F]*/gu

type Normalized = { text: string; starts: number[]; ends: number[] }
type MappedChar = { char: string; start: number; end: number }

const isSpace = (item: MappedChar | undefined): boolean =>
  item !== undefined && /\s/.test(item.char)

export const normalizeWithMap = (source: string): Normalized => {
  const chars: MappedChar[] = []
  for (const match of source.matchAll(UNIT)) {
    const start = match.index
    const end = start + match[0].length
    for (const char of match[0].normalize('NFKC')) chars.push({ char, start, end })
  }
  const out: Normalized = { text: '', starts: [], ends: [] }
  const push = (char: string, start: number, end: number) => {
    out.text += char
    out.starts.push(start)
    out.ends.push(end)
  }
  let i = 0
  while (i < chars.length) {
    const first = chars[i] as MappedChar
    if (!isSpace(first)) {
      push(first.char, first.start, first.end)
      i++
      continue
    }
    let last = first
    while (isSpace(chars[i + 1])) last = chars[++i] as MappedChar
    i++
    if (WORD_CHAR.test(out.text.at(-1) ?? '') && WORD_CHAR.test(chars[i]?.char ?? '')) {
      push(' ', first.start, last.end)
    }
  }
  return out
}

export const normalizeForQuote = (text: string): string => normalizeWithMap(text).text

const isLongEnough = (normalizedQuote: string): boolean =>
  normalizedQuote.length >=
  (CJK.test(normalizedQuote) ? MIN_QUOTE_LENGTH_CJK : MIN_QUOTE_LENGTH_OTHER)

export const verifyFacts = (
  facts: readonly IntakeModelFact[],
  sourceText: string,
): { kept: Fact[]; discarded: IntakeModelFact[] } => {
  const source = normalizeWithMap(sourceText)
  const locate = (quote: string): Evidence | undefined => {
    const normalized = normalizeForQuote(quote)
    if (!isLongEnough(normalized)) return undefined
    const index = source.text.indexOf(normalized)
    if (index < 0) return undefined
    const start = source.starts[index] as number
    const end = source.ends[index + normalized.length - 1] as number
    return { quote: sourceText.slice(start, end), offset: start }
  }
  const kept: Fact[] = []
  const discarded: IntakeModelFact[] = []
  for (const fact of facts) {
    const evidence = fact.evidence.map(({ quote }) => locate(quote))
    if (evidence.every((item): item is Evidence => item !== undefined)) {
      kept.push({ ...fact, evidence })
    } else {
      discarded.push(fact)
    }
  }
  return { kept, discarded }
}

export const pruneReferences = (
  output: IntakeModelOutput,
  keptFactIds: ReadonlySet<string>,
): Pick<IntakeModelOutput, 'problems' | 'expectedOutcomes' | 'requestedSolutions'> => {
  const keep = (ids: readonly string[]) => ids.filter((id) => keptFactIds.has(id))
  return {
    problems: output.problems
      .map((problem) => ({ ...problem, factIds: keep(problem.factIds) }))
      .filter((problem) => problem.factIds.length > 0),
    expectedOutcomes: output.expectedOutcomes
      .map((outcome) => ({ ...outcome, evidenceIds: keep(outcome.evidenceIds) }))
      .filter((outcome) => outcome.evidenceIds.length > 0),
    requestedSolutions: output.requestedSolutions
      .map((solution) => ({ ...solution, evidenceIds: keep(solution.evidenceIds) }))
      .filter((solution) => solution.evidenceIds.length > 0),
  }
}

export const nextUnknownId = (unknowns: readonly Pick<Unknown, 'id'>[]): string => {
  const max = unknowns.reduce(
    (current, { id }) => Math.max(current, Number(/^U(\d+)$/.exec(id)?.[1] ?? 0)),
    0,
  )
  return `U${max + 1}`
}
