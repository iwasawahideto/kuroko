import { approveNeedsHuman, isRequesterGate } from '../pipeline/gates'
import type {
  GenerateObjectArgs,
  GenerateObjectResult,
  HumanGateHandler,
  ModelPort,
} from '../ports'

export type FakeModelResponse =
  | {
      object: unknown
      modelId?: string
      usage?: { inputTokens: number; outputTokens: number }
    }
  | { error: unknown }

export type FakeModelCall = Omit<GenerateObjectArgs<unknown>, 'abortSignal'>

export interface FakeModel extends ModelPort {
  readonly calls: readonly FakeModelCall[]
  readonly remaining: number
}

const FAKE_MODEL_ID = 'fake-model'

/** 応答を先頭から1件ずつ返す（object は検証せずそのまま返す）。使い切った後の呼び出しは Error を投げる */
export function createFakeModel(
  responses: readonly FakeModelResponse[],
  options: { modelId?: string } = {},
): FakeModel {
  const queue = [...responses]
  const calls: FakeModelCall[] = []
  return {
    get calls() {
      return calls
    },
    get remaining() {
      return queue.length
    },
    async generateObject<T>(args: GenerateObjectArgs<T>): Promise<GenerateObjectResult<T>> {
      const { abortSignal: _abortSignal, ...call } = args
      calls.push(call as FakeModelCall)
      const response = queue.shift()
      if (!response) {
        throw new Error(`createFakeModel: no scripted response left for call #${calls.length}`)
      }
      if ('error' in response) throw response.error
      return {
        object: response.object as T,
        modelId: response.modelId ?? options.modelId ?? FAKE_MODEL_ID,
        ...(response.usage && { usage: response.usage }),
      }
    },
  }
}

/** 推奨の選択肢を選ぶテスト用のハンドラ。risk ゲート・起票者への確認のゲート・推奨のないゲート（missing_info・方針の分岐など）・推測の前提の確認が要る approve は選ばずに undefined を返し、run は awaiting_human で止まる */
export function autoApprove(options: { decidedBy?: string } = {}): HumanGateHandler {
  const decidedBy = options.decidedBy ?? 'autoApprove'
  return async (gate, ctx) => {
    if (gate.kind === 'risk' || isRequesterGate(gate)) return undefined
    const recommended = gate.options.find((option) => option.recommended)
    if (!recommended || approveNeedsHuman(recommended, ctx.draft)) return undefined
    return { type: 'choose', optionId: recommended.id, decidedBy }
  }
}

export {
  createRunSnapshot,
  describeRunStoreContract,
  type RunStoreContractOptions,
} from './run-store-contract'
