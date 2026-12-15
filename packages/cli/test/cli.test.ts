import { createHash } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
} from 'node:fs'
import { join } from 'node:path'
import { formatSpecMarkdown, validateSpec } from '@wasao/kuroko'
import { describe, expect, it } from 'vitest'
import {
  completes,
  completesWithDecisionTable,
  csvFeedback,
  csvIntake,
  judge,
  noFindings,
  opensDecisionGate,
  opensDefaultAssumptionGate,
  opensRequesterGate,
  pmResponse,
  type Response,
  revises,
  riskFeedback,
  riskIntake,
  vagueFeedback,
  vagueIntake,
} from './fixtures'
import { lastLine, resumeIds, workspace } from './helpers'

const ESC = '\u001b['

const hasTerminal = () => {
  try {
    closeSync(openSync('/dev/tty', 'r'))
    return true
  } catch {
    return false
  }
}

describe('kuroko --help / --version / argument errors', () => {
  const w = workspace()

  it('prints help with --help and the package version with --version', () => {
    const help = w.kuroko(['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('kuroko <command> [options]')
    for (const command of ['spec', 'score', 'validate', 'resume']) {
      expect(help.stdout).toContain(command)
    }
    const version = w.kuroko(['--version'])
    expect(version.status).toBe(0)
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(version.stdout).toBe(`${pkg.version}\n`)
  })

  it('prints command help with <command> --help', () => {
    const result = w.kuroko(['spec', '--help'])
    expect(result.status).toBe(0)
    for (const flag of [
      '--in <file|->',
      '--out',
      '--format',
      '--interactive',
      '--non-interactive',
      '--yes-recommended',
      '--rubric',
      '--store',
      '--max-gates',
      '--model',
      '--code-findings <file|->',
    ]) {
      expect(result.stdout).toContain(flag)
    }
  })

  it.each([
    [[], 'コマンドを指定してください'],
    [['unknown'], '不明なコマンドです'],
    [['spec'], '必須のオプションがありません（missing required option）: --in'],
    [
      ['spec', '--in', 'a.md', '--bogus'],
      "引数が不正です（invalid arguments）: Unknown option '--bogus'",
    ],
    [
      ['resume', '--run', 'r1'],
      '必須のオプションがありません（missing required option）: --gate, --decision',
    ],
    [
      ['spec', '--in', 'a.md', '--format', 'yaml'],
      '--format は json / markdown / both のいずれかです',
    ],
    [['spec', '--in', 'a.md', '--max-gates', '0'], '--max-gates は 1 以上の整数です'],
    [
      ['spec', '--in', 'a.md', '--interactive', '--non-interactive'],
      '--interactive と --non-interactive は同時に指定できません',
    ],
    [
      ['resume', '--run', 'r', '--gate', 'g', '--decision', '-', '--in', '-'],
      '--in と --decision の両方に標準入力（-）は使えません',
    ],
  ])('exits 2 with a Japanese message for %j', (argv, message) => {
    const result = w.kuroko(argv)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain(message)
    expect(result.stdout).toBe('')
  })
})

describe('kuroko spec: input', () => {
  const w = workspace()
  const model = () => w.model(completes())

  it('exits 2 when the input file does not exist', () => {
    const result = w.kuroko(['spec', '--in', 'missing.md', '--model', model()])
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('ファイルが見つかりません')
  })

  it('exits 2 on empty input (file and stdin)', () => {
    w.file('empty.md', ' \n\t\n')
    expect(w.kuroko(['spec', '--in', 'empty.md', '--model', model()])).toMatchObject({
      status: 2,
      stderr: expect.stringContaining('入力が空です'),
    })
    expect(w.kuroko(['spec', '--in', '-', '--model', model()], { input: '' })).toMatchObject({
      status: 2,
      stderr: expect.stringContaining('入力が空です'),
    })
  })

  it('exits 2 and asks to split the input when it is over 20,000 characters', () => {
    w.file('long.md', 'あ'.repeat(20_001))
    const result = w.kuroko(['spec', '--in', 'long.md', '--model', model()])
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('20,000 文字を超えています（20,001 文字）')
    expect(result.stderr).toContain('分割')
  })

  it('exits 2 when the input is not UTF-8', () => {
    w.file('latin1.md', Buffer.from([0x63, 0x61, 0x66, 0xe9]))
    const result = w.kuroko(['spec', '--in', 'latin1.md', '--model', model()])
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('UTF-8 として読めません')
  })

  it('exits 2 when no model is given, and accepts KUROKO_MODEL instead of --model', () => {
    w.file('feedback.md', csvFeedback)
    const missing = w.kuroko(['spec', '--in', 'feedback.md'])
    expect(missing.status).toBe(2)
    expect(missing.stderr).toContain('モデルが指定されていません')

    const malformed = w.kuroko(['spec', '--in', 'feedback.md', '--model', 'claude'])
    expect(malformed.status).toBe(2)
    expect(malformed.stderr).toContain('<provider>:<model>')

    const fromEnv = w.kuroko(['spec', '--in', 'feedback.md', '--format', 'json'], {
      env: { KUROKO_MODEL: model() },
    })
    expect(fromEnv.status).toBe(0)
  })

  it.each([
    ['nosuch:model-1', 'npm install @ai-sdk/nosuch'],
    [
      'provider-utils:model-1',
      '@ai-sdk/provider-utils に providerUtils() が export されていません',
    ],
    ['gateway:model-1', 'gateway:<provider>/<model>'],
  ])('exits 2 for the model %s without falling back to AI Gateway', (flag, message) => {
    w.file('feedback.md', csvFeedback)
    const result = w.kuroko(['spec', '--in', 'feedback.md', '--model', flag])
    expect(result.status).toBe(2)
    expect(result.stderr).toContain(message)
  })

  it.skipIf(hasTerminal())(
    'exits 2 before resolving the model when --interactive has no terminal besides stdin',
    () => {
      const result = w.kuroko(['spec', '--in', '-', '--interactive', '--model', 'nosuch:model-1'], {
        input: csvFeedback,
      })
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('対話できる端末がありません')
      expect(result.stderr).not.toContain('npm install')
    },
  )

  it('reads stdin with --in - and strips the UTF-8 BOM before hashing', () => {
    const hash = `sha256:${createHash('sha256').update(csvFeedback, 'utf8').digest('hex')}`
    const fromStdin = w.kuroko(
      ['spec', '--in', '-', '--format', 'json', '--store', 'store-stdin', '--model', model()],
      { input: csvFeedback },
    )
    expect(fromStdin.status).toBe(0)
    expect(validateSpec(JSON.parse(fromStdin.stdout)).ok).toBe(true)
    expect(w.runs('store-stdin')[0]?.inputHash).toBe(hash)

    w.file('bom.md', `﻿${csvFeedback}`)
    const fromBom = w.kuroko([
      'spec',
      '--in',
      'bom.md',
      '--format',
      'json',
      '--store',
      'store-bom',
      '--model',
      model(),
    ])
    expect(fromBom.status).toBe(0)
    expect(w.runs('store-bom')[0]?.inputHash).toBe(hash)
  })

  const finding = {
    id: 'K1',
    condition: "encoding === 'shift_jis'",
    values: [{ value: 'shift_jis', result: 'Shift_JIS で書き出す' }],
    location: 'src/export/csv.ts:42',
    history: { intent: null },
  }

  it('stores --code-findings (file or stdin) in the run, redacted', () => {
    const email = 'taro.yamada@example.com'
    w.file('feedback.md', csvFeedback)
    w.file('findings.json', JSON.stringify([{ ...finding, valueSource: `${email} が決めた設定` }]))
    const fromFile = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--code-findings',
      'findings.json',
      '--format',
      'json',
      '--store',
      'store-findings',
      '--model',
      w.model(completesWithDecisionTable()),
    ])
    expect(fromFile.status).toBe(0)
    expect(w.runs('store-findings')[0]?.codeFindings).toEqual([
      expect.objectContaining({ id: 'K1', location: 'src/export/csv.ts:42', alsoUsedAt: [] }),
    ])
    expect(w.storeText('store-findings')).not.toContain(email)

    const fromStdin = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--code-findings',
        '-',
        '--format',
        'json',
        '--store',
        'store-findings-stdin',
        '--model',
        w.model(completesWithDecisionTable()),
      ],
      { input: JSON.stringify([finding]) },
    )
    expect(fromStdin.status).toBe(0)
    expect(w.runs('store-findings-stdin')[0]?.codeFindings?.[0]?.id).toBe('K1')
    expect(w.runs('store-findings-stdin')[0]?.codeFindings?.[0]?.relevance).toBe('relevant')
  })

  it('exits 2 without calling the model when the code findings are invalid or both inputs are stdin', () => {
    w.file('feedback.md', csvFeedback)
    w.file('not-json.json', '{')
    w.file('bad-id.json', JSON.stringify([{ ...finding, id: 'F1' }]))
    const run = (file: string) =>
      w.kuroko([
        'spec',
        '--in',
        'feedback.md',
        '--code-findings',
        file,
        '--store',
        'store-bad-findings',
        '--model',
        w.model([]),
      ])
    expect(run('missing.json')).toMatchObject({
      status: 2,
      stderr: expect.stringContaining('ファイルが見つかりません'),
    })
    expect(run('not-json.json')).toMatchObject({
      status: 2,
      stderr: expect.stringContaining('コードの事実'),
    })
    const badId = run('bad-id.json')
    expect(badId.status).toBe(2)
    expect(badId.stderr).toContain('codeFindings are invalid')
    for (const value of ['null', 'false', '0']) {
      w.file(`${value}.json`, value)
      expect(run(`${value}.json`)).toMatchObject({
        status: 2,
        stderr: expect.stringContaining('codeFindings are invalid'),
      })
    }
    expect(w.runs('store-bad-findings')).toEqual([])

    const bothStdin = w.kuroko(['spec', '--in', '-', '--code-findings', '-', '--model', model()], {
      input: csvFeedback,
    })
    expect(bothStdin.status).toBe(2)
    expect(bothStdin.stderr).toContain('--in と --code-findings の両方に標準入力（-）は使えません')
  })
})

