import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const examplesDir = join(repoRoot, 'examples')
const { values: options } = parseArgs({
  options: { tarballs: { type: 'string' }, only: { type: 'string', multiple: true } },
})

const localSpec = /^(file|link|workspace|git|git\+[a-z]+|github|portal):|^\.{0,2}\/|^[^@/]+\/[^/]+$/

function step(message) {
  process.stdout.write(`\n▶ ${message}\n`)
}

function run(command, args, { cwd, env, input, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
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

function findTarball(dir, prefix) {
  const name = readdirSync(dir).find(
    (file) => file.startsWith(prefix) && /^\d+\.\d+\.\d+.*\.tgz$/.test(file.slice(prefix.length)),
  )
  if (!name) throw new Error(`no ${prefix}*.tgz in ${dir}`)
  return join(dir, name)
}

function tarballVersion(path) {
  const match = /-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tgz$/.exec(path)
  if (!match) throw new Error(`cannot read the version from ${path}`)
  return match[1]
}

function checkKurokoRanges(name, pkg, versions) {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [dependency, spec] of Object.entries(pkg[field] ?? {})) {
      if (!dependency.startsWith('@wasao/kuroko')) continue
      assert.ok(versions[dependency], `examples/${name}: no tarball for ${dependency}`)
      assert.equal(
        spec,
        `^${versions[dependency]}`,
        `examples/${name}: ${field}.${dependency} must be ^${versions[dependency]} to match the tarball`,
      )
    }
  }
}

function checkNoLocalDependencies(name, pkg) {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [dependency, spec] of Object.entries(pkg[field] ?? {})) {
      assert.ok(
        !localSpec.test(spec),
        `examples/${name}: ${field}.${dependency} must be a registry range, got "${spec}"`,
      )
    }
  }
}

const exampleEnv = { ANTHROPIC_API_KEY: '', NO_COLOR: '1' }

const checks = {
  'ai-sdk-auto': (cwd) => {
    run('npm', ['run', 'typecheck'], { cwd })
    const result = run(process.execPath, ['index.ts', '--mock'], { cwd, env: exampleEnv })
    assert.match(result.stdout, /^# /, 'the Spec is printed as Markdown')
    assert.match(result.stdout, /AC-1/)
    assert.match(result.stderr, /completed/)
    process.stdout.write(`  ${result.stderr.trim().split('\n').join('\n  ')}\n`)
  },
  'ai-sdk-human': (cwd) => {
    run('npm', ['run', 'typecheck'], { cwd })
    const approved = run(process.execPath, ['index.ts', '--mock'], {
      cwd,
      env: exampleEnv,
      input: '1\n',
    })
    assert.match(approved.stderr, /\[risk\]/, 'the risk gate is shown to the person')
    assert.match(approved.stdout, /^# /)
    assert.match(approved.stderr, /completed/)
    const deferred = run(process.execPath, ['index.ts', '--mock'], {
      cwd,
      env: exampleEnv,
      input: 's\n',
      allowFailure: true,
    })
    assert.equal(deferred.status, 3, `deferring exits with 3\n${deferred.stderr}`)
    assert.equal(deferred.stdout, '')
    assert.match(deferred.stderr, /waiting for a decision/)
    const closed = run(process.execPath, ['index.ts', '--mock'], {
      cwd,
      env: exampleEnv,
      input: '',
      allowFailure: true,
    })
    assert.equal(closed.status, 3, 'the end of input never approves the risk gate')
    process.stdout.write('  approve → completed (exit 0), defer → exit 3, EOF → exit 3\n')
  },
  cli: (cwd) => {
    const version = run(join(cwd, 'node_modules/.bin/kuroko'), ['--version'], { cwd }).stdout.trim()
    const spec = run('npm', ['run', 'spec:mock'], { cwd, env: exampleEnv })
    assert.match(spec.stderr, /Spec を確定しました/)
    for (const file of ['out/spec.json', 'out/spec.md']) {
      assert.ok(existsSync(join(cwd, file)), `${file} is written`)
    }
    const json = JSON.parse(readFileSync(join(cwd, 'out/spec.json'), 'utf8'))
    assert.equal(json.provenance.modelId, 'fake-model')
    run('npm', ['run', 'validate'], { cwd })
    process.stdout.write(
      `  kuroko ${version}: spec:mock → out/spec.json, out/spec.md; validate ok\n`,
    )
  },
}

const workDir = mkdtempSync(join(tmpdir(), 'kuroko-examples-'))
try {
  const tarballDir = options.tarballs ? resolve(options.tarballs) : join(workDir, 'tarballs')
  if (!options.tarballs) {
    step('npm pack (core, cli)')
    mkdirSync(tarballDir)
    run(
      'npm',
      [
        'pack',
        '--workspace=packages/core',
        '--workspace=packages/cli',
        `--pack-destination=${tarballDir}`,
      ],
      { cwd: repoRoot },
    )
  }
  const tarballs = {
    '@wasao/kuroko': findTarball(tarballDir, 'wasao-kuroko-'),
    '@wasao/kuroko-cli': findTarball(tarballDir, 'wasao-kuroko-cli-'),
  }

  const versions = Object.fromEntries(
    Object.entries(tarballs).map(([dependency, path]) => [dependency, tarballVersion(path)]),
  )

  const names = readdirSync(examplesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  assert.deepEqual(names, Object.keys(checks).sort(), 'every example has a smoke check')

  for (const name of options.only ?? names) {
    const pkg = JSON.parse(readFileSync(join(examplesDir, name, 'package.json'), 'utf8'))
    step(`examples/${name}`)
    checkNoLocalDependencies(name, pkg)
    checkKurokoRanges(name, pkg, versions)

    const cwd = join(workDir, name)
    cpSync(join(examplesDir, name), cwd, {
      recursive: true,
      filter: (source) => !/[\\/](node_modules|out)$/.test(source),
    })
    const kuroko = Object.keys({ ...pkg.dependencies })
      .filter((dependency) => dependency.startsWith('@wasao/kuroko'))
      .map((dependency) => {
        assert.ok(tarballs[dependency], `no tarball for ${dependency}`)
        return dependency
      })
    const install = new Set(['@wasao/kuroko', ...kuroko].map((dependency) => tarballs[dependency]))
    run('npm', ['install', '--no-audit', '--no-fund', '--no-package-lock', ...install], {
      cwd,
      env: { npm_config_allow_file: 'root' },
    })
    process.stdout.write(
      run('npm', ['ls', '@wasao/kuroko', '@wasao/kuroko-cli', 'ai', 'zod'], {
        cwd,
        allowFailure: true,
      }).stdout,
    )
    checks[name](cwd)
  }

  process.stdout.write('\n✔ examples smoke test passed\n')
} finally {
  rmSync(workDir, { recursive: true, force: true })
}
