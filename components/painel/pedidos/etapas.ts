import { Banknote, Check, ChefHat, CookingPot, PackageCheck, type LucideIcon } from "lucide-react";

import { ETAPAS, type PedidoPainel, type StatusPainel } from "@/lib/painel/tipos";

export const ETAPA_ICONE: Record<(typeof ETAPAS)[number], LucideIcon> = {
  PENDENTE: Banknote,
  PAGO: ChefHat,
  PRONTO: CookingPot,
  ENTREGUE: PackageCheck,
};

/** O próximo passo natural de cada etapa: vira o botão principal do cartão e do detalhe. */
export const PROXIMO: Partial<Record<StatusPainel, { destino: StatusPainel; acao: string; icone: LucideIcon }>> = {
  PENDENTE: { destino: "PAGO", acao: "Marcar pago", icone: Banknote },
  PAGO: { destino: "PRONTO", acao: "Marcar pronto", icone: Check },
  PRONTO: { destino: "ENTREGUE", acao: "Marcar entregue", icone: PackageCheck },
};

/** Entregues: o mais recente primeiro; sem data vai para o fim. */
export function ordenarMaisRecente(a: PedidoPainel, b: PedidoPainel) {
  return (
    (b.dia ?? "").localeCompare(a.dia ?? "") || (b.hora ?? "").localeCompare(a.hora ?? "") || b.criadoEm.localeCompare(a.criadoEm)
  );
}

export function ordenarPorHorario(a: PedidoPainel, b: PedidoPainel) {
  return (
    (a.dia ?? "9999").localeCompare(b.dia ?? "9999") ||
    (a.hora ?? "99").localeCompare(b.hora ?? "99") ||
    a.criadoEm.localeCompare(b.criadoEm)
  );
}
