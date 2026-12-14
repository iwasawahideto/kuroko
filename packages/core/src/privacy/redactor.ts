import type { Redactor } from '../ports'

export const REDACTION_LABELS = {
  email: '[EMAIL]',
  card: '[CARD]',
  phone: '[PHONE]',
  address: '[ADDRESS]',
} as const

const D = '[0-9０-９]'
const SEP = '[-‐‑–−－ー.\\s]'
const NUMBER_BLOCK = `${D}+(?:(?:丁目|番地|番|[-‐−－ー])${D}*)+号?`
const ADDRESS_FILLER = '(?:(?![をでにはへと])[^\\s、。,，!?！？「」『』()（）])'
const PREFECTURE =
  '(?:北海道|東京都|京都府|大阪府|(?:青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄)県)'
const STREET_SUFFIX =
  '(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl)'

const toAsciiDigits = (text: string): string =>
  text.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))

const digitsOf = (text: string): string => toAsciiDigits(text).replace(/\D/g, '')

const passesLuhn = (digits: string): boolean => {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
  }
  return sum % 10 === 0
}

const isPhoneNumber = (candidate: string): boolean => {
  const digits = digitsOf(candidate)
  const head = toAsciiDigits(candidate.trim()).replace(/^\(/, '')
  if (head.startsWith('+')) return digits.length >= 8 && digits.length <= 15
  if (head.startsWith('0')) return digits.length >= 10 && digits.length <= 11
  return /^\(?\d{3}\)?[-.\s]?\d{3}[-.\s]\d{4}$/.test(toAsciiDigits(candidate.trim()))
}

const isCardNumber = (digits: string): boolean =>
  digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)

const redactCards = (match: string): string => {
  if (isCardNumber(digitsOf(match))) return REDACTION_LABELS.card
  const groups = [...match.matchAll(new RegExp(`${D}+`, 'g'))].map((group) => ({
    start: group.index,
    end: group.index + group[0].length,
    digits: toAsciiDigits(group[0]),
  }))
  const longestCardFrom = (first: number): number | undefined => {
    let digits = ''
    let found: number | undefined
    for (let last = first; last < groups.length && digits.length < 19; last++) {
      digits += groups[last]?.digits
      if (isCardNumber(digits)) found = last
    }
    return found
  }
  let result = ''
  let cursor = 0
  for (let first = 0; first < groups.length; first++) {
    const last = longestCardFrom(first)
    if (last === undefined) continue
    result += match.slice(cursor, groups[first]?.start) + REDACTION_LABELS.card
    cursor = groups[last]?.end ?? cursor
    first = last
  }
  return result + match.slice(cursor)
}

type Rule = { pattern: RegExp; replace: (match: string) => string }

const label =
  (text: string, accept: (match: string) => boolean = () => true) =>
  (match: string): string =>
    accept(match) ? text : match

const RULES: readonly Rule[] = [
  {
    pattern:
      /(?<![A-Za-z0-9Ａ-Ｚａ-ｚ０-９._%+\-．＿－])[A-Za-z0-9Ａ-Ｚａ-ｚ０-９._%+\-．＿－]+[@＠][A-Za-z0-9Ａ-Ｚａ-ｚ０-９\-－]+(?:[.．][A-Za-z0-9Ａ-Ｚａ-ｚ０-９\-－]+)*[.．][A-Za-zＡ-Ｚａ-ｚ]{2,}/g,
    replace: label(REDACTION_LABELS.email),
  },
  {
    pattern: new RegExp(`(?<!${D})(?:${D}[ \\-－]?){12,18}${D}(?!${D})`, 'g'),
    replace: redactCards,
  },
  {
    pattern: new RegExp(
      `(?<![\\w０-９])(?:\\+${D}{1,3}${SEP}?)?(?:\\(${D}{1,4}\\)${SEP}?)?${D}{1,4}(?:${SEP}${D}{1,4}){1,4}(?!${D})|(?<![\\w０-９])[0０]${D}{1,4}[(（]${D}{1,4}[)）]${D}{4}(?!${D})|(?<![\\w０-９])[0０]${D}{9,10}(?!${D})`,
      'g',
    ),
    replace: label(REDACTION_LABELS.phone, isPhoneNumber),
  },
  {
    pattern: new RegExp(
      `〒\\s*${D}{3}[-－ー]${D}{4}|(?<!${D}|[A-Za-zＡ-Ｚａ-ｚ]\\s?)${D}{3}[-－]${D}{4}(?!${D})`,
      'g',
    ),
    replace: label(REDACTION_LABELS.address),
  },
  {
    pattern: new RegExp(
      `${PREFECTURE}${ADDRESS_FILLER}{0,30}?${NUMBER_BLOCK}|[\\p{sc=Han}\\p{sc=Katakana}ヶ]{2,15}?(?:市|区|郡|町|村)${ADDRESS_FILLER}{0,20}?${NUMBER_BLOCK}`,
      'gu',
    ),
    replace: label(REDACTION_LABELS.address),
  },
  {
    pattern: new RegExp(
      `\\b\\d{1,6}\\s+(?:[A-Z][A-Za-z]*\\.?\\s+){1,4}${STREET_SUFFIX}\\b\\.?(?:,?\\s*(?:Apt|Suite|Unit)\\.?\\s*[\\w-]+)?`,
      'g',
    ),
    replace: label(REDACTION_LABELS.address),
  },
]

const redactText = (text: string): string =>
  RULES.reduce((current, rule) => current.replace(rule.pattern, rule.replace), text)

/** メール・電話番号（国内/国際）・Luhn を通るカード番号・住所らしき文字列をラベルに置き換える正規表現の近似。氏名は誤検知が多いため対象外で、必要なら独自の Redactor で補う */
export function createDefaultRedactor(): Redactor {
  return { redact: redactText }
}

export const resolveRedactor = (redactor: Redactor | false | undefined): Redactor | undefined =>
  redactor === false ? undefined : (redactor ?? createDefaultRedactor())
