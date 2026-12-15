import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const { values: options } = parseArgs({ options: { tarballs: { type: 'string' } } })

const coreExports = JSON.parse(
  readFileSync(join(repoRoot, 'packages/core/package.json'), 'utf8'),
).exports
const specifiers = Object.keys(coreExports)
  .filter((key) => key !== './package.json')
  .map((key) => key.replace(/^\.\/?/, ''))
  .map((subpath) => (subpath ? `@wasao/kuroko/${subpath}` : '@wasao/kuroko'))
const allowedInTarball = /^(dist\/.+|README\.md|LICENSE|CHANGELOG\.md|package\.json)$/
const forbiddenInTarball = /(^|\/)(src|test|tests|docs)(\/|$)|(^|\/)\.env/
const installScripts = [
  'preinstall',
  'install',
  'postinstall',
  'prepublish',
  'preprepare',
  'prepare',
  'postprepare',
]
const repositoryUrl = 'https://github.com/iwasawahideto/kuroko'

function step(message) {
  process.stdout.write(`\n▶ ${message}\n`)
}

function run(command, args, { cwd, env, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  if (result.error) throw result.error
  if (!allowFailure && result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited with ${result.status}\n${result.stdout}\n${result.stderr}`,
    )
  }
  return result
}

function packTarballs(destination) {
  for (const pkg of ['core', 'cli']) {
    if (!existsSync(join(repoRoot, 'packages', pkg, 'dist'))) {
      throw new Error(`packages/${pkg}/dist is missing. Run \`npm run build\` first.`)
    }
  }
  run(
    'npm',
    [
      'pack',
      '--workspace=packages/core',
      '--workspace=packages/cli',
      `--pack-destination=${destination}`,
    ],
    { cwd: repoRoot },
  )
}

function findTarball(dir, prefix) {
  const name = readdirSync(dir).find(
    (file) => file.startsWith(prefix) && /^\d+\.\d+\.\d+.*\.tgz$/.test(file.slice(prefix.length)),
  )
  if (!name) throw new Error(`no ${prefix}*.tgz in ${dir}`)
  return join(dir, name)
}

