import { processPaidCartOrdersSideEffects, processReadyCartOrderBalanceCharges } from "@/lib/cart-order-service";
import { rodadaDaProvisao } from "@/lib/provisao/envio";
import { processPaidPedidosSideEffects, processReadyPedidoToleranceReminders } from "@/lib/pedido-service";

const TAREFAS = {
  "avisos de pedido pago": processPaidCartOrdersSideEffects,
  "saldo de pedido pronto": processReadyCartOrderBalanceCharges,
  "avisos de pedido simples": processPaidPedidosSideEffects,
  "lembrete de retirada": processReadyPedidoToleranceReminders,
  "pix da provisão": rodadaDaProvisao,
};

let rodando: Promise<void> | null = null;

/** Refaz avisos e cobranças que falharam. Uma rodada por vez em cada processo. */
export function processarPendenciasDoPainel() {
  rodando ??= Promise.allSettled(Object.entries(TAREFAS).map(async ([nome, tarefa]) => {
    try {
      await tarefa();
    } catch (error) {
      console.error("Pendência do painel falhou", { nome, error });
    }
  })).then(() => {
    rodando = null;
  });
  return rodando;
}