describe('kuroko spec: output', () => {
  const w = workspace()
  w.file('feedback.md', csvFeedback)

  it('--format json writes only the Spec JSON (with provenance) to stdout and passes validate', () => {
    const result = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--format',
      'json',
      '--model',
      w.model(completes()),
    ])
    expect(result.status).toBe(0)
    const spec = JSON.parse(result.stdout)
    expect(spec.provenance).toMatchObject({
      runId: expect.any(String),
      modelId: 'fake-model',
      promptVersion: expect.any(String),
      intakeVersion: 1,
    })
    expect(validateSpec(spec).ok).toBe(true)
    expect(lastLine(result.stderr)).toBe(
      '✔ Spec を確定しました: AC 1件 / 非対象 1件 / 優先ルール 3件 / スコア 0.75（不合格, default-v1）',
    )
    expect(result.stderr).toContain('✔ Intake 完了: 事実 3 / 課題 1 / 不明点 0')
    expect(result.stderr).not.toContain(ESC)

    w.file('spec.json', result.stdout)
    const validated = w.kuroko(['validate', '--spec', 'spec.json'])
    expect(validated.status).toBe(0)
    expect(validated.stderr).toContain('Spec は有効です')
  })

  it('--format markdown writes the core formatSpecMarkdown output to stdout', () => {
    const result = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--format',
      'markdown',
      '--model',
      w.model(completes()),
    ])
    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/^# CSV を Excel で開いても日本語が正しく表示される/)
    expect(result.stdout).toContain('生成: run `')
    expect(lastLine(result.stderr)).toMatch(/^✔ Spec を確定しました: AC 1件 \/ 非対象 1件/)
  })

  it('--format both writes spec.json and spec.md into the current directory by default', () => {
    const cwd = workspace()
    cwd.file('feedback.md', csvFeedback)
    const result = cwd.kuroko(['spec', '--in', 'feedback.md', '--model', cwd.model(completes())])
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('→ spec.json, spec.md を書き出しました')
    const json = readFileSync(join(cwd.dir, 'spec.json'), 'utf8')
    const markdown = readFileSync(join(cwd.dir, 'spec.md'), 'utf8')
    expect(json).toBe(`${JSON.stringify(JSON.parse(json), null, 2)}\n`)
    expect(markdown).toBe(formatSpecMarkdown(JSON.parse(json)))
  })

  it('--format both treats --out as a directory (trailing slash) or a file prefix', () => {
    const toDir = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--out',
      'out/',
      '--model',
      w.model(completes()),
    ])
    expect(toDir.status).toBe(0)
    expect(existsSync(join(w.dir, 'out/spec.json'))).toBe(true)
    expect(existsSync(join(w.dir, 'out/spec.md'))).toBe(true)

    const toPrefix = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--out',
      'prefixed/result.json',
      '--model',
      w.model(completes()),
    ])
    expect(toPrefix.status).toBe(0)
    expect(toPrefix.stderr).toContain('prefixed/result.json, prefixed/result.md を書き出しました')
  })

  it('asks before overwriting --out in interactive mode and stops (exit 2) without calling the model', () => {
    w.file('existing.json', 'keep me')
    const model = w.model([])
    const result = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--format',
        'json',
        '--out',
        'existing.json',
        '--model',
        model,
        '--interactive',
      ],
      { input: 'n\n' },
    )
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('は既にあります。上書きしますか？ [y/N]')
    expect(readFileSync(join(w.dir, 'existing.json'), 'utf8')).toBe('keep me')

    const yes = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--format',
        'json',
        '--out',
        'existing.json',
        '--model',
        w.model(completes()),
        '--interactive',
      ],
      { input: 'y\n' },
    )
    expect(yes.status).toBe(0)
    expect(validateSpec(JSON.parse(readFileSync(join(w.dir, 'existing.json'), 'utf8'))).ok).toBe(
      true,
    )
  })

  it('exits 5 when the model keeps returning invalid output', () => {
    const result = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--format',
      'json',
      '--model',
      w.model([{ object: {} }, { object: {} }]),
    ])
    expect(result.status).toBe(5)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('invalid_model_output')
  })

  it('exits 5 when --max-gates is exhausted', () => {
    const result = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--format',
        'json',
        '--max-gates',
        '1',
        '--interactive',
        '--model',
        w.model([
          ...opensDecisionGate(),
          { object: pmResponse(csvIntake(), { inferredAssumption: true }) },
          noFindings(),
        ]),
      ],
      { input: '2\n' },
    )
    expect(result.status).toBe(5)
    expect(result.stderr).toContain('「差し戻して作り直す」の内容（なければ空のまま Enter）: ')
    expect(result.stderr).toContain('gate_budget_exceeded')
  })

  it('does not store the original text (only the hash and redacted quotes)', () => {
    const email = 'taro.yamada@example.com'
    const text = `${csvFeedback}\n連絡先は ${email} です。`
    const s = workspace()
    s.file('pii.md', text)
    const result = s.kuroko([
      'spec',
      '--in',
      'pii.md',
      '--format',
      'json',
      '--store',
      'store',
      '--model',
      s.model(completes()),
    ])
    expect(result.status).toBe(0)
    const stored = s.storeText()
    expect(stored).toContain('"inputHash": "sha256:')
    expect(stored).not.toContain(email)
    expect(stored).not.toContain(text)
    expect(stored).not.toContain(csvFeedback)
    expect(s.runs('store')[0]?.input).not.toHaveProperty('text')
  })
})

