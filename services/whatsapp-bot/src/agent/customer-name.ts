// Nome do cliente a partir do perfil do WhatsApp, para não precisar perguntar.
// Só vale o que parece nome de gente: apelido só de emoji, telefone, loja ou frase não serve (aí o bot pergunta).

import { stripAccents } from "./name-matching.js";

const NOT_A_PERSON = /\b(loja|store|shop|delivery|oficial|ltda|mei|salgad\w*|doces?|doceria|confeitaria|bolos?|lanches?|restaurante|pizzaria|mercad\w*|variedades|modas?|studio|salao|barbearia|oficina|servicos?|vendas?|atendimento|suporte|clinica|consultorio|imoveis|empresa|grupo|igreja|escola|deus|jesus|senhor|gratidao|fe|amor|vida|familia|mae|pai|status|whatsapp|disponivel|ocupad[oa]|cliente|usuario|user|eu|mim)\b/;

export function nameFromProfile(profile: string | null | undefined) {
  if (!profile || /\d{3,}|https?:|www\.|@/i.test(profile)) return null;
  const name = profile
    .normalize("NFKC") // letras "enfeitadas" viram letras comuns
    .replace(/[^\p{L}\p{M}'’\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-'’\s]+|[-'’\s]+$/g, "");
  const words = name.split(" ").filter(Boolean);
  if (!words.length || words.length > 6 || name.length > 60) return null;
  // Só alfabeto latino, com pelo menos uma palavra de 3 letras ("Bia", "Ana").
  if (!/^[\p{Script=Latin}\p{M}'’\s-]+$/u.test(name) || !words.some((word) => word.length >= 3)) return null;
  if (NOT_A_PERSON.test(stripAccents(name).toLowerCase())) return null;
  return words
    .map((word) => (word === word.toUpperCase() || word === word.toLowerCase()
      ? /^(da|de|do|das|dos|e)$/i.test(word) ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
      : word))
    .join(" ");
}
