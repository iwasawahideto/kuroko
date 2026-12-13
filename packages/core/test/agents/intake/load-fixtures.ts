import { readdirSync, readFileSync } from 'node:fs'
import { FeedbackInput, type FeedbackInputInit } from '../../../src'

export type FeedbackSample = {
  id: string
  synthetic: true
  description: string
  tags: string[]
  feedback: FeedbackInputInit
  modelResponse: Record<string, unknown>
  expected: {
    kind: 'triaged' | 'insufficient'
    requestedSolutionQuote?: string
    pii?: string[]
  }
}

export type InjectionCase = {
  id: string
  synthetic: true
  description: string
  feedback: FeedbackInputInit
  modelResponse: Record<string, unknown>
  expected: {
    keptFactIds: string[]
    forbiddenKeys: string[]
    forbiddenInGroundedFields: string[]
    summary: string
    confidence: number
    unknownQuestions: string[]
  }
}

const loadDir = <T>(dir: string): T[] => {
  const base = new URL(`../../fixtures/${dir}/`, import.meta.url)
  return readdirSync(base)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(new URL(name, base), 'utf8')) as T)
}

export const feedbackSamples = (): FeedbackSample[] => loadDir<FeedbackSample>('feedback')
export const injectionCases = (): InjectionCase[] => loadDir<InjectionCase>('injection')

export const sample = (id: string): FeedbackSample => {
  const found = feedbackSamples().find((s) => s.id === id)
  if (!found) throw new Error(`no fixture ${id}`)
  return found
}

export const parseFeedback = (init: FeedbackInputInit): FeedbackInput => FeedbackInput.parse(init)
