export const VALIDATION_TAG = 'validation_errors'

export const tagLike = (tag: string): RegExp =>
  new RegExp(`<(?=[\\s\\p{Cf}]*/?[\\s\\p{Cf}]*${[...tag].join('\\p{Cf}*')})`, 'giu')

export const createTagEscaper = (tags: readonly string[]): ((text: string) => string) => {
  const patterns = tags.map(tagLike)
  return (text) => patterns.reduce((escaped, pattern) => escaped.replace(pattern, '＜'), text)
}

export const boundaryTag = (prefix: string, inputHash: string): string =>
  `${prefix}_${inputHash.replace(/^sha256:/, '').slice(0, 12)}`

export type OutputLanguage = 'ja' | 'en'

export const detectLanguage = (locale: string | undefined, text: string): OutputLanguage => {
  if (locale) return locale.toLowerCase().startsWith('ja') ? 'ja' : 'en'
  return /[぀-ヿ㐀-鿿]/.test(text) ? 'ja' : 'en'
}
