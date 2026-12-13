import type { GenerateObjectArgs, GenerateObjectResult, ModelPort } from '../ports'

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

export const FAKE_MODEL_ID = 'fake-model'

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
