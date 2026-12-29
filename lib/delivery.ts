/**
 * Área de entrega: bairros de Cabedelo com a taxa de cada um. A Vizinha edita a lista em
 * Painel > Configurações > Entregas; o site e o bot leem de lá. Sem lista salva, vale BAIRROS_PADRAO.
 */
export const DELIVERY_CITY = "Cabedelo";

export type BairroEntrega = { nome: string; taxa: number };

// De norte a sul, do porto até Camboinha (conferido no mapa).
// Ao mudar aqui, mude também services/whatsapp-bot/src/agent/delivery-area.ts (há teste). Taxa 0 = "Grátis".
export const BAIRROS_PADRAO: readonly BairroEntrega[] = [
  { nome: "Centro", taxa: 5 },
  { nome: "Santa Catarina", taxa: 5 },
  { nome: "Ponta de Matos", taxa: 5 },
  { nome: "Monte Castelo", taxa: 5 },
  { nome: "Formosa", taxa: 5 },
  { nome: "Camalaú", taxa: 5 },
  { nome: "Vila São João", taxa: 5 },
  { nome: "Jardim Brasília", taxa: 5 },
  { nome: "Jardim Manguinhos", taxa: 5 },
  { nome: "Areia Dourada", taxa: 5 },
  { nome: "Camboinha", taxa: 8 },
  { nome: "Jardim Camboinha", taxa: 8 },
];

export const MAX_BAIRROS = 60;
export const MAX_TAXA = 200;

/** Nomes que existem em várias cidades (ex.: "Centro"): só valem se o endereço for em Cabedelo. */
const NEEDS_CITY = new Set(["centro"]);

export type FulfillmentType = "PICKUP" | "DELIVERY";

export function normalizeLocation(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Confere a lista vinda do painel. Devolve a lista limpa ou o erro para mostrar à Vizinha. */
export function validarBairros(value: unknown): { bairros: BairroEntrega[] } | { erro: string } {
  if (!Array.isArray(value)) return { erro: "Lista de bairros inválida." };
  if (value.length === 0) return { erro: "Deixe pelo menos um bairro na lista." };
  if (value.length > MAX_BAIRROS) return { erro: `A lista aceita até ${MAX_BAIRROS} bairros.` };
  const vistos = new Set<string>();
  const bairros: BairroEntrega[] = [];
  for (const entry of value as Array<{ nome?: unknown; taxa?: unknown } | null>) {
    const nome = typeof entry?.nome === "string" ? entry.nome.replace(/\s+/g, " ").trim() : "";
    if (nome.length < 2 || nome.length > 60) return { erro: "Escreva o nome do bairro." };
    const taxa = entry?.taxa;
    if (typeof taxa !== "number" || !Number.isFinite(taxa) || taxa < 0 || taxa > MAX_TAXA) {
      return { erro: `Confira o preço da entrega em ${nome}.` };
    }
    const chave = normalizeLocation(nome);
    if (vistos.has(chave)) return { erro: `${nome} já está na lista.` };
    vistos.add(chave);
    bairros.push({ nome, taxa: Number(taxa.toFixed(2)) });
  }
  return { bairros };
}

/** Lista salva no banco, ou a padrão se ainda não houver uma válida. */
export function normalizarBairros(value: unknown): BairroEntrega[] {
  const result = validarBairros(value);
  return "bairros" in result ? result.bairros : BAIRROS_PADRAO.map((bairro) => ({ ...bairro }));
}

/** Outras grafias do mesmo bairro ("J. Manguinhos", "Manguinhos"). */
export function grafiasDoBairro(nome: string) {
  const semJardim = nome.replace(/^(jardim|jd\.?|j\.)\s+/i, "");
  if (semJardim === nome) return [nome];
  const curtas = normalizeLocation(semJardim) === "manguinhos" ? [semJardim] : [];
  return [...new Set([nome, `Jardim ${semJardim}`, `Jd ${semJardim}`, `Jd. ${semJardim}`, `J. ${semJardim}`, ...curtas])];
}

export type FaixaEntrega = { label: string; fee: number; neighborhoods: string[] };

/** Bairros agrupados pela taxa, da menor para a maior: é assim que o site mostra e o bot recebe. */
export function faixasDeEntrega(bairros: readonly BairroEntrega[]): FaixaEntrega[] {
  return [...new Set(bairros.map((bairro) => bairro.taxa))]
    .sort((a, b) => a - b)
    .map((fee) => {
      const nomes = bairros.filter((bairro) => bairro.taxa === fee).map((bairro) => bairro.nome);
      return { label: juntar(nomes), fee, neighborhoods: nomes.flatMap(grafiasDoBairro) };
    });
}

const juntar = (nomes: string[]) => (nomes.length < 2 ? nomes.join("") : `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}`);

/** Completa "Entregamos apenas ...". Com a lista mudada no painel, cita os bairros. */
export function descreverAreaDeEntrega(bairros: readonly BairroEntrega[]) {
  const chaves = (lista: readonly BairroEntrega[]) => lista.map((bairro) => normalizeLocation(bairro.nome)).sort().join("|");
  if (chaves(bairros) === chaves(BAIRROS_PADRAO)) return "do Centro de Cabedelo até Camboinha";
  return `nestes bairros de ${DELIVERY_CITY}: ${juntar(bairros.map((bairro) => bairro.nome))}`;
}

export const mensagemForaDaArea = (bairros: readonly BairroEntrega[]) =>
  `Entregamos apenas ${descreverAreaDeEntrega(bairros)}. Para outros bairros, escolha retirada.`;

export type DeliveryQuote = {
  fee: number;
  label: string;
  /** Dentro da área de entrega (taxa definida). */
  agreed: boolean;
  covered: boolean;
  /** Bairro com nome genérico ("Centro") e sem a cidade: precisa confirmar que é em Cabedelo. */
  needsCity: boolean;
};

/**
 * Taxa de entrega e se o endereço está na área atendida. `city` é a cidade do endereço (ex.: do Google Maps);
 * se vier junto do bairro no mesmo texto ("Centro, Cabedelo"), também vale.
 */
export function getDeliveryFee(neighborhood: string, city?: string, bairros: readonly BairroEntrega[] = BAIRROS_PADRAO): DeliveryQuote {
  const target = normalizeLocation(neighborhood);
  const cityText = normalizeLocation(city ?? "");
  const outside = { fee: 0, label: "Fora da área de entrega", agreed: false, covered: false, needsCity: false };

  if (!target) return outside;
  // Cidade informada e diferente de Cabedelo: fora da área, qualquer que seja o bairro.
  if (cityText && !cityText.includes(normalizeLocation(DELIVERY_CITY))) return outside;

  // O nome mais comprido vence: "Jardim Camboinha" pode ter taxa diferente de "Camboinha".
  const match = bairros
    .flatMap((bairro) => grafiasDoBairro(bairro.nome).map((nome) => ({ bairro, nome: normalizeLocation(nome) })))
    .filter(({ nome }) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(nome)}([^a-z0-9]|$)`).test(target))
    .sort((a, b) => b.nome.length - a.nome.length)[0];
  if (!match) return outside;

  const hasCity = cityText.includes("cabedelo") || target.includes("cabedelo");
  if (NEEDS_CITY.has(match.nome) && !hasCity) return { ...outside, needsCity: true };
  return { fee: match.bairro.taxa, label: match.bairro.nome, agreed: true, covered: true, needsCity: false };
}