describe('kuroko spec: human gates', () => {
  const w = workspace()
  w.file('feedback.md', csvFeedback)
  w.file('risk.md', riskFeedback)
  w.file('vague.md', vagueFeedback)

  it('presents the gate interactively and continues to the Spec (Intake → gate → Spec)', () => {
    const result = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--interactive',
        '--format',
        'json',
        '--store',
        'store-interactive',
        '--model',
        w.model([...opensDecisionGate(), judge()]),
      ],
      { input: '1\n' },
    )
    expect(result.status).toBe(0)
    expect(validateSpec(JSON.parse(result.stdout)).ok).toBe(true)
    const stderr = result.stderr
    for (const part of [
      '✔ Intake 完了',
      '? Spec 草案の確認 [decision]',
      '質問: この草案で Spec を確定しますか？',
      '根拠:',
      '- F1: 「CSVをダウンロードしてExcelで開くと、日本語の列がすべて文字化けします。」',
      '1) この草案で確定する — ',
      '（推奨）',
      '2) 差し戻して作り直す — ',
      'o) その他（自由記述）',
      's) 保留',
      '✔ 決定: 1) この草案で確定する',
    ]) {
      expect(stderr).toContain(part)
    }
    expect(stderr).not.toContain(ESC)
    expect(stderr.indexOf('Intake 完了')).toBeLessThan(stderr.indexOf('? Spec 草案の確認'))
    const [run] = w.runs('store-interactive')
    expect(run?.decisions).toEqual([
      expect.objectContaining({
        decision: expect.objectContaining({
          type: 'choose',
          optionId: 'approve',
          decidedBy: 'kuroko-cli',
        }),
      }),
    ])
  })

  it('sends "その他（自由記述）" as an answer and re-asks on invalid input', () => {
    const result = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--interactive',
        '--format',
        'json',
        '--store',
        'store-answer',
        '--model',
        w.model([...opensDecisionGate(), ...revises()]),
      ],
      { input: '9\no\n対象は CSV の画面だけで良い\n' },
    )
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('1-2, o, s のいずれかを入力してください')
    expect(w.runs('store-answer')[0]?.decisions[0]?.decision).toMatchObject({
      type: 'answer',
      text: '対象は CSV の画面だけで良い',
    })
  })

  it('without a TTY it defaults to non-interactive: exit 3, no Spec written, resume guidance on stderr', () => {
    const cwd = workspace()
    cwd.file('feedback.md', csvFeedback)
    const model = cwd.model(opensDecisionGate())
    const result = cwd.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--store',
      'store',
      '--format',
      'markdown',
      '--out',
      'out/spec',
      '--max-gates',
      '3',
      '--model',
      model,
    ])
    expect(result.status).toBe(3)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(
      `--format markdown --out out/spec --max-gates 3 --model ${model}`,
    )
    expect(existsSync(join(cwd.dir, 'out'))).toBe(false)
    expect(existsSync(join(cwd.dir, 'spec.json'))).toBe(false)
    expect(existsSync(join(cwd.dir, 'spec.md'))).toBe(false)
    expect(result.stderr).not.toContain('選んでください')
    expect(result.stderr).toContain('kuroko resume --run ')
    expect(lastLine(result.stderr)).toMatch(/^人間の判断待ち（run \S+ \/ gate \S+）$/)
    expect(cwd.runs('store')[0]?.status).toBe('awaiting_human')
  })

  it('--non-interactive exits 3 at a blocking gate without reading stdin', () => {
    const result = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--non-interactive',
        '--format',
        'json',
        '--store',
        'store-non-interactive',
        '--model',
        w.model(opensDecisionGate()),
      ],
      { input: '1\n' },
    )
    expect(result.status).toBe(3)
    expect(result.stdout).toBe('')
    expect(w.runs('store-non-interactive')[0]?.decisions).toEqual([])
  })

  it('--yes-recommended picks the recommended option when approving confirms no inferred assumption', () => {
    const result = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--non-interactive',
      '--yes-recommended',
      '--format',
      'json',
      '--store',
      'store-yes',
      '--model',
      w.model([...opensDefaultAssumptionGate(), judge()]),
    ])
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('✔ 推奨を自動で選びました: この草案で確定する')
    expect(w.runs('store-yes')[0]?.decisions[0]?.decision).toMatchObject({
      type: 'choose',
      optionId: 'approve',
      decidedBy: 'kuroko-cli (recommended)',
    })
  })

  it('--yes-recommended does not approve an unconfirmed inferred assumption: exit 3 when non-interactive', () => {
    const result = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--non-interactive',
      '--yes-recommended',
      '--format',
      'json',
      '--store',
      'store-yes-inferred',
      '--model',
      w.model(opensDecisionGate()),
    ])
    expect(result.status).toBe(3)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('このゲートは --yes-recommended の対象外です')
    expect(result.stderr).not.toContain('推奨を自動で選びました')
    expect(w.runs('store-yes-inferred')[0]).toMatchObject({
      status: 'awaiting_human',
      decisions: [],
    })
  })

  it('--yes-recommended asks a human to approve an unconfirmed inferred assumption when interactive', () => {
    const result = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--interactive',
        '--yes-recommended',
        '--format',
        'json',
        '--store',
        'store-yes-inferred-interactive',
        '--model',
        w.model([...opensDecisionGate(), judge()]),
      ],
      { input: '1\n' },
    )
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('選んでください')
    expect(w.runs('store-yes-inferred-interactive')[0]?.decisions[0]?.decision).toMatchObject({
      type: 'choose',
      optionId: 'approve',
      decidedBy: 'kuroko-cli',
    })
  })

  it('--yes-recommended never picks for a risk gate: exit 3 when non-interactive', () => {
    const result = w.kuroko([
      'spec',
      '--in',
      'risk.md',
      '--non-interactive',
      '--yes-recommended',
      '--format',
      'json',
      '--store',
      'store-risk',
      '--model',
      w.model([{ object: riskIntake() }, { object: pmResponse(riskIntake()) }, noFindings()]),
    ])
    expect(result.status).toBe(3)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('このゲートは --yes-recommended の対象外です')
    expect(result.stderr).not.toContain('推奨を自動で選びました')
    const [run] = w.runs('store-risk')
    expect(run).toMatchObject({ status: 'awaiting_human', gate: { kind: 'risk' }, decisions: [] })
    expect(result.stderr).toContain(run?.gate?.contextSummary.split('\n')[0])
    expect(result.stderr).toContain(`--decision '{"type":"choose","optionId":"<選択肢の ID>"}'`)
    expect(result.stderr).not.toContain('"optionId":"approve"')
  })

  it('--yes-recommended asks a human for a risk gate when interactive', () => {
    const result = w.kuroko(
      [
        'spec',
        '--in',
        'risk.md',
        '--interactive',
        '--yes-recommended',
        '--format',
        'json',
        '--store',
        'store-risk-interactive',
        '--model',
        w.model([
          { object: riskIntake() },
          { object: pmResponse(riskIntake()) },
          noFindings(),
          judge(),
        ]),
      ],
      { input: '1\n' },
    )
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('[risk]')
    expect(result.stderr).toContain('選んでください')
    expect(w.runs('store-risk-interactive')[0]?.decisions[0]?.decision).toMatchObject({
      type: 'choose',
      optionId: 'approve',
      decidedBy: 'kuroko-cli',
    })
  })
})

