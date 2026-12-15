import { mkdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CliError } from './io'

export const defaultStoreDir = (): string => {
  const uid = process.getuid?.()
  return join(tmpdir(), uid === undefined ? 'kuroko' : `kuroko-${uid}`, 'runs')
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const uid = process.getuid?.()
  if (uid === undefined) return
  const stat = statSync(dir)
  if (stat.uid !== uid || (stat.mode & 0o077) !== 0) {
    throw new CliError(
      `保存先 ${dir} が自分だけの読み書きになっていません（所有者が別のユーザー、または group / other に権限がある）。` +
        '--store に自分だけが読み書きできるディレクトリを指定してください',
    )
  }
}

export function prepareStoreDir(store: string | undefined): string {
  if (store !== undefined) {
    ensurePrivateDir(store)
    return store
  }
  const dir = defaultStoreDir()
  ensurePrivateDir(dirname(dir))
  ensurePrivateDir(dir)
  return dir
}
