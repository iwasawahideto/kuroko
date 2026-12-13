# @kuroko/core

顧客のフィードバックを、エンジニアと実装エージェントがそのまま着手できる**実行可能な Spec** に変える TypeScript ライブラリ。

- 受付（Intake / Triage）: 事実・課題・再現条件・期待結果・不明点を、原文の引用付きで構造化する
- PM: 長文 PRD ではなく、完了条件（Acceptance Criteria）・触ってはいけない範囲・迷ったときの優先順位を持つ型付き Spec を出力する
- Human Gate: 方針が分かれる点で止まり、人間の判断を待つ（中断・再開できる）
- Eval: 社内のルーブリックと Golden Dataset で、プロンプトと設計を自動採点する

モデル・保存先・承認フローはすべて注入（DI）できるため、特定の AI フレームワークや Web フレームワークに縛られません。

## インストール

```bash
npm install @kuroko/core zod
# Vercel AI SDK のアダプタを使う場合
npm install ai @ai-sdk/openai
```

- 対応 Node.js: 22 以上
- peer: `zod` 4 系（必須）、`ai` 5〜7 系（`@kuroko/core/adapters/ai-sdk` を使う場合のみ）
- ESM / CommonJS の両方に対応しています（`require('@kuroko/core')` も可）。TypeScript では `moduleResolution` を `bundler` / `node16` / `nodenext` のいずれかにしてください

## 使い方

```ts
import { createReqPmAgent } from '@kuroko/core'
import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'
import { inMemoryStore } from '@kuroko/core/adapters/memory'
import { openai } from '@ai-sdk/openai'

const agent = createReqPmAgent({
  model: createAiSdkModel({ model: openai('gpt-4.1'), temperature: 0 }),
  store: inMemoryStore(),
  onHumanGate: async (gate) => {
    // Slack / CLI / Web のどれでも。ここでは推奨を選ぶ例
    return { type: 'choose', optionId: gate.options.find((o) => o.recommended)!.id }
  },
})

const run = await agent.start({
  feedback: { source: { kind: 'support_ticket', id: 'TCK-1042' }, text: rawText },
})

if (run.status === 'awaiting_human') {
  const resumed = await agent.resume({
    runId: run.id,
    gateId: run.gate.id,
    decision: { type: 'choose', optionId: 'A' },
  })
  console.log(resumed.status)
}

if (run.status === 'completed') {
  console.log(run.spec)   // 型付き Spec
  console.log(run.score)  // ルーブリック採点（任意）
}
```

## このパッケージがやらないこと

Issue 起票そのもの、コード生成、Web UI、DB、ホスティング。これらは利用側か、`@kuroko/adapter-*` のアダプタで担います。

## ドキュメント

- アーキテクチャ: https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md
- パッケージ構成・配布: https://github.com/iwasawahideto/kuroko/blob/main/docs/package.md
- ロードマップ: https://github.com/iwasawahideto/kuroko/blob/main/docs/roadmap.md
- 設計判断（ADR）: https://github.com/iwasawahideto/kuroko/tree/main/docs/adr

## 状態

設計フェーズ（実装前）。`0.0.0` は API の形だけを示すスキャフォールドです。