describe('kuroko spec: the requester gate', () => {
  const w = workspace()
  w.file('feedback.md', csvFeedback)
  w.file(
    'findings.json',
    JSON.stringify([
      {
        id: 'K1',
        condition: "encoding === 'shift_jis' なら Shift_JIS で書き出す",
        values: [{ value: 'shift_jis', result: 'Shift_JIS で書き出す' }],
        location: 'src/export/csv.ts:42',
        history: { intent: null },
      },
    ]),
  )
  const spec = (store: string, model: string) => [
    'spec',
    '--in',
    'feedback.md',
    '--code-findings',
    'findings.json',
    '--format',
    'json',
    '--store',
    store,
    '--model',
    model,
  ]

  it('shows the text to send to the requester and finalizes on OK', () => {
    const result = w.kuroko(
      [...spec('store-requester', w.model([...opensRequesterGate(), judge()])), '--interactive'],
      { input: '1\n' },
    )
    expect(result.status).toBe(0)
    for (const part of [
      '? 起票者への確認（場面ごとの見え方と決めてほしいこと） [decision]',
      `起票者に送る文面（区切り線の間をそのまま貼ってください）:\n${'-'.repeat(40)}\n## 場面ごとの見え方\n`,
      '\n| 1 | 経理担当 | CSV を書き出す | 今と同じ | 変えない |\n',
      '\n1. 文字コードを指定済みの組織の書き出しも変えますか？\n',
      `\n推す案でよければ OK とだけ返してください。違う場面があれば行の番号で教えてください。\n${'-'.repeat(40)}\n行の番号と見え方の ID（操作者向け）: 1 = SC-1\n`,
      '質問: 起票者の返事はどちらですか？（行の番号は場面ごとの見え方の並び順で、1 は最初の見え方）',
      '1) 推す案のまま OK — ',
      '2) 行の番号で直す — ',
      '✔ 決定: 1) 推す案のまま OK',
    ]) {
      expect(result.stderr).toContain(part)
    }
    expect(JSON.parse(result.stdout).assumptions[0]).toMatchObject({
      source: 'stated_by_stakeholder',
      needsConfirmation: false,
    })
  })

  it('asks for the corrected rows when "行の番号で直す" is chosen and sends them as the comment', () => {
    const result = w.kuroko(
      [
        ...spec(
          'store-requester-rows',
          w.model([...opensRequesterGate(), ...completesWithDecisionTable().slice(1)]),
        ),
        '--interactive',
      ],
      { input: '2\n\n2\n1 行目も UTF-8 にしてほしい\n' },
    )
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('「行の番号で直す」の内容が空です。もう一度選んでください')
    expect(w.runs('store-requester-rows')[0]?.decisions[0]?.decision).toMatchObject({
      type: 'choose',
      optionId: 'revise_rows',
      comment: '1 行目も UTF-8 にしてほしい',
    })
  })

  it('never picks the reply for the requester with --yes-recommended', () => {
    const result = w.kuroko([
      ...spec('store-requester-yes', w.model(opensRequesterGate())),
      '--yes-recommended',
      '--non-interactive',
    ])
    expect(result.status).toBe(3)
    expect(result.stderr).toContain('起票者への確認のゲート、推奨のないゲート')
    expect(result.stderr).toMatch(
      / {2}- revise_rows: 行の番号で直す — .{1,200}（comment が必要）\n/,
    )
    expect(result.stderr).toContain(
      `--decision '{"type":"choose","optionId":"<選択肢の ID>","comment":"<内容>"}'`,
    )
    expect(result.stderr).toContain('{"type":"choose","optionId":"...","comment":"..."} / ')
    expect(w.runs('store-requester-yes')[0]?.decisions).toEqual([])
  })

  it('stops at a gate when the PM finds that no spec is needed, and closes on resolve', () => {
    const [intake, pm] = completesWithDecisionTable() as [Response, { object: object }]
    const resolution = {
      kind: 'no_change_needed',
      statement: '文字コードは組織の設定で選べる',
      codeFindingIds: ['K1'],
    }
    const started = w.kuroko([
      ...spec('store-resolution', w.model([intake, { object: { ...pm.object, resolution } }])),
      '--non-interactive',
    ])
    expect(started.status).toBe(3)
    expect(started.stderr).toContain('仕様を作らずに片付くかの確認 [decision]')
    expect(started.stderr).toContain('  - resolve: 仕様を作らずに片付ける — ')
    expect(started.stderr).not.toContain('（推奨）')
    const { runId, gateId } = resumeIds(started.stderr)
    const closed = w.kuroko([
      'resume',
      '--run',
      runId,
      '--gate',
      gateId,
      '--decision',
      '{"type":"choose","optionId":"resolve"}',
      '--store',
      'store-resolution',
      '--model',
      w.model([]),
    ])
    expect(closed.status).toBe(5)
    expect(closed.stderr).toContain(
      `仕様を作らずに片付けました（run ${runId}）: [no_change_needed] 文字コードは組織の設定で選べる（K1）`,
    )
    expect(w.runs('store-resolution')[0]).toMatchObject({ status: 'cancelled', resolution })
  })

  it('prints the text and how to send corrected rows when it stops at the gate', () => {
    const result = w.kuroko([
      ...spec('store-requester-stop', w.model(opensRequesterGate())),
      '--non-interactive',
    ])
    expect(result.status).toBe(3)
    expect(result.stderr).toContain(
      `起票者に送る文面（区切り線の間をそのまま貼ってください）:\n${'-'.repeat(40)}\n## 場面ごとの見え方\n`,
    )
    expect(result.stderr).toContain('行の番号と見え方の ID（操作者向け）: 1 = SC-1')
    expect(result.stderr).toContain('{"type":"edit","patch":"<草案の JSON>"}')
  })
})

