import { z } from 'zod'
import { isoDateTime, schemaVersion } from './common'
import { CritiqueReport } from './critique'
import { EvalScore } from './eval'
import { StoredFeedbackInput } from './feedback'
import { DecisionRecord, HumanGate } from './gate'
import { Spec, SpecDraft } from './spec'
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
  /** 契約のバージョン */
  schemaVersion,
  /** run 内の連番（0始まり） */
  seq: z.number().int().nonnegative(),
  /** 所属する run の ID */
  runId: z.string(),
  /** 発生日時（ISO 8601） */
  at: isoDateTime,
  /** イベントの種類 */
  type: RunEventType,
  /** イベント固有の内容（gate_decided なら gateId・決定内容・決定者） */
  payload: z.record(z.string(), z.unknown()).default({}),
  /** 関係したプロンプトのバージョン */
  promptVersion: z.string().optional(),
  /** 関係したモデル */
  modelId: z.string().optional(),
  /** 原文のハッシュ（原文そのものは保存しない） */
  inputHash: z.string().optional(),
})
export type RunEvent = z.infer<typeof RunEvent>

export const RunAttempts = z.object({
  /** Intake の試行回数 */
  intake: z.number().int().nonnegative(),
  /** PM の試行回数 */
  pm: z.number().int().nonnegative(),
  /** Critic の試行回数 */
  critic: z.number().int().nonnegative(),
})
export type RunAttempts = z.infer<typeof RunAttempts>

export const RunFailure = z.object({
  /** 失敗の理由コード */
  reason: RunFailureReason,
  /** 補足 */
  detail: z.string().optional(),
})
export type RunFailure = z.infer<typeof RunFailure>

export const RunSnapshotBase = z.object({
  /** 契約のバージョン */
  schemaVersion,
  /** run の ID */
  id: z.string(),
  /** 楽観的ロック用の版（1始まり、保存ごとに +1） */
  version: z.number().int().min(1),
  /** 現在の状態 */
  status: RunStatus,
  /** 保存用の入力。原文は既定で持たない */
  input: StoredFeedbackInput,
  /** 原文のハッシュ。算出はパイプラインが行う */
  inputHash: z.string(),
  /** Intake の結果 */
  triage: TriageResult.optional(),
  /** Spec の草案 */
  specDraft: SpecDraft.optional(),
  /** Critic の指摘 */
  critique: CritiqueReport.optional(),
  /** 未決のゲート */
  gate: HumanGate.optional(),
  /** 人間の決定履歴（追記のみ） */
  decisions: z.array(DecisionRecord),
  /** イベントログ */
  events: z.array(RunEvent),
  /** ステージごとの試行回数 */
  attempts: RunAttempts,
  /** 確定した Spec（completed のとき） */
  spec: Spec.optional(),
  /** 採点結果（completed のとき、任意） */
  score: EvalScore.optional(),
  /** 失敗の理由（failed のとき） */
  failure: RunFailure.optional(),
  /** 中止の理由（cancelled のとき、任意） */
  cancelReason: z.string().optional(),
  /** 作成日時（ISO 8601） */
  createdAt: isoDateTime,
  /** 更新日時（ISO 8601） */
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
    /** 契約のバージョン */
    schemaVersion,
    /** Spec が確定した */
    status: z.literal('completed'),
    /** run の ID */
    runId: z.string(),
    /** 確定した Spec */
    spec: Spec,
    /** 採点結果（ルーブリック指定時） */
    score: EvalScore.optional(),
  }),
  z.object({
    /** 契約のバージョン */
    schemaVersion,
    /** 人間の判断待ちで停止した */
    status: z.literal('awaiting_human'),
    /** run の ID */
    runId: z.string(),
    /** 未決のゲート */
    gate: HumanGate,
  }),
  z.object({
    /** 契約のバージョン */
    schemaVersion,
    /** 回復不能な失敗 */
    status: z.literal('failed'),
    /** run の ID */
    runId: z.string(),
    /** 失敗の理由コード */
    reason: RunFailureReason,
    /** 補足 */
    detail: z.string().optional(),
  }),
  z.object({
    /** 契約のバージョン */
    schemaVersion,
    /** cancel() または却下で中止した */
    status: z.literal('cancelled'),
    /** run の ID */
    runId: z.string(),
    /** 中止の理由 */
    reason: z.string().optional(),
  }),
])
export type RunResult = z.infer<typeof RunResult>