function checkTarballContents(tarball) {
  const files = run('tar', ['-tzf', tarball])
    .stdout.split('\n')
    .filter(Boolean)
    .map((entry) => entry.replace(/^package\//, ''))
  const unexpected = files.filter(
    (file) => !allowedInTarball.test(file) || forbiddenInTarball.test(file),
  )
  assert.deepEqual(unexpected, [], `unexpected files in ${tarball}`)
  for (const required of ['package.json', 'README.md', 'LICENSE', 'dist/index.js']) {
    assert.ok(files.includes(required), `${required} is missing from ${tarball}`)
  }
  process.stdout.write(`  ${files.length} files: ${files.join(', ')}\n`)
}

function checkTarballManifest(tarball) {
  const manifest = JSON.parse(run('tar', ['-xzOf', tarball, 'package/package.json']).stdout)
  const found = installScripts.filter((name) => manifest.scripts?.[name] !== undefined)
  assert.deepEqual(found, [], `${tarball} has install scripts`)
  assert.equal(manifest.license, 'MIT', `${tarball}: license`)
  assert.equal(manifest.repository?.url, `git+${repositoryUrl}.git`, `${tarball}: repository.url`)
  assert.ok(manifest.bugs?.url, `${tarball}: bugs.url is missing`)
  assert.ok(manifest.homepage, `${tarball}: homepage is missing`)
  const license = spawnSync('tar', ['-xzOf', tarball, 'package/LICENSE'])
  if (license.error) throw license.error
  assert.ok(
    license.status === 0 && license.stdout.equals(readFileSync(join(repoRoot, 'LICENSE'))),
    `${tarball}: package/LICENSE must be byte-identical to the root LICENSE`,
  )
  process.stdout.write(
    `  no install scripts; LICENSE matches the root; repository ${manifest.repository.url} (${manifest.repository.directory})\n`,
  )
}

function typescriptVersion() {
  const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8'))
  const version = lock.packages?.['node_modules/typescript']?.version
  if (!version) throw new Error('typescript is not in package-lock.json')
  return version
}

const agentConfig = (load) => `{
  model: { async generateObject() { return { object: {}, modelId: 'smoke' } } },
  store: (${load('@wasao/kuroko/adapters/memory')}).inMemoryStore(),
}`

const runtimeCheck = (load) => `
const isInvalidInput = (error) => error instanceof Error && error.code === 'invalid_input'
const core = ${load('@wasao/kuroko')}
assert.equal(typeof core.KurokoError, 'function')
const agent = core.createReqPmAgent(${agentConfig(load)})
const result = await agent.start({ feedback: { source: { kind: 'chat' }, text: 'smoke' } })
assert.equal(result.status, 'failed')
assert.equal(result.reason, 'invalid_model_output')
assert.equal((await agent.getRun(result.runId)).status, 'failed')
await assert.rejects(
  async () => agent.resume({ runId: result.runId, gateId: 'g', decision: { type: 'reject', reason: 'r' } }),
  isInvalidInput,
)
assert.equal(${load('@wasao/kuroko/package.json')}.name, '@wasao/kuroko')
const names = {}
for (const specifier of ${JSON.stringify(specifiers)}) {
  names[specifier] = Object.keys(${load('specifier')}).sort()
  assert.ok(names[specifier].length > 0, \`\${specifier} has no exports\`)
}
const evalNames = names['@wasao/kuroko/eval']
for (const name of ['scoreSpec', 'checkSpec', 'runDataset', 'parseGoldenDataset', 'defaultRubric']) {
  assert.ok(evalNames.includes(name), \`@wasao/kuroko/eval must export \${name}\`)
}
assert.ok(!evalNames.includes('defineRubric'), 'defineRubric must be exported only from @wasao/kuroko')
process.stdout.write(JSON.stringify(names))
`

const esmCheck = `
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
${runtimeCheck((specifier) => (specifier.endsWith('package.json') ? `require('${specifier}')` : `await import(${specifier === 'specifier' ? specifier : `'${specifier}'`})`))}
`

const cjsCheck = `
const assert = require('node:assert/strict')
;(async () => {
${runtimeCheck((specifier) => `require(${specifier === 'specifier' ? specifier : `'${specifier}'`})`)}
})().catch((error) => {
  process.stderr.write(String(error?.stack ?? error))
  process.exit(1)
})
`

const typeChecks = (bindings) => `
type IsAny<T> = 0 extends 1 & T ? true : false
type ExpectFalse<T extends false> = T
export type NoAny = [
${bindings.map((binding) => `  ExpectFalse<IsAny<typeof ${binding}>>,`).join('\n')}
]
`

const esmTypes = `
import { createReqPmAgent, type ReqPmAgent, type ReqPmConfig } from '@wasao/kuroko'
${specifiers.map((specifier, i) => `import * as entry${i} from '${specifier}'`).join('\n')}
// @ts-expect-error deep imports outside of exports must not resolve
import * as deepImport from '@wasao/kuroko/dist/index.js'

export { deepImport }
export const factory: (config: ReqPmConfig) => ReqPmAgent = createReqPmAgent
${typeChecks(['createReqPmAgent', ...specifiers.map((_, i) => `entry${i}`)])}
`

const cjsTypes = `
${specifiers.map((specifier, i) => `import entry${i} = require('${specifier}')`).join('\n')}

export const factory: (config: entry0.ReqPmConfig) => entry0.ReqPmAgent = entry0.createReqPmAgent
${typeChecks(['entry0.createReqPmAgent', ...specifiers.map((_, i) => `entry${i}`)])}
`

const tsconfig = (compilerOptions) =>
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        lib: ['ES2022', 'DOM'],
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: [],
        ...compilerOptions,
      },
      files: ['types-esm.ts', 'types-cjs.cts'],
    },
    null,
    2,
  )