describe('kuroko resume: suspend and resume across processes', () => {
  it('suspends with "保留" and resumes in another process with --decision -', () => {
    const w = workspace()
    w.file('feedback.md', csvFeedback)
    const suspended = w.kuroko(
      [
        'spec',
        '--in',
        'feedback.md',
        '--interactive',
        '--store',
        'store',
        '--model',
        w.model(opensDecisionGate()),
      ],
      { input: 's\n' },
    )
    expect(suspended.status).toBe(3)
    expect(suspended.stderr).toContain('kuroko resume --run ')
    const { runId, gateId } = resumeIds(suspended.stderr)

    const resumed = w.kuroko(
      [
        'resume',
        '--run',
        runId,
        '--gate',
        gateId,
        '--decision',
        '-',
        '--store',
        'store',
        '--format',
        'json',
        '--model',
        w.model(revises()),
      ],
      { input: JSON.stringify({ type: 'choose', optionId: 'revise', comment: 'A1 は不要' }) },
    )
    expect(resumed.status).toBe(0)
    const spec = JSON.parse(resumed.stdout)
    expect(spec).toMatchObject({ version: 2, provenance: { runId } })
    expect(validateSpec(spec).ok).toBe(true)
    expect(lastLine(resumed.stderr)).toMatch(/^✔ Spec を確定しました: AC 1件 \/ 非対象 1件/)
  })

  it('resumes a non-interactive run from the printed command and is idempotent', () => {
    const w = workspace()
    w.file('feedback.md', csvFeedback)
    const started = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--non-interactive',
      '--store',
      'store',
      '--model',
      w.model(opensDecisionGate()),
    ])
    expect(started.status).toBe(3)
    const { runId, gateId } = resumeIds(started.stderr)
    const decision = JSON.stringify({ type: 'choose', optionId: 'revise', comment: 'A1 は不要' })
    const resume = (model: string) =>
      w.kuroko([
        'resume',
        '--run',
        runId,
        '--gate',
        gateId,
        '--decision',
        decision,
        '--store',
        'store',
        '--format',
        'json',
        '--model',
        model,
      ])

    const first = resume(w.model(revises()))
    expect(first.status).toBe(0)
    const again = resume(w.model([judge()]))
    expect(again.status).toBe(0)
    expect(JSON.parse(again.stdout)).toEqual(JSON.parse(first.stdout))
    expect(w.runs('store')[0]?.decisions).toHaveLength(1)

    const conflicting = w.kuroko([
      'resume',
      '--run',
      runId,
      '--gate',
      gateId,
      '--decision',
      '{"type":"reject","reason":"やめる"}',
      '--store',
      'store',
      '--model',
      w.model([]),
    ])
    expect(conflicting.status).toBe(5)
    expect(conflicting.stderr).toContain('version_conflict')
  })

  it('needs --in to answer a needs_input gate and re-runs Intake with it', () => {
    const w = workspace()
    w.file('vague.md', vagueFeedback)
    const started = w.kuroko([
      'spec',
      '--in',
      'vague.md',
      '--store',
      'store',
      '--model',
      w.model([{ object: vagueIntake() }]),
    ])
    expect(started.status).toBe(3)
    expect(started.stderr).toContain('--in vague.md')
    const { runId, gateId } = resumeIds(started.stderr)
    const args = (...extra: string[]) => [
      'resume',
      '--run',
      runId,
      '--gate',
      gateId,
      '--decision',
      JSON.stringify({ type: 'answer', text: 'CSV が文字化けする' }),
      '--store',
      'store',
      '--format',
      'json',
      ...extra,
    ]

    const withoutInput = w.kuroko(args('--model', w.model([])))
    expect(withoutInput.status).toBe(2)
    expect(withoutInput.stderr).toContain('invalid_input: ')
    expect(withoutInput.stderr).toContain('--in で元のフィードバックを渡してください')

    w.file('other.md', 'ちがう文章')
    const wrongInput = w.kuroko(args('--in', 'other.md', '--model', w.model([])))
    expect(wrongInput.status).toBe(2)

    const intake = {
      ...csvIntake(),
      facts: [
        {
          id: 'F1',
          statement: '使いにくいと感じている',
          evidence: [{ quote: 'なんか使いにくい' }],
        },
        {
          id: 'F2',
          statement: 'CSV が文字化けする',
          evidence: [{ quote: 'CSV が文字化けする' }],
        },
      ],
      problems: [{ id: 'P1', what: 'CSV が文字化けする', factIds: ['F2'] }],
      expectedOutcomes: [{ id: 'E1', statement: 'CSV が文字化けしない', evidenceIds: ['F2'] }],
    }
    const resumed = w.kuroko(args('--in', 'vague.md', '--model', w.model(completes(intake))))
    expect(resumed.status).toBe(0)
    expect(validateSpec(JSON.parse(resumed.stdout)).ok).toBe(true)
  })

  it('exits 2 for an unknown run and for a decision that is not JSON', () => {
    const w = workspace()
    const unknown = w.kuroko([
      'resume',
      '--run',
      'missing',
      '--gate',
      'g',
      '--decision',
      '{"type":"reject","reason":"x"}',
      '--store',
      'store',
      '--model',
      w.model([]),
    ])
    expect(unknown.status).toBe(2)
    expect(unknown.stderr).toContain('run_not_found')

    const notJson = w.kuroko([
      'resume',
      '--run',
      'missing',
      '--gate',
      'g',
      '--decision',
      'approve',
      '--model',
      w.model([]),
    ])
    expect(notJson.status).toBe(2)
    expect(notJson.stderr).toContain('--decision を JSON として読めません')
  })

  it('reports an unknown gate with the core error, without the --in hint, when the run awaits a human', () => {
    const w = workspace()
    w.file('feedback.md', csvFeedback)
    const started = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--store',
      'store',
      '--model',
      w.model(opensDecisionGate()),
    ])
    expect(started.status).toBe(3)
    const { runId } = resumeIds(started.stderr)
    const result = w.kuroko([
      'resume',
      '--run',
      runId,
      '--gate',
      'no-such-gate',
      '--decision',
      '{"type":"reject","reason":"x"}',
      '--store',
      'store',
      '--model',
      w.model([]),
    ])
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('kuroko: invalid_input: ')
    expect(result.stderr).not.toContain('--in で元のフィードバック')
  })
})

