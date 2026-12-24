import { editDistance, stripAccents } from "./name-matching.js";

// Caso real (24/12/2026): a cliente disse só "seria para entrega às 16h" e o modelo preencheu "Centro, s/n, Centro,
// Cabedelo, sem referência". Aqui o código confere cada parte do endereço com o que foi escrito na conversa.

export type AddressArgs = { rua: string; numero: string; bairro: string; referencia: string };
type Message = { role: "user" | "model"; text: string };

const norm = (value: string) =>
  stripAccents(value).toLowerCase().replace(/(\d)([a-z])/g, "$1 $2").replace(/[^a-z0-9]+/g, " ").trim();

const YES = /^(sim|s|isso|e (isso|sim|la|esse|essa)|exato|exatamente|correto|certo|certinho|positivo|ok|pode ser|pode|la mesmo|ai mesmo|esse mesmo|essa mesmo|uhum|aham)\b/;

/** Falas do cliente (e da Vizinha), mais as perguntas do bot que o cliente respondeu com "sim" ("É no Centro?" "isso"). */
export function knownAddressText(messages: Message[]) {
  const known: string[] = [];
  let question = "";
  for (const message of messages) {
    if (message.role === "model") {
      question = message.text.split(/(?<=[.!?])\s+|\n+/).filter((part) => part.trim().endsWith("?")).join(" ");
      continue;
    }
    if (question && YES.test(norm(message.text))) known.push(question);
    question = "";
    known.push(message.text);
  }
  return known;
}

const GENERIC = new Set([
  "rua", "r", "avenida", "av", "travessa", "tv", "trav", "rodovia", "praca", "bairro", "numero", "n", "de", "da", "do", "das", "dos",
  "e", "a", "o", "em", "no", "na", "ao", "perto", "proximo", "proxima", "frente", "lado", "cabedelo", "pb", "paraiba",
]);
const NUMBER_WORDS = /\b(dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil)\b/;
const NO_NUMBER = /\b(s n|sn|sem (o )?(numero|n|num)|nao (tem|possui|ha) (o )?(numero|n|num)|nao tem)\b/;
const NO_REFERENCE = /\b(sem (ponto de )?referencia|nao (tem|ha|precisa)|nenhuma?)\b/;

const words = (value: string) => norm(value).split(" ").filter((word) => word && !GENERIC.has(word));

function said(word: string, spoken: string[]) {
  if (spoken.includes(word)) return true;
  // Erro de digitação do cliente que o modelo corrige ("Cardozo" → "Cardoso"). Palavra curta precisa ser igual: "cento" não é "Centro".
  if (word.length < 7) return false;
  return spoken.some((other) => editDistance(word, other) <= 2);
}

const mostlySaid = (value: string, spoken: string[]) => {
  const wanted = words(value);
  // "Rua A", "Rua E": sobra só palavra genérica, então vale o trecho inteiro.
  if (wanted.length === 0) return ` ${spoken.join(" ")} `.includes(` ${norm(value)} `);
  return wanted.filter((word) => said(word, spoken)).length * 2 >= wanted.length;
};

/** Mantém só as partes do endereço que alguém disse na conversa e devolve o nome das que o modelo inventou. */
export function keepSpokenAddress(args: AddressArgs, knownTexts: string[]) {
  // "Um centro de salgados" é um cento, não o bairro.
  const text = norm(knownTexts.join(" \n ").replace(/\b\d{1,2}(:\d{2}|\/\d{1,2}(\/\d{2,4})?)\b/g, " "))
    .replace(/\b(um|uns|meio|dois|tres|quatro|cinco) centros?\b|\bcentros\b/g, " ")
    .replace(/\bcentro de (?!cabedelo|joao|santa|bayeux)/g, " ");
  const spoken = text.split(" ");
  const kept = { ...args };
  const invented: string[] = [];
  const drop = (field: "rua" | "numero" | "bairro", label: string) => {
    kept[field] = "";
    invented.push(label);
  };

  if (args.bairro && !mostlySaid(args.bairro, spoken)) drop("bairro", "bairro");

  // O bairro repetido no lugar da rua também é invenção ("Centro, s/n, Centro").
  const repeatsArea = args.rua && args.bairro && norm(args.rua) === norm(args.bairro.split(",")[0]);
  if (args.rua && (repeatsArea || !mostlySaid(args.rua, spoken))) drop("rua", "rua da entrega");

  if (args.numero) {
    const digits = args.numero.match(/\d+/g) ?? [];
    // "às 16h" e "100 salgados" não são número de casa.
    const houseText = text.replace(/\b\d+ (h|hs|hr|hrs|horas?|min|salgad\w*|unidades?|un|coxinhas?|reais|de cada)\b/g, " ").split(" ");
    const ok = digits.length
      ? digits.every((digit) => houseText.includes(digit)) || NUMBER_WORDS.test(text)
      : NO_NUMBER.test(text) || mostlySaid(args.numero, spoken);
    if (!ok) drop("numero", "número da casa");
  }

  // Referência é opcional: a inventada só some, sem virar mais uma pergunta.
  if (args.referencia) {
    const none = /^(sem|nao|nenhum)/.test(norm(args.referencia));
    if (none ? !NO_REFERENCE.test(text) : !mostlySaid(args.referencia, spoken)) kept.referencia = "";
  }
  return { kept, invented };
}
