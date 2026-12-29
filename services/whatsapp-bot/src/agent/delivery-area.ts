import { stripAccents } from "./name-matching.js";

// Mesma regra de lib/delivery.ts do site (a lista de bairros vem das Configurações do painel, por /api/internal/store-info).
// O site revalida na hora do resumo e do pedido, então esta cópia só serve para o bot recusar cedo.

export type DeliveryAreaFee = { area: string; fee: number; neighborhoods: string[] };

export type DeliveryCheck = { covered: boolean; fee: number; needsCity: boolean };

const CITY = "cabedelo";
/** Nomes que existem em várias cidades: só valem se o endereço for em Cabedelo. */
const NEEDS_CITY = new Set(["centro"]);

const normalize = (value: string) => stripAccents(value).toLowerCase().trim();
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function checkDeliveryArea(fees: DeliveryAreaFee[], neighborhood: string, city?: string): DeliveryCheck {
  const target = normalize(neighborhood);
  const cityText = normalize(city ?? "");
  const outside = { covered: false, fee: 0, needsCity: false };

  if (!target) return outside;
  if (cityText && !cityText.includes(CITY)) return outside;

  // O nome mais comprido vence: "Jardim Camboinha" pode ter taxa diferente de "Camboinha".
  const match = fees
    .flatMap((area) => area.neighborhoods.map((name) => ({ fee: area.fee, name: normalize(name) })))
    .filter(({ name }) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(name)}([^a-z0-9]|$)`).test(target))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (match) {
    const hasCity = cityText.includes(CITY) || target.includes(CITY);
    if (NEEDS_CITY.has(match.name) && !hasCity) return { ...outside, needsCity: true };
    return { covered: true, fee: match.fee, needsCity: false };
  }

  return outside;
}

/**
 * Área de entrega própria do bot (espelho da lista padrão de lib/delivery.ts, conferido por teste). Vale quando o site não responde ou
 * ainda é uma versão antiga e manda a lista de bairros de antes: a regra "só do Centro de Cabedelo até Camboinha"
 * não pode depender do deploy do site.
 */
export const LOCAL_DELIVERY_FEES: DeliveryAreaFee[] = [
  {
    area: "Centro, Santa Catarina, Ponta de Matos, Monte Castelo, Formosa, Camalaú, Vila São João, Jardim Brasília, Jardim Manguinhos e Areia Dourada",
    fee: 5,
    neighborhoods: [
      "Centro", "Santa Catarina", "Ponta de Matos", "Monte Castelo", "Formosa", "Camalaú", "Vila São João",
      "Jardim Brasília", "Jd Brasília", "Jd. Brasília", "J. Brasília",
      "Jardim Manguinhos", "Jd Manguinhos", "Jd. Manguinhos", "J. Manguinhos", "Manguinhos", "Areia Dourada",
    ],
  },
  { area: "Camboinha e Jardim Camboinha", fee: 8, neighborhoods: ["Camboinha", "Jardim Camboinha", "Jd Camboinha", "Jd. Camboinha", "J. Camboinha"] },
];

/** Lista de bairros a usar: a do site quando ele já é a versão nova (informa `deliveryArea`), senão a do bot. */
export function deliveryFeesFrom(info: { deliveryArea?: string; deliveryFees: DeliveryAreaFee[] }): DeliveryAreaFee[] {
  return info.deliveryArea ? info.deliveryFees : LOCAL_DELIVERY_FEES;
}