describe('kuroko spec: run store location', () => {
  const uid = process.getuid?.()
  const startAt = (w: ReturnType<typeof workspace>, ...extra: string[]) => {
    w.file('feedback.md', csvFeedback)
    return w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      ...extra,
      '--model',
      w.model(opensDecisionGate()),
    ])
  }

  it.skipIf(uid === undefined)(
    'keeps runs in a per-user directory under the temp dir by default',
    () => {
      const w = workspace()
      const result = startAt(w)
      expect(result.status).toBe(3)
      const parent = join(w.dir, `kuroko-${uid}`)
      expect(result.stderr).toContain(`--store ${join(parent, 'runs')}`)
      for (const dir of [parent, join(parent, 'runs')]) {
        expect(statSync(dir).mode & 0o777).toBe(0o700)
      }
    },
  )

  it.skipIf(uid === undefined)('exits 2 when the default directory is open to other users', () => {
    const w = workspace()
    const parent = join(w.dir, `kuroko-${uid}`)
    mkdirSync(parent)
    chmodSync(parent, 0o777)
    const result = startAt(w)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain(parent)
    expect(result.stderr).toContain('--store')
  })

  it.skipIf(uid === undefined)('exits 2 when --store is readable by group or others', () => {
    const w = workspace()
    mkdirSync(join(w.dir, 'shared'))
    chmodSync(join(w.dir, 'shared'), 0o755)
    const result = startAt(w, '--store', 'shared')
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('--store')
  })
})

