import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(process.argv[2] ?? '.')
const coreDir = join(root, 'packages/core')
const violations = []

const corePackage = JSON.parse(readFileSync(join(coreDir, 'package.json'), 'utf8'))
if (corePackage.bin !== undefined) {
  violations.push(
    'packages/core/package.json: "bin" is not allowed in core (ship CLIs from packages/cli)',
  )
}

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(c|m)?tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
}

function isProcess(node) {
  return ts.isIdentifier(node) && node.text === 'process'
}

function accessedName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return node.argumentExpression.text
  }
  return undefined
}

function check(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const report = (node, message) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source))
    violations.push(`${relative(root, file)}:${line + 1}:${character + 1}: ${message}`)
  }

  const visit = (node) => {
    if (ts.isIdentifier(node) && node.text === 'console') {
      const parent = node.parent
      const isMemberName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node)
      if (!isMemberName) report(node, '`console` is not allowed in core (inject a Logger)')
    }
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      accessedName(node) === 'console' &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'globalThis'
    ) {
      report(node, '`console` is not allowed in core (inject a Logger)')
    }
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      isProcess(node.expression) &&
      accessedName(node) === 'stdin'
    ) {
      report(node, '`process.stdin` is not allowed in core (read input in the caller)')
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      isProcess(node.initializer) &&
      ts.isObjectBindingPattern(node.name) &&
      node.name.elements.some(
        (element) => (element.propertyName ?? element.name).getText(source) === 'stdin',
      )
    ) {
      report(node, '`process.stdin` is not allowed in core (read input in the caller)')
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

for (const file of sourceFiles(join(coreDir, 'src'))) check(file)

if (violations.length > 0) {
  process.stderr.write(`core purity check failed:\n${violations.map((v) => `  ${v}`).join('\n')}\n`)
  process.exit(1)
}
process.stdout.write('core purity check passed\n')
