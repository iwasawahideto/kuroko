import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { FeedbackInput, type FeedbackInputInit } from '@wasao/kuroko'
import { CliError, type Io } from './io'

const FEEDBACK_MAX_LENGTH = FeedbackInput.shape.text.maxLength ?? 20_000

async function readStdin(stdin: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks)
}

async function readBytes(source: string, io: Io): Promise<Buffer> {
  if (source === '-') return readStdin(io.stdin)
  try {
    return await readFile(resolve(io.cwd, source))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new CliError(`ファイルが見つかりません（not found）: ${source}`)
    if (code === 'EISDIR') throw new CliError(`ファイルではなくディレクトリです: ${source}`)
    throw new CliError(`ファイルを読めません: ${source}（${(error as Error).message}）`)
  }
}

export async function readText(source: string, io: Io): Promise<string> {
  const bytes = await readBytes(source, io)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new CliError(
      `UTF-8 として読めません（not valid UTF-8）: ${source === '-' ? '標準入力' : source}`,
    )
  }
}

export async function readFeedback(source: string, io: Io): Promise<FeedbackInputInit> {
  const text = await readText(source, io)
  if (text.trim() === '') {
    throw new CliError(`入力が空です（empty input）: ${source === '-' ? '標準入力' : source}`)
  }
  if (text.length > FEEDBACK_MAX_LENGTH) {
    throw new CliError(
      `入力が ${FEEDBACK_MAX_LENGTH.toLocaleString('en-US')} 文字を超えています（${text.length.toLocaleString('en-US')} 文字）。` +
        'フィードバックを分割して、1件ずつ実行してください（input too long; split it）',
    )
  }
  return { source: { kind: 'other' }, text }
}

export async function readJson(source: string, io: Io, what: string): Promise<unknown> {
  const text = await readText(source, io)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new CliError(
      `${what}を JSON として読めません（invalid JSON）: ${(error as Error).message}`,
    )
  }
}
