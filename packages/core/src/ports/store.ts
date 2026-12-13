import type { RunEvent, RunSnapshot, RunStatus } from '../contracts'

export interface RunListFilter {
  status?: RunStatus
  since?: string
}

export interface RunStore {
  /** version 1 の snapshot を新規保存し、snapshot.events を初期のイベント列にする。同じ id があるか version が 1 でなければ KurokoError('version_conflict') */
  create(snapshot: RunSnapshot): Promise<void>
  /** 返す snapshot の events には appendEvent で追記済みのものをすべて含める */
  load(runId: string): Promise<RunSnapshot | null>
  /**
   * 呼び出し側は snapshot.version を expectedVersion + 1 にして渡す。
   * 保存済みの version が expectedVersion と一致するときだけ置き換え、一致しなければ KurokoError('version_conflict')。
   * snapshot.events は無視し、イベント列は store 側のもの（appendEvent の結果）を正とする
   */
  save(snapshot: RunSnapshot, opts: { expectedVersion: number }): Promise<void>
  /** イベントを末尾に追記する。event.seq が既存のイベント数と一致しなければ KurokoError('version_conflict')。snapshot の version は変えない */
  appendEvent(runId: string, event: RunEvent): Promise<void>
  list(filter?: RunListFilter): Promise<RunSnapshot[]>
}
