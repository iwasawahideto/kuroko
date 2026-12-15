import { z } from 'zod'
import { CodeFindings } from './code-finding'
import { isoDateTime, schemaVersion } from './common'
import { CritiqueReport } from './critique'
import { EvalScore } from './eval'
import { StoredFeedbackInput } from './feedback'
import { DecisionRecord, HumanGate } from './gate'
import { Spec, SpecDraft } from './spec'
import { Tickets } from './ticket'
import { TriageResult } from './triage'

export const RunStatus = z.enum([
  'created',
  'intaking',
  'needs_input',
  'drafting',
  'critiquing',
  'awaiting_human',
  'finalizing',
  'completed',
  'failed',
  'cancelled',
])
export type RunStatus = z.infer<typeof RunStatus>

export const RunFailureReason = z.enum([
  'invalid_model_output',
  'model_unavailable',
  'no_human_gate_handler',
  'gate_timeout',
  'gate_budget_exceeded',
  'concurrent_update',
])
export type RunFailureReason = z.infer<typeof RunFailureReason>

export const RunEventType = z.enum([
  'run_started',
  'stage_started',
  'stage_completed',
  'gate_opened',
  'gate_decided',
  'spec_revised',
  'critique_recorded',
  'run_failed',
  'run_cancelled',
  'run_completed',
])
export type RunEventType = z.infer<typeof RunEventType>

export const RunEvent = z.object({
  schemaVersion,
  /** run 内の連番（0始まり） */
  seq: z.number().int().nonnegative(),
  runId: z.string(),
  at: isoDateTime,
  type: RunEventType,
  /** イベント固有の内容（gate_decided なら gateId・決定内容・決定者） */
  payload: z.record(z.string(), z.unknown()).default({}),
  promptVersion: z.string().optional(),
  modelId: z.string().optional(),
  /** 原文のハッシュ（原文そのものは保存しない） */
  inputHash: z.string().optional(),
})
export type RunEvent = z.infer<typeof RunEvent>

export const Resolution = z.object({
  /** duplicate: 既存のチケットと同じ依頼。in_progress: 進行中のチケットで片付く。no_change_needed: 今のプロダクトのまま、設定・ヘルプ・運用で片付く */
  kind: z.enum(['duplicate', 'in_progress', 'no_change_needed']),
  statement: z.string(),
  ticketIds: z.array(z.string()).optional(),
  codeFindingIds: z.array(z.string()).optional(),
})
export type Resolution = z.infer<typeof Resolution>

export const RunAttempts = z.object({
  intake: z.number().int().nonnegative(),
  pm: z.number().int().nonnegative(),
  critic: z.number().int().nonnegative(),
})
export type RunAttempts = z.infer<typeof RunAttempts>

export const RunFailure = z.object({
  reason: RunFailureReason,
  detail: z.string().optional(),
})
export type RunFailure = z.infer<typeof RunFailure>

export const RunSnapshotBase = z.object({
  schemaVersion,
  id: z.string(),
  /** 楽観的ロック用の版（1始まり、保存ごとに +1） */
  version: z.number().int().min(1),
  status: RunStatus,
  /** 保存用の入力。原文は既定で持たない */
  input: StoredFeedbackInput,
  /** 原文のハッシュ。算出はパイプラインが行う */
  inputHash: z.string(),
  triage: TriageResult.optional(),
  /** 既存コードを調べた事実（Redactor 適用後）。渡されず、調べてもいない run では undefined */
  codeFindings: CodeFindings.optional(),
  /** 関連チケットを探すポートが返したチケット（Redactor 適用後。依頼そのもののチケットを除く）。探していないか、探すのに失敗した run では undefined */
  tickets: Tickets.optional(),
  specDraft: SpecDraft.optional(),
  critique: CritiqueReport.optional(),
  gate: HumanGate.optional(),
  /** 人間の決定履歴（追記のみ） */
  decisions: z.array(DecisionRecord),
  events: z.array(RunEvent),
  attempts: RunAttempts,
  spec: Spec.optional(),
  score: EvalScore.optional(),
  failure: RunFailure.optional(),
  cancelReason: z.string().optional(),
  /** 人間のゲートで仕様を作らずに片付けると決めた理由（status は cancelled）。それ以外の run では undefined */
  resolution: Resolution.optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
})
export const RunSnapshot = RunSnapshotBase.superRefine((run, ctx) => {
  const require = (key: 'spec' | 'failure' | 'gate') => {
    if (run[key] === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: `${key} is required when status is "${run.status}"`,
        path: [key],
      })
    }
  }
  if (run.status === 'completed') require('spec')
  if (run.status === 'failed') require('failure')
  if (run.status === 'awaiting_human' || run.status === 'needs_input') require('gate')
  if (run.status === 'needs_input' && run.gate && run.gate.kind !== 'missing_info') {
    ctx.addIssue({
      code: 'custom',
      message: 'A needs_input run must wait on a missing_info gate',
      path: ['gate', 'kind'],
    })
  }
})
export type RunSnapshot = z.infer<typeof RunSnapshot>

export const RunResult = z.discriminatedUnion('status', [
  z.object({
    schemaVersion,
    status: z.literal('completed'),
    runId: z.string(),
    spec: Spec,
    score: EvalScore.optional(),
  }),
  z.object({
    schemaVersion,
    status: z.literal('awaiting_human'),
    runId: z.string(),
    gate: HumanGate,
  }),
  z.object({
    schemaVersion,
    status: z.literal('failed'),
    runId: z.string(),
    reason: RunFailureReason,
    detail: z.string().optional(),
  }),
  z.object({
    schemaVersion,
    /** cancel() または却下で中止した */
    status: z.literal('cancelled'),
    runId: z.string(),
    reason: z.string().optional(),
    /** 仕様を作らずに片付けたときの理由。却下や cancel() で止めたときは undefined */
    resolution: Resolution.optional(),
  }),
])
export type RunResult = z.infer<typeof RunResult>
