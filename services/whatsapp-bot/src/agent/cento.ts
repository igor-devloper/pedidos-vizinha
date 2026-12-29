// "Um cento" é sempre 100 e "meio cento" é sempre 50, não importa o lote do produto no cadastro.
// O modelo só diz a palavra que o cliente usou; a conta é daqui.

import { matchName, stripAccents, tokenize, type FlavorAliases } from "./name-matching.js";

export const QUANTITY_KINDS = ["unidades", "centos", "meios_centos", "porcoes"] as const;
/** "lotes" é o nome antigo; o modelo ainda pode mandar por causa do histórico. */
export type QuantityKind = (typeof QUANTITY_KINDS)[number] | "lotes";

const plain = (text: string) => stripAccents(text).toLowerCase();

export function toUnits(amount: number, kind: QuantityKind, produto: string, lot: number) {
  if (kind === "unidades") return amount;
  const name = plain(produto);
  const half = /\bmei[oa]s?[\s-]+cent(o|ro)s?\b/.test(name);
  const whole = /\bcent(o|ro)s?\b/.test(name.replace(/\bmei[oa]s?[\s-]+cent(o|ro)s?\b/g, " "));
  const size =
    kind === "centos" ? 100
      : kind === "meios_centos" ? 50
        : kind === "lotes" && half !== whole ? (half ? 50 : 100)
          : lot;
  // "100 centos" é o modelo repetindo as unidades, não 10.000 salgados.
  return amount >= Math.min(size, 50) ? amount : amount * size;
}

const WORDS: Record<string, number> = { um: 1, hum: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6 };
const MENTION = /\b(?:(\d{1,2}|um|hum|dois|tres|quatro|cinco|seis)\s*)?(mei[oa]s?[\s-]+)?cent(?:o|ro)s?\b(\s+e\s+mei[oa]\b)?/g;

/**
 * Unidades que o cliente pediu falando em cento ("1 cento", "um centro de salgados", "dois centos e meio").
 * Null quando não dá para ter certeza: outros números, mais de uma menção, o bairro Centro, "cento e vinte".
 */
export function unitsFromCento(message: string): number | null {
  const text = plain(message).replace(/\b(50|100)\s*%/g, " ");
  if (/\bcento\s+e\s+(dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa)\b/.test(text) || /\bmais\b|\bou\b/.test(text)) return null;
  const mentions = [...text.matchAll(MENTION)].filter(([whole, count, half]) => !/centro/.test(whole) || count || half);
  if (mentions.length !== 1) return null;
  const [whole, count, half, andHalf] = mentions[0];
  if (/\d/.test(text.replace(whole, " "))) return null;
  const amount = count ? WORDS[count] ?? Number(count) : 1;
  return half ? amount * 50 : amount * 100 + (andHalf ? 50 : 0);
}

/** Sabores que o cliente listou na mensagem. Vazio se houver negação, troca ou pergunta. */
export function flavorsInMessage(message: string, options: string[], aliases?: FlavorAliases) {
  const text = plain(message);
  if (/\?|\b(nao|sem|tir\w*|troc\w*|vez|ou|menos|acabou)\b/.test(text)) return [];
  const found = new Set<string>();
  for (const part of text.split(/[\n•·,;:|/+]|\s+e\s+/)) {
    const words = tokenize(part.replace(/\d+/g, " "));
    if (!words.length || words.length > 6) continue;
    const match = matchName(part.replace(/\d+/g, " "), options, aliases);
    if (match.status === "match" && words.includes(tokenize(match.option)[0])) found.add(match.option);
  }
  return [...found];
}
