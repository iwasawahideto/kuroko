import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import packageJson from '../package.json' with { type: 'json' }

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')

const entryPoints = Object.keys(packageJson.exports)
  .filter((key) => key !== './package.json')
  .map((key) => key.replace(/^\.\/?/, ''))
  .map((subpath) => ({
    specifier: subpath ? `@wasao/kuroko/${subpath}` : '@wasao/kuroko',
    file: fileURLToPath(new URL(`../src/${subpath ? `${subpath}/` : ''}index.ts`, import.meta.url)),
  }))

const program = ts.createProgram(
  entryPoints.map((entry) => entry.file),
  { strict: true, noEmit: true, skipLibCheck: true },
)
const checker = program.getTypeChecker()

const exportedNames = (file: string): string[] => {
  const source = program.getSourceFile(file)
  const symbol = source && checker.getSymbolAtLocation(source)
  if (!symbol) throw new Error(`cannot read the exports of ${file}`)
  return checker
    .getExportsOfModule(symbol)
    .map((exported) => exported.getName())
    .sort()
}

const indexOfHeading = (heading: string, from = 0): number => {
  const index = readme.indexOf(heading, from)
  if (index === -1) throw new Error(`README has no heading "${heading.trim()}"`)
  return index
}

const sectionOf = (specifier: string): string => {
  if (specifier === '@wasao/kuroko') {
    return readme.slice(indexOfHeading('\n## 公開 API'), indexOfHeading('\n## サブパス'))
  }
  const start = indexOfHeading(`\n### \`${specifier}\``)
  const next = readme.indexOf('\n### ', start + 1)
  const end = readme.indexOf('\n## ', start + 1)
  return readme.slice(start, Math.min(...[next, end].filter((index) => index !== -1)))
}

const listedSymbols = (section: string): string[] => {
  const names: string[] = []
  let inSymbolTable = false
  for (const line of section.split('\n')) {
    const firstCell = line.startsWith('|') ? (line.split('|')[1] ?? '').trim() : undefined
    if (firstCell === undefined) {
      inSymbolTable = false
    } else if (firstCell === 'シンボル') {
      inSymbolTable = true
    } else if (inSymbolTable && !/^-+$/.test(firstCell)) {
      for (const match of firstCell.matchAll(/`([A-Za-z_$][\w$]*)/g)) names.push(match[1] ?? '')
    }
  }
  return names
}

describe('packages/core/README.md', () => {
  it.each(entryPoints)(
    'documents every export of $specifier in its section',
    ({ specifier, file }) => {
      const names = exportedNames(file)
      expect(names.length).toBeGreaterThan(0)
      const section = sectionOf(specifier)
      const missing = names.filter((name) => !new RegExp(`\`${name}[\`(<]`).test(section))
      expect(missing).toEqual([])
    },
  )

  it.each(entryPoints)(
    'lists only real exports of $specifier in its symbol tables',
    ({ specifier, file }) => {
      const names = new Set(exportedNames(file))
      const listed = listedSymbols(sectionOf(specifier))
      expect(listed.length).toBeGreaterThan(0)
      expect(listed.filter((name) => !names.has(name))).toEqual([])
    },
  )

  it('reads on its own on the npm page (no relative links)', () => {
    const links = [...readme.matchAll(/\]\(([^)\s]+)/g)].map((match) => match[1] ?? '')
    const relative = links.filter((link) => !/^(https?:|#)/.test(link))
    expect(relative).toEqual([])
    expect(readme).not.toMatch(/(href|src)=["'](?!https?:)/)
  })
})
