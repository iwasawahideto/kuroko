import { CritiqueReport } from '../../contracts'

export const CriticModelOutput = CritiqueReport.omit({ schemaVersion: true })
