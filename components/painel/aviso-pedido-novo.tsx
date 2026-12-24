"use client";

import { BellRing, VolumeX } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatarReais } from "@/lib/painel/formato";
import type { PedidoPainel } from "@/lib/painel/tipos";

/** Faixa que fica na tela, com o alarme tocando, até alguém ver o pedido. */
export function AvisoPedidoNovo({ pedidos, onVer, onParar }: { pedidos: PedidoPainel[]; onVer: (chave: string) => void; onParar: () => void }) {
  const [primeiro] = pedidos;
  return (
    <div
      role="alert"
      className="pointer-events-auto fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-xl flex-wrap items-center gap-3 rounded-xl bg-destructive p-4 text-white shadow-lg"
    >
      <BellRing aria-hidden className="size-7 shrink-0 motion-safe:animate-bounce" />
      <div className="min-w-0 flex-1 basis-40">
        <p className="line-clamp-2 text-lg leading-tight font-semibold">
          {pedidos.length === 1 ? `Pedido novo de ${primeiro.cliente}` : `${pedidos.length} pedidos novos`}
        </p>
        <p className="text-sm">
          {pedidos.length === 1 ? formatarReais(primeiro.pagamento.total) : `O mais recente é de ${primeiro.cliente}`}
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" size="lg" onClick={() => onVer(primeiro.chave)}>Ver pedido</Button>
        <Button variant="ghost" size="lg" className="text-white hover:bg-white/15 hover:text-white" onClick={onParar}>
          <VolumeX /> Parar
        </Button>
      </div>
    </div>
  );
}
