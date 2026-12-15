import type { HumanGate, RunSnapshot } from '../contracts'

export type GateEvidence =
  | { kind: 'fact'; id: string; quotes: string[] }
  | { kind: 'code_finding'; id: string; condition: string; location: string }
  | { kind: 'ticket'; id: string; title: string }
  | { kind: 'not_found'; id: string }

/** ゲートの根拠（evidence の ID）を、run の顧客の事実の引用・コードの事実・関連チケットに引き直して、evidence の順に返す。run にない ID は kind: 'not_found' */
export function gateEvidence(
  gate: Pick<HumanGate, 'evidence'>,
  run: Pick<RunSnapshot, 'triage' | 'codeFindings' | 'tickets'>,
): GateEvidence[] {
  const facts = new Map((run.triage?.facts ?? []).map((fact) => [fact.id, fact]))
  const findings = new Map((run.codeFindings ?? []).map((finding) => [finding.id, finding]))
  const tickets = new Map((run.tickets ?? []).map((ticket) => [ticket.id, ticket]))
  return gate.evidence.map((id): GateEvidence => {
    const fact = facts.get(id)
    if (fact) return { kind: 'fact', id, quotes: fact.evidence.map((e) => e.quote) }
    const finding = findings.get(id)
    if (finding) {
      return {
        kind: 'code_finding',
        id,
        condition: finding.condition,
        location: finding.location,
      }
    }
    const ticket = tickets.get(id)
    if (ticket) return { kind: 'ticket', id, title: ticket.title }
    return { kind: 'not_found', id }
  })
}
