// Grade de sabores do dia: o painel marca o que acabou e o site, o bot e a validação do pedido
// usam estas mesmas funções. Sem dependências, para valer nos dois projetos.

export type FlavorSelection = { tipo: string; quantidade: number };

/** Chave de comparação: sem acento, minúscula, espaços únicos. "Pastel  de Carne" = "pastel de carne". */
export function flavorKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeUnavailableFlavors(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const name = entry.trim().replace(/\s+/g, " ");
    const key = flavorKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

export function isFlavorUnavailable(name: string, unavailable: readonly string[]) {
  if (unavailable.length === 0) return false;
  const key = flavorKey(name);
  return unavailable.some((entry) => flavorKey(entry) === key);
}

/** Só os sabores que ainda existem hoje. */
export function filterAvailableFlavors(names: readonly string[], unavailable: readonly string[]) {
  return names.filter((name) => !isFlavorUnavailable(name, unavailable));
}

/** Itens escolhidos (com quantidade) que acabaram. */
export function selectedUnavailableFlavors(selected: readonly FlavorSelection[], unavailable: readonly string[]) {
  return selected
    .filter((item) => item.quantidade > 0 && isFlavorUnavailable(item.tipo, unavailable))
    .map((item) => item.tipo);
}

/** Itens que o produto leva: os sabores sugeridos, ou os itens fixos do combo. */
export function productFlavorNames(product: { categoria?: unknown; saboresSugeridos?: string[]; comboItens?: unknown }) {
  if (String(product.categoria) === "COMBO" && Array.isArray(product.comboItens)) {
    return product.comboItens.flatMap((raw) => {
      const nome = raw && typeof raw === "object" ? (raw as { nome?: unknown }).nome : undefined;
      return typeof nome === "string" && nome.trim() ? [nome.trim()] : [];
    });
  }
  return product.saboresSugeridos ?? [];
}

/** Combo que não dá para vender hoje: algum item fixo acabou. */
export function comboMissingFlavors(
  product: { categoria?: unknown; comboItens?: unknown },
  unavailable: readonly string[],
) {
  if (String(product.categoria) !== "COMBO") return [];
  return productFlavorNames(product).filter((name) => isFlavorUnavailable(name, unavailable));
}

export function joinNames(names: readonly string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

export function flavorSoldOutMessage(names: readonly string[]) {
  return names.length === 1
    ? `${names[0]} acabou hoje. Escolha outro sabor.`
    : `${joinNames(names)} acabaram hoje. Escolha outros sabores.`;
}

/** Grade do painel: todos os sabores distintos dos produtos ativos, na ordem em que aparecem. */
export function buildFlavorGrid(
  products: ReadonlyArray<{ categoria?: unknown; saboresSugeridos?: string[]; comboItens?: unknown; precisaSelecaoDeTipos?: boolean }>,
) {
  const seen = new Map<string, string>();
  for (const product of products) {
    if (product.precisaSelecaoDeTipos === false) continue;
    for (const name of productFlavorNames(product)) {
      const key = flavorKey(name);
      if (key && !seen.has(key)) seen.set(key, name);
    }
  }
  return [...seen.values()];
}
