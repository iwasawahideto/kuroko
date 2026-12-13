import { createReqPmAgent, type ReqPmConfig, type RunStore } from '../../src'
import { inMemoryStore } from '../../src/adapters/memory'
import { createFakeModel, type FakeModelResponse } from '../../src/testing'
import type { FeedbackSample } from '../agents/intake/load-fixtures'
import { createFakeClock, createFakeLogger } from '../helpers'

type Ref = { id: string; statement: string; evidenceIds: string[] }
type IntakeResponse = {
  problems: { what: string }[]
  expectedOutcomes: Ref[]
  requestedSolutions?: Ref[]
  outOfScopeHints?: string[]
  unknowns?: { question: string; blocking: boolean }[]
}

export const createIds = () => {
  let n = 0
  return { next: () => `id-${++n}` }
}

export const noFindings = (): FakeModelResponse => ({ object: { findings: [] } })

export const finding = (
  severity: 'high' | 'medium' | 'low',
  aspect = 'contradiction',
  targetIds = ['AC-1'],
) => ({ id: 'x', aspect, severity, message: `${aspect} の指摘`, targetIds })

export const findings = (...items: ReturnType<typeof finding>[]): FakeModelResponse => ({
  object: { findings: items },
})

export const pmResponseFor = (
  s: FeedbackSample,
  options: { inferredAssumption?: boolean; defaultAssumption?: boolean } = {},
): Record<string, unknown> => {
  const intake = s.modelResponse as unknown as IntakeResponse
  const solutions = intake.requestedSolutions ?? []
  const outOfScope = [
    ...(intake.outOfScopeHints ?? []).map((hint, i) => ({
      id: `OOS-${i + 1}`,
      statement: hint,
      reason: '顧客が不要と述べている',
    })),
    ...solutions.map((solution, i) => ({
      id: `OOS-S${i + 1}`,
      statement: solution.statement,
      reason: '顧客が挙げた手段であり、完了条件は達成したい結果で定める',
    })),
  ]
  return {
    title: intake.expectedOutcomes[0]?.statement.slice(0, 100),
    problemStatement: intake.problems[0]?.what,
    goals: intake.expectedOutcomes.map((o, i) => ({ id: `G${i + 1}`, statement: o.statement })),
    acceptanceCriteria: intake.expectedOutcomes.map((o, i) => ({
      id: `AC-${i + 1}`,
      given: '対象の利用者が該当の画面を使っている',
      when: '問題が起きていた操作を行う',
      then: `「${o.statement}」ことが画面で確認できる`,
      verification: 'manual_check',
      factIds: o.evidenceIds,
    })),
    outOfScope:
      outOfScope.length > 0
        ? outOfScope
        : [{ id: 'OOS-1', statement: '既存画面のデザイン変更', reason: '今回の要望に含まれない' }],
    constraints: [],
    affectedAreas: [],
    priorityRules: [
      {
        id: 'PR-1',
        when: '顧客の期待と実装の容易さがぶつかる',
        prefer: '顧客の期待',
        rationale: '要望の核心だから',
      },
      {
        id: 'PR-2',
        when: '新しい挙動と既存の挙動がぶつかる',
        prefer: '既存の挙動',
        rationale: '既存の利用者を壊さない',
      },
      {
        id: 'PR-3',
        when: '対応範囲と納期がぶつかる',
        prefer: '最初の期待結果',
        rationale: '最も影響が大きい',
      },
    ],
    assumptions:
      options.inferredAssumption || options.defaultAssumption
        ? [
            {
              id: 'A1',
              statement: '影響を受けるのは記載の画面だけである',
              source: options.inferredAssumption ? 'inferred' : 'default',
              riskIfWrong: 'medium',
              needsConfirmation: true,
            },
          ]
        : [],
    openQuestions: (intake.unknowns ?? []).map((u, i) => ({
      id: `Q${i + 1}`,
      question: u.question,
      blocking: u.blocking,
    })),
    risks: [],
    dependencies: [],
    testPlan: [],
    requestedSolutionDecisions: solutions.map((solution, i) => ({
      solutionId: solution.id,
      adopted: false,
      rationaleId: `OOS-S${i + 1}`,
    })),
  }
}

export const setup = (
  responses: FakeModelResponse[],
  config: Partial<ReqPmConfig> & { store?: RunStore } = {},
) => {
  const model = createFakeModel(responses)
  const store = config.store ?? inMemoryStore()
  const logger = createFakeLogger()
  const agent = createReqPmAgent({
    model,
    store,
    logger,
    clock: createFakeClock(),
    idGenerator: createIds(),
    ...config,
  })
  return { agent, model, store, logger }
}
