import { z } from 'zod'
import { CodeFindings, FeedbackInput, Tickets } from '../contracts'

const phrases = z.array(z.string().trim().min(1)).default([])

export const GoldenExpectations = z.object({
  mustHaveFacts: phrases,
  mustAsk: phrases,
  mustNotClaim: phrases,
  expectedOutOfScope: phrases,
  /** Spec の relatedTickets に載るべきチケットの ID（完全一致）。決定論チェックだけに使い、採点モデルには渡さない */
  expectedRelatedTickets: z.array(z.string().trim().min(1)).optional(),
  /** 担当の分かれ（handoffs）に出て、完了条件には出ないべき作業。決定論チェックだけに使い、採点モデルには渡さない */
  expectedHandoffs: z.array(z.string().trim().min(1)).optional(),
})
export type GoldenExpectations = z.infer<typeof GoldenExpectations>
export type GoldenExpectationsInit = z.input<typeof GoldenExpectations>

export const GoldenSplit = z.enum(['dev', 'holdout'])
export type GoldenSplit = z.infer<typeof GoldenSplit>

export const GoldenRecord = z.object({
  id: z.string().min(1),
  /** holdout はプロンプト調整に使わない */
  split: GoldenSplit,
  feedback: FeedbackInput,
  /** 既存コードを調べた事実。start() にそのまま渡す */
  codeFindings: CodeFindings.optional(),
  /** 関連チケットの検索が返すチケット。生成では ticketSearch がそのまま返す */
  tickets: Tickets.optional(),
  /** 人手で書いた理想の Spec。部分的な期待値でもよい（SpecDraft として妥当な場合だけ決定論チェックにかける） */
  idealSpec: z.record(z.string(), z.unknown()).optional(),
  expectations: GoldenExpectations,
  tags: z.array(z.string()).default([]),
  notes: z.string().optional(),
})
export type GoldenRecord = z.infer<typeof GoldenRecord>
export type GoldenRecordInit = z.input<typeof GoldenRecord>

const GoldenLine = GoldenRecord.extend({ split: GoldenSplit.optional() })

export interface GoldenSource {
  name: string
  text: string
  /** ファイル名から決まる分割。行の `split` は省略でき、書くならこれと一致させる */
  split?: GoldenSplit
}

export interface GoldenParseError {
  source: string
  /** 1 始まりの行番号。ファイルを跨ぐ ID の重複も、後に出た行で報告する */
  line: number
  message: string
}

export interface GoldenParseResult {
  records: GoldenRecord[]
  errors: GoldenParseError[]
}

/** JSONL（1行1件）の Golden Dataset を解析する。ファイルは読まない（読み込みは呼び出し側が行う） */
export function parseGoldenDataset(input: string | readonly GoldenSource[]): GoldenParseResult {
  const sources = typeof input === 'string' ? [{ name: '(input)', text: input }] : input
  const records: GoldenRecord[] = []
  const errors: GoldenParseError[] = []
  const seen = new Map<string, string>()
  for (const source of sources) {
    source.text.split(/\r?\n/).forEach((raw, index) => {
      const line = index + 1
      if (raw.trim() === '') return
      const fail = (message: string) => errors.push({ source: source.name, line, message })
      let json: unknown
      try {
        json = JSON.parse(raw)
      } catch (error) {
        fail(`invalid JSON: ${error instanceof Error ? error.message : String(error)}`)
        return
      }
      const parsed = GoldenLine.safeParse(json)
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          fail(`${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
        }
        return
      }
      const split = parsed.data.split ?? source.split
      if (split === undefined) {
        fail('split: required when the source has no split')
        return
      }
      if (source.split !== undefined && split !== source.split) {
        fail(`split: "${split}" does not match the source split "${source.split}"`)
        return
      }
      const firstSeen = seen.get(parsed.data.id)
      if (firstSeen !== undefined) {
        fail(`duplicate id "${parsed.data.id}" (first seen at ${firstSeen})`)
        return
      }
      seen.set(parsed.data.id, `${source.name}:${line}`)
      records.push({ ...parsed.data, split })
    })
  }
  return { records, errors }
}
