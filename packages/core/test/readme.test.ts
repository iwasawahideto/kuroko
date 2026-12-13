import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import packageJson from '../package.json' with { type: 'json' }

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')

const entryPoints = Object.keys(packageJson.exports)
  .filter((key) => key !== './package.json')
  .map((key) => key.replace(/^\.\/?/, ''))
  .map((subpath) => ({
    specifier: subpath ? `@kuroko/core/${subpath}` : '@kuroko/core',
    file: new URL(`../src/${subpath ? `${subpath}/` : ''}index.ts`, import.meta.url).pathname,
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

const sectionOf = (specifier: string): string => {
  if (specifier === '@kuroko/core') {
    return readme.slice(readme.indexOf('## 公開 API'), readme.indexOf('## サブパス'))
  }
  const start = readme.indexOf(`### \`${specifier}\``)
  if (start === -1) return ''
  const next = readme.indexOf('\n### ', start + 1)
  const end = readme.indexOf('\n## ', start + 1)
  return readme.slice(start, Math.min(...[next, end].filter((index) => index !== -1)))
}

describe('packages/core/README.md', () => {
  it.each(entryPoints)(
    'documents every export of $specifier in its section',
    ({ specifier, file }) => {
      const names = exportedNames(file)
      expect(names.length).toBeGreaterThan(0)
      const section = sectionOf(specifier)
      expect(section, `README has a section for ${specifier}`).not.toBe('')
      const missing = names.filter((name) => !new RegExp(`\`${name}[\`(<]`).test(section))
      expect(missing).toEqual([])
    },
  )

  it('reads on its own on the npm page (no relative links)', () => {
    const links = [...readme.matchAll(/\]\(([^)\s]+)/g)].map((match) => match[1] ?? '')
    const relative = links.filter((link) => !/^(https?:|#)/.test(link))
    expect(relative).toEqual([])
    expect(readme).not.toMatch(/(href|src)=["'](?!https?:)/)
  })
})
