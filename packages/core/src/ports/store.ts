import type { RunEvent, RunSnapshot, RunStatus } from '../contracts'

export interface RunListFilter {
  status?: RunStatus
  since?: string
}

export interface RunStore {
  create(snapshot: RunSnapshot): Promise<void>
  load(runId: string): Promise<RunSnapshot | null>
  /** expectedVersion が保存済みの version と一致しなければ KurokoError('version_conflict') を throw する */
  save(snapshot: RunSnapshot, opts: { expectedVersion: number }): Promise<void>
  appendEvent(runId: string, event: RunEvent): Promise<void>
  list(filter?: RunListFilter): Promise<RunSnapshot[]>
}
