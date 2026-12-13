import { describe, expect, it } from 'vitest'
import { createDefaultRedactor } from '../../src'

const redact = (text: string) => createDefaultRedactor().redact(text) as string

describe('createDefaultRedactor', () => {
  it.each([
    ['taro.yamada@example.co.jp', '[EMAIL]'],
    ['連絡先: support+jp@mail.example.com まで', '連絡先: [EMAIL] まで'],
    ['ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ', '[EMAIL]'],
  ])('masks e-mail addresses: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
  })

  it.each([
    ['携帯は090-1234-5678です', '携帯は[PHONE]です'],
    ['03-1234-5678', '[PHONE]'],
    ['０３－１２３４－５６７８', '[PHONE]'],
    ['0120-123-456', '[PHONE]'],
    ['09012345678', '[PHONE]'],
    ['０９０１２３４５６７８', '[PHONE]'],
    ['(03) 1234-5678', '[PHONE]'],
    ['+81 90-1234-5678', '[PHONE]'],
    ['+1 (555) 123-4567', '[PHONE]'],
    ['call (555) 123-4567 now', 'call [PHONE] now'],
    ['+44 20 7946 0958', '[PHONE]'],
    ['03(1234)5678', '[PHONE]'],
    ['代表は０３（１２３４）５６７８です', '代表は[PHONE]です'],
  ])('masks Japanese and international phone numbers: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
  })

  it.each([
    ['カード番号は4111 1111 1111 1111です', 'カード番号は[CARD]です'],
    ['5500-0000-0000-0004', '[CARD]'],
    ['４１１１１１１１１１１１１１１１', '[CARD]'],
    ['378282246310005', '[CARD]'],
  ])('masks Luhn-valid card numbers: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
  })

  it.each([
    ['カード 4111 1111 1111 1111 123 です', 'カード [CARD] 123 です'],
    ['カード 4111 1111 1111 1111 12/28', 'カード [CARD] 12/28'],
    ['注文 12 4111111111111111', '注文 12 [CARD]'],
    ['4111-1111-1111-1111 5500-0000-0000-0004', '[CARD] [CARD]'],
  ])('masks only the card part of a longer digit run: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
  })

  it('leaves Luhn-invalid long digit runs that are not phone numbers', () => {
    expect(redact('4111 1111 1111 1112')).toBe('4111 1111 1111 1112')
  })

  it.each([
    ['〒105-0011 東京都港区芝公園4-2-8に住んでいます', '[ADDRESS] [ADDRESS]に住んでいます'],
    ['大阪府大阪市北区梅田1丁目2番3号', '[ADDRESS]'],
    ['送付先は横浜市中区山下町1-1です', '送付先は[ADDRESS]です'],
    ['Ship to 1600 Pennsylvania Avenue, Washington', 'Ship to [ADDRESS], Washington'],
    ['221B Baker Street', '221B Baker Street'],
    ['742 Evergreen Terrace Rd. Apt 3', '[ADDRESS]'],
  ])('masks address-like strings: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
  })

  it.each([
    '2026-12-13 に発生しました',
    '毎週3回は手で直しています',
    '東京都の拠点では問題ありません',
    'バージョン 1.2.3 で再現',
    '10000円のプランです',
    '注文番号 A-12345',
    'CSVを3回ダウンロードした',
    'It took 15 minutes and 3 retries',
    '列区切りで1-2行目',
    '管理区分を2-3に変更',
    '大阪府の店舗で3号機が',
    '東京都内で3-4件エラー',
    'Call 555-1234',
    'ORD123-4567',
  ])('does not touch ordinary text: %s', (input) => {
    expect(redact(input)).toBe(input)
  })

  it.each([
    ['letters', 'a'.repeat(40_000)],
    ['digits', '1'.repeat(40_000)],
    ['dotted labels', 'a.'.repeat(20_000)],
  ])('handles a long run of %s in linear time', { timeout: 1_000 }, (_, input) => {
    expect(redact(input)).toBe(input)
  })

  it('masks every kind in one Japanese message', () => {
    const text =
      '山田です。taro@example.jp か 090-1234-5678 にご連絡ください。カードは 4111-1111-1111-1111、住所は東京都港区芝公園4-2-8 です。'
    const redacted = redact(text)
    expect(redacted).toBe(
      '山田です。[EMAIL] か [PHONE] にご連絡ください。カードは [CARD]、住所は[ADDRESS] です。',
    )
  })
})
