import { Spec } from '../contracts'

/** Spec のスキーマで解析し直した JSON。キーはスキーマ定義の順で、入力のキー順に左右されない。スキーマにないキーは出さない */
export function formatSpecJson(spec: Spec): string {
  return JSON.stringify(Spec.parse(spec), null, 2)
}
