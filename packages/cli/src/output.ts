import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { formatSpecJson, formatSpecMarkdown, type Spec } from '@kuroko/core'
import type { OutputFormat } from './args'
import type { Io } from './io'

const ANSI = { bold: 1, red: 31, green: 32, yellow: 33, cyan: 36, dim: 2 } as const

export type Ui = {
  ok(message: string): void
  info(message: string): void
  warn(message: string): void
  error(message: string): void
  line(message?: string): void
  style(text: string, ...styles: (keyof typeof ANSI)[]): string
}

export function createUi(io: Io): Ui {
  const color = io.stderrIsTTY && !io.env.NO_COLOR
  const style = (text: string, ...styles: (keyof typeof ANSI)[]) =>
    color && styles.length > 0
      ? `\u001b[${styles.map((name) => ANSI[name]).join(';')}m${text}\u001b[0m`
      : text
  return {
    ok: (message) => io.stderr(`${style('✔', 'green')} ${message}\n`),
    info: (message) => io.stderr(`${style('→', 'cyan')} ${message}\n`),
    warn: (message) => io.stderr(`${style('!', 'yellow')} ${message}\n`),
    error: (message) => io.stderr(`${style('✖', 'red')} ${message}\n`),
    line: (message = '') => io.stderr(`${message}\n`),
    style,
  }
}

export type OutputTarget =
  | { kind: 'stdout'; format: 'json' | 'markdown' }
  | { kind: 'files'; files: { path: string; format: 'json' | 'markdown' }[] }

const isDirectoryLike = (path: string, absolute: string): boolean =>
  /[\\/]$/.test(path) || (existsSync(absolute) && statSync(absolute).isDirectory())

const withoutSpecExtension = (path: string): string =>
  ['.json', '.md'].includes(extname(path).toLowerCase())
    ? path.slice(0, -extname(path).length)
    : path

export function planSpecOutput(
  format: OutputFormat,
  out: string | undefined,
  cwd: string,
): OutputTarget {
  if (format !== 'both') {
    if (out === undefined) return { kind: 'stdout', format }
    const absolute = resolve(cwd, out)
    const path = isDirectoryLike(out, absolute)
      ? join(absolute, format === 'json' ? 'spec.json' : 'spec.md')
      : absolute
    return { kind: 'files', files: [{ path, format }] }
  }
  const absolute = resolve(cwd, out ?? '.')
  const prefix =
    out === undefined || isDirectoryLike(out, absolute)
      ? join(absolute, 'spec')
      : withoutSpecExtension(absolute)
  return {
    kind: 'files',
    files: [
      { path: `${prefix}.json`, format: 'json' },
      { path: `${prefix}.md`, format: 'markdown' },
    ],
  }
}

export function planFileOutput(out: string | undefined, cwd: string): string | undefined {
  return out === undefined ? undefined : resolve(cwd, out)
}

export const existingFiles = (target: OutputTarget): string[] =>
  target.kind === 'files' ? target.files.map((f) => f.path).filter((path) => existsSync(path)) : []

const withNewline = (text: string): string => (text.endsWith('\n') ? text : `${text}\n`)

export function renderSpec(spec: Spec, format: 'json' | 'markdown'): string {
  return withNewline(format === 'json' ? formatSpecJson(spec) : formatSpecMarkdown(spec))
}

export function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, withNewline(content))
}
export function writeSpec(spec: Spec, target: OutputTarget, io: Io): string[] {
  if (target.kind === 'stdout') {
    io.stdout(renderSpec(spec, target.format))
    return []
  }
  for (const file of target.files) writeFile(file.path, renderSpec(spec, file.format))
  return target.files.map((file) => relative(io.cwd, file.path) || file.path)
}