const workDir = mkdtempSync(join(tmpdir(), 'kuroko-smoke-'))
try {
  const tarballDir = options.tarballs ? resolve(options.tarballs) : join(workDir, 'tarballs')
  if (!options.tarballs) {
    step('npm pack (core, cli)')
    mkdirSync(tarballDir)
    packTarballs(tarballDir)
  }
  const coreTarball = findTarball(tarballDir, 'wasao-kuroko-')
  const cliTarball = findTarball(tarballDir, 'wasao-kuroko-cli-')

  step(`tarball contents: ${coreTarball}`)
  checkTarballContents(coreTarball)
  checkTarballManifest(coreTarball)
  step(`tarball contents: ${cliTarball}`)
  checkTarballContents(cliTarball)
  checkTarballManifest(cliTarball)

  const project = join(workDir, 'project')
  mkdirSync(project)
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({ name: 'kuroko-smoke', private: true, type: 'module' }, null, 2),
  )

  step('install tarballs into a fresh project outside the repository')
  run(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--no-package-lock',
      coreTarball,
      cliTarball,
      'zod@^4',
      'ai@^7',
      `typescript@${typescriptVersion()}`,
    ],
    { cwd: project, env: { npm_config_allow_file: 'root' } },
  )
  process.stdout.write(
    run('npm', ['ls', '--all', '@wasao/kuroko', 'zod', 'ai'], { cwd: project }).stdout,
  )

  step('runtime: ESM import and CJS require')
  writeFileSync(join(project, 'esm.mjs'), esmCheck)
  writeFileSync(join(project, 'cjs.cjs'), cjsCheck)
  const esmNames = JSON.parse(run(process.execPath, ['esm.mjs'], { cwd: project }).stdout)
  const cjsNames = JSON.parse(run(process.execPath, ['cjs.cjs'], { cwd: project }).stdout)
  assert.deepEqual(cjsNames, esmNames, 'ESM and CJS entry points must export the same names')
  for (const specifier of specifiers) {
    process.stdout.write(`  ${specifier}: ${esmNames[specifier].join(', ')}\n`)
  }

  step('types: moduleResolution node16 and bundler')
  writeFileSync(join(project, 'types-esm.ts'), esmTypes)
  writeFileSync(join(project, 'types-cjs.cts'), cjsTypes)
  writeFileSync(
    join(project, 'tsconfig.node16.json'),
    tsconfig({ module: 'Node16', moduleResolution: 'Node16' }),
  )
  writeFileSync(
    join(project, 'tsconfig.bundler.json'),
    tsconfig({ module: 'Preserve', moduleResolution: 'Bundler' }),
  )
  const tsc = join(project, 'node_modules/typescript/bin/tsc')
  for (const config of ['tsconfig.node16.json', 'tsconfig.bundler.json']) {
    run(process.execPath, [tsc, '-p', config], { cwd: project })
    process.stdout.write(`  ${config}: ok\n`)
  }

  step('cli: node dist/index.js --help and bin "kuroko"')
  const cliDir = join(project, 'node_modules/@wasao/kuroko-cli')
  const cliPackage = JSON.parse(readFileSync(join(cliDir, 'package.json'), 'utf8'))
  assert.deepEqual(cliPackage.bin, { kuroko: './dist/index.js' })
  const help = run(process.execPath, ['dist/index.js', '--help'], { cwd: cliDir })
  assert.match(help.stdout, /kuroko <command> \[options\]/)
  const bin = join(project, 'node_modules/.bin/kuroko')
  assert.ok(existsSync(bin), 'node_modules/.bin/kuroko is missing')
  const version = run(bin, ['--version'], { cwd: project }).stdout.trim()
  assert.equal(version, cliPackage.version)
  const missingSpec = run(bin, ['validate', '--spec', 'spec.json'], {
    cwd: project,
    allowFailure: true,
  })
  assert.equal(missingSpec.status, 2)
  assert.match(missingSpec.stderr, /spec\.json/)
  writeFileSync(join(project, 'invalid-spec.json'), '{}')
  const invalidSpec = run(bin, ['validate', '--spec', 'invalid-spec.json'], {
    cwd: project,
    allowFailure: true,
  })
  assert.equal(invalidSpec.status, 4)
  assert.match(invalidSpec.stderr, /SCHEMA_INVALID/)
  process.stdout.write(`  kuroko --version: ${version}\n`)

  process.stdout.write('\n✔ package smoke test passed\n')
} finally {
  rmSync(workDir, { recursive: true, force: true })
}
