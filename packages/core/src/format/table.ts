export const markdownInline = (text: string): string =>
  text
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim()
    .replace(/</g, '&lt;')

export const markdownCell = (text: string): string =>
  markdownInline(text).replace(/\\/g, '\\\\').replace(/\|/g, '\\|')

export const markdownTable = (
  columns: readonly string[],
  rows: readonly (readonly string[])[],
): string[] => [
  `| ${columns.join(' | ')} |`,
  `|${columns.map(() => '---').join('|')}|`,
  ...rows.map((row) => `| ${row.map(markdownCell).join(' | ')} |`),
]
