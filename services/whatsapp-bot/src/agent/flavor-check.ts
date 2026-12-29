import { flavorKey } from "../flavor-availability.js";
import { matchName, stripAccents, tokenize, type FlavorAliases } from "./name-matching.js";

// Caso real (29/12/2026): a cliente pediu 50 empadinhas de frango, respondeu só "Entrega" e "18 horas", e o modelo
// anotou 50 risoles no lugar. Aqui o código confere se cada sabor foi dito ou aceito pelo cliente.

type Message = { role: "user" | "model"; text: string };

const plain = (value: string) => stripAccents(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** O cliente aceitou o que o bot acabou de propor ("pode ser", "quero essas", "25 de cada"). */
const ACCEPTS =
  /^((entao|ta|ok|oi|ah) )*(sim|s|ss|isso|exato|certo|certinho|correto|ok|okay|blz|beleza|perfeito|otimo|fechado|fechou|show|top|massa|bora|uhum|aham|claro|com certeza|confirmo|confirmado|gostei|positivo|pode|pode ser|pode sim|ta bom|esta bom|ta otimo)\b|\b(ess[ea]s?|esses|assim|sugest\w*|sugeri\w*|de cada|os dois|as duas|ambos|o primeiro|a primeira|o segundo)\b/;
const REFUSES = /\b(nao|nem|sem|troc\w*|tir\w*)\b/;

/** O cliente deixou a escolha com a loja ou pediu para repetir: qualquer sabor vale. */
const DELEGATES =
  /\b(sortid\w*|variad\w*|misturad\w*|qualquer|tanto faz|tod[oa]s|de tudo|um pouco de cada|voce (escolhe|decide|que sabe)|(pode|pra voce|deixo voce) (escolher|decidir|montar|variar)|a seu criterio|surpre\w*|mesmo pedido|mesmos sabores|(o|os|a|as) mesm[oa]s?$|de sempre|da ultima vez)\b/;

/** Textos em que um sabor conta como pedido. `null` = o cliente deixou a escolha livre. */
export function knownFlavorTexts(messages: Message[]): string[] | null {
  const known: string[] = [];
  let proposal = "";
  let answered = true;
  for (const message of messages) {
    if (message.role === "model") {
      proposal = answered ? message.text : `${proposal}\n${message.text}`;
      answered = false;
      continue;
    }
    answered = true;
    known.push(message.text);
    for (const line of message.text.split("\n").map(plain)) {
      if (DELEGATES.test(line) && !REFUSES.test(line)) return null;
      if (proposal && ACCEPTS.test(line) && !REFUSES.test(line)) known.push(proposal);
    }
  }
  return known;
}

/** "o normal", "pastel salgado": o cliente quer a versão que não é doce. */
const PLAIN_ONE = /\b(normal|normais|comum|comuns|tradiciona\w*|simples|(past|empad)\w* salgad\w*)\b/;

/** Sabores que o modelo quer anotar e ninguém pediu. */
export function inventedFlavors(chosen: string[], texts: string[], options: string[], aliases: FlavorAliases = {}) {
  const parts = texts.flatMap((text) => text.split(/[\n•·,;:.!?()|/+]|\d+|\s+(?:e|ou)\s+/i)).filter((part) => part.trim());
  const words = [...new Set(parts.flatMap(tokenize))];
  // Comparado com uma palavra só: erro de digitação ("rizole") ainda é reconhecido.
  const said = (word: string) => words.some((typed) => matchName(typed, [word]).status === "match");
  const plainOne = texts.some((text) => PLAIN_ONE.test(plain(text)));

  return chosen.filter((name) => {
    const [head, ...rest] = tokenize(name);
    const whole = parts.some((part) => {
      if (tokenize(part).length > 4) return false;
      const match = matchName(part, options, aliases);
      return match.status === "match" && match.option === name;
    });
    if (whole) return false;
    if (!said(head)) return true;
    // "Empadinha de camarão" não é pedido de empada de frango: com irmãos no cardápio, o recheio também precisa ter sido dito.
    const siblings = options.filter((option) => tokenize(option)[0] === head);
    if (siblings.length < 2 || !rest.length) return false;
    const own = (aliases[name] ?? []).flatMap(tokenize).filter((word) => word !== head && !rest.includes(word));
    return !([rest.at(-1)!, ...own].some(said) || (plainOne && !rest.includes("acucarado")));
  });
}

/** Para cada sabor do produto, os outros nomes do mesmo salgado no catálogo. */
export function flavorAliases(options: string[], catalog: string[][]) {
  return Object.fromEntries(options.map((option) => {
    const names = catalog.find((entry) => entry.some((name) => flavorKey(name) === flavorKey(option))) ?? [];
    return [option, names.filter((name) => flavorKey(name) !== flavorKey(option))];
  }));
}
