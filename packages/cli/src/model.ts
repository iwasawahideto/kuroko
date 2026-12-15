import type { ModelPort } from '@wasao/kuroko'
import { createFakeModel, type FakeModelResponse } from '@wasao/kuroko/testing'
import { readJson } from './input'
import { CliError, type Io } from './io'

export const MODEL_ENV = 'KUROKO_MODEL'

const MODEL_PATTERN = /^([a-z0-9][a-z0-9-]*):(.+)$/

const isModuleNotFound = (error: unknown, specifier: string): boolean => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  return (
    code === 'ERR_MODULE_NOT_FOUND' &&
    typeof message === 'string' &&
    message.includes(`'${specifier}'`)
  )
}

const camelCase = (name: string): string =>
  name.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())

async function importOptional(
  specifier: string,
  missing: () => CliError,
): Promise<Record<string, unknown>> {
  try {
    return (await import(specifier)) as Record<string, unknown>
  } catch (error) {
    if (isModuleNotFound(error, specifier)) throw missing()
    throw error
  }
}

async function fakeModel(path: string, io: Io): Promise<ModelPort> {
  const responses = await readJson(path, io, 'フェイクモデルの応答ファイル')
  if (!Array.isArray(responses)) {
    throw new CliError(`フェイクモデルの応答ファイルは配列の JSON にしてください: ${path}`)
  }
  return createFakeModel(responses as FakeModelResponse[])
}

async function aiSdkModel(provider: string, modelId: string): Promise<ModelPort> {
  let adapter: typeof import('@wasao/kuroko/adapters/ai-sdk')
  try {
    adapter = await import('@wasao/kuroko/adapters/ai-sdk')
  } catch (error) {
    if (isModuleNotFound(error, 'ai')) {
      throw new CliError(
        'モデルを使うには Vercel AI SDK（ai@7）が必要です。`npm install ai` してください（the "ai" package is not installed）',
      )
    }
    throw error
  }

  if (provider === 'gateway') {
    if (!/^[^/]+\/.+$/.test(modelId)) {
      throw new CliError(
        `AI Gateway のモデルは gateway:<provider>/<model> の形で指定してください（got "gateway:${modelId}"。例: gateway:anthropic/claude-haiku-5-5）`,
      )
    }
    return adapter.createAiSdkModel({ model: modelId })
  }

  const providerPackage = `@ai-sdk/${provider}`
  const module = await importOptional(
    providerPackage,
    () =>
      new CliError(
        `provider「${provider}」を使うには ${providerPackage} が必要です。\`npm install ${providerPackage}\` してください（AI Gateway を使うなら --model gateway:${provider}/${modelId}）`,
      ),
  )
  const factory = module[camelCase(provider)]
  if (typeof factory !== 'function') {
    throw new CliError(
      `${providerPackage} に ${camelCase(provider)}() が export されていません。--model の provider を確認してください`,
    )
  }
  return adapter.createAiSdkModel({ model: factory(modelId) })
}
export async function resolveModel(flag: string | undefined, io: Io): Promise<ModelPort> {
  const value = flag ?? io.env[MODEL_ENV]
  if (value === undefined || value === '') {
    throw new CliError(
      `モデルが指定されていません。--model <provider:model> か環境変数 ${MODEL_ENV} で指定してください（例: anthropic:claude-haiku-5-5）`,
    )
  }
  const match = MODEL_PATTERN.exec(value)
  if (!match) {
    throw new CliError(
      `--model は <provider>:<model> の形で指定してください（got "${value}"。例: anthropic:claude-haiku-5-5）`,
    )
  }
  const [, provider = '', modelId = ''] = match
  if (provider === 'fake') return fakeModel(modelId, io)
  return aiSdkModel(provider, modelId)
}
