import type { RunStatus } from '../contracts'

const TERMINAL: readonly RunStatus[] = ['completed', 'failed', 'cancelled']

const NEXT: Record<RunStatus, readonly RunStatus[]> = {
  created: ['intaking'],
  intaking: ['needs_input', 'drafting'],
  needs_input: ['intaking'],
  drafting: ['critiquing', 'awaiting_human'],
  critiquing: ['drafting', 'awaiting_human', 'finalizing'],
  awaiting_human: ['drafting', 'finalizing'],
  finalizing: ['completed'],
  completed: [],
  failed: [],
  cancelled: [],
}

export const isTerminal = (status: RunStatus): boolean => TERMINAL.includes(status)

export const canTransition = (from: RunStatus, to: RunStatus): boolean => {
  if (isTerminal(from)) return false
  if (to === 'failed' || to === 'cancelled') return true
  return NEXT[from].includes(to)
}