describe('kuroko validate / score', () => {
  const w = workspace()
  w.file('feedback.md', csvFeedback)
  const spec = () => {
    const result = w.kuroko([
      'spec',
      '--in',
      'feedback.md',
      '--format',
      'json',
      '--model',
      w.model(completes()),
    ])
    return JSON.parse(result.stdout)
  }

  it('validate exits 4 with the issues when the Spec is invalid, 2 when it is not JSON', () => {
    w.file('invalid.json', '{}')
    const invalid = w.kuroko(['validate', '--spec', 'invalid.json'])
    expect(invalid.status).toBe(4)
    expect(invalid.stderr).toContain('SCHEMA_INVALID')
    expect(invalid.stdout).toBe('')

    const unlinted = { ...spec(), outOfScope: [] }
    w.file('unlinted.json', JSON.stringify(unlinted))
    expect(w.kuroko(['validate', '--spec', 'unlinted.json']).status).toBe(4)

    w.file('broken.json', '{')
    const broken = w.kuroko(['validate', '--spec', 'broken.json'])
    expect(broken.status).toBe(2)
    expect(broken.stderr).toContain('JSON として読めません')
  })

  it('validate reads the Spec from stdin with --spec -', () => {
    const result = w.kuroko(['validate', '--spec', '-'], { input: JSON.stringify(spec()) })
    expect(result.status).toBe(0)
  })

  it('score writes the EvalScore JSON to stdout and a summary to stderr', () => {
    w.file('spec.json', JSON.stringify(spec()))
    const result = w.kuroko([
      'score',
      '--spec',
      'spec.json',
      '--in',
      'feedback.md',
      '--model',
      w.model([judge(4)]),
    ])
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({
      rubricId: 'default-v1',
      weightedScore: 1,
      passed: true,
    })
    expect(lastLine(result.stderr)).toBe('✔ スコア 1.00（合格, default-v1 v3）')
  })

  it('score checks the code findings the Spec cites with --code-findings', () => {
    const citing = spec()
    citing.acceptanceCriteria[0].codeFindingIds = ['K1']
    citing.traceability.codeFindingIds = ['K1']
    w.file('citing.json', JSON.stringify(citing))
    const finding = {
      id: 'K1',
      condition: "encoding === 'shift_jis'",
      values: [{ value: 'shift_jis', result: 'Shift_JIS で書き出す' }],
      location: 'src/export/csv.ts:42',
      history: { intent: null },
    }
    w.file('k1.json', JSON.stringify([finding]))
    w.file('none.json', '[]')
    const score = (findings: string) =>
      w.kuroko([
        'score',
        '--spec',
        'citing.json',
        '--code-findings',
        findings,
        '--model',
        w.model([judge(4)]),
      ])
    const known = score('k1.json')
    expect(known.status).toBe(0)
    expect(JSON.parse(known.stdout)).toMatchObject({ passed: true })
    const unknown = score('none.json')
    expect(unknown.status).toBe(0)
    expect(JSON.parse(unknown.stdout)).toMatchObject({
      passed: false,
      deterministic: {
        unsupportedClaims: ['code finding "K1" does not exist in the code findings'],
      },
    })
    w.file('bad.json', JSON.stringify([{ ...finding, id: 'F1' }]))
    expect(score('bad.json')).toMatchObject({
      status: 2,
      stderr: expect.stringContaining('codeFindings are not valid'),
    })
    expect(
      w.kuroko(['score', '--spec', '-', '--code-findings', '-', '--model', w.model([])], {
        input: '{}',
      }),
    ).toMatchObject({
      status: 2,
      stderr: expect.stringContaining(
        '--spec と --code-findings の両方に標準入力（-）は使えません',
      ),
    })
  })

  it('score exits 4 when the Spec does not match the schema', () => {
    w.file('invalid.json', '{}')
    const result = w.kuroko(['score', '--spec', 'invalid.json', '--model', w.model([])])
    expect(result.status).toBe(4)
  })

  it('score uses --rubric and exits 2 when the rubric is invalid', () => {
    w.file('spec.json', JSON.stringify(spec()))
    w.file('rubric.json', JSON.stringify({ id: 'bad', version: '1', dimensions: [] }))
    const result = w.kuroko([
      'score',
      '--spec',
      'spec.json',
      '--rubric',
      'rubric.json',
      '--model',
      w.model([]),
    ])
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('ルーブリックが不正です')
  })
})
