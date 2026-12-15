import type { FeedbackSource, Ticket, TriageResult } from '../contracts'

/** 原文は渡さない。triage は Redactor を通した原文から作ったもの。triage と source は複製なので書き換えても run には影響しない */
export interface TicketSearchQuery {
  triage: TriageResult
  /** 依頼そのもののチケット（source.id）を結果から除くのに使える。コアも同じ ID を除く */
  source: FeedbackSource
  signal?: AbortSignal
}

/** 失敗は例外で伝える。コアは run を失敗にせず、関連チケットなしで続ける */
export interface TicketSearchPort {
  search(query: TicketSearchQuery): Promise<Ticket[]>
}
