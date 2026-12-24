"use client";

import { Banknote, Bike, EllipsisVertical, Store } from "lucide-react";
import { memo } from "react";

import { usePainel } from "@/components/painel/painel-provider";
import { PROXIMO } from "@/components/painel/pedidos/etapas";
import { Etiqueta, STATUS_PONTO } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatarDia, formatarHora, formatarReais } from "@/lib/painel/formato";
import { resumoDoItem } from "@/lib/painel/nomes";
import { ETAPAS, STATUS_LABEL, type PedidoPainel } from "@/lib/painel/tipos";
import { cn } from "@/lib/utils";

/** Cartão do quadro: horário, cliente, valor, o que fazer e o próximo passo. O resto fica no detalhe. */
export const CartaoPedido = memo(function CartaoPedido({
  pedido,
  mostrarDia,
  arrastando,
  aoArrastar,
  aoSoltar,
}: {
  pedido: PedidoPainel;
  mostrarDia: boolean;
  arrastando: boolean;
  aoArrastar: (pedido: PedidoPainel) => void;
  aoSoltar: () => void;
}) {
  const { abrirPedido, moverPedido, marcarSegundaMetade } = usePainel();
  const proximo = PROXIMO[pedido.status];

  return (
    <article
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", pedido.chave);
        aoArrastar(pedido);
      }}
      onDragEnd={aoSoltar}
      className={cn(
        "relative rounded-lg border bg-white p-3 transition-[box-shadow,opacity,border-color] duration-150 hover:border-brand-line hover:shadow-sm md:cursor-grab md:active:cursor-grabbing",
        arrastando && "opacity-40",
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 text-sm font-bold text-ink">
          <button
            type="button"
            onClick={() => abrirPedido(pedido.chave)}
            className="block w-full truncate text-left after:absolute after:inset-0 after:rounded-lg"
          >
            {pedido.hora ? `${formatarHora(pedido.hora)} · ` : ""}
            {pedido.cliente}
          </button>
        </h3>
        <span className="shrink-0 text-sm font-bold text-ink tabular-nums">{formatarReais(pedido.pagamento.total)}</span>
      </div>

      <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        {pedido.entrega ? (
          <Bike className="size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Store className="size-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">
          {mostrarDia && pedido.dia ? `${formatarDia(pedido.dia, true)} · ` : ""}
          {pedido.entrega ? `Entrega${pedido.entrega.bairro ? ` em ${pedido.entrega.bairro}` : ""}` : "Retirada"}
        </span>
      </div>

      <ul className={cn("mt-2 space-y-1.5", !proximo && "pr-8")}>
        {pedido.itens.map((item) => {
          const resumo = resumoDoItem(item);
          return (
            <li key={item.id} className="text-xs leading-snug text-ink">
              <span className="font-bold">
                {resumo.titulo} · {resumo.unidades}
              </span>
              {item.sabores.length ? (
                <span className="block text-muted-foreground">
                  {item.sabores.map((sabor) => `${sabor.quantidade} ${sabor.tipo}`).join(" · ")}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>

      {pedido.confeiteira || pedido.pagamento.saldo > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {pedido.pagamento.saldo > 0 && pedido.status !== "PENDENTE" && pedido.status !== "CANCELADO" ? (
            <Etiqueta className="bg-[#fff0c2] text-[#5c3d00]">Falta {formatarReais(pedido.pagamento.saldo)}</Etiqueta>
          ) : null}
          {pedido.confeiteira ? <Etiqueta className="bg-brand-soft text-brand-dark">Confeiteira</Etiqueta> : null}
        </div>
      ) : null}

      <div className={cn("z-10 flex items-center gap-1.5", proximo ? "relative mt-3" : "absolute right-1.5 bottom-1.5")}>
        {proximo ? (
          <Button
            size="compact"
            variant={pedido.status === "PAGO" ? "success" : "outline"}
            className="min-w-0 flex-1"
            onClick={() => void moverPedido(pedido, proximo.destino)}
          >
            <proximo.icone />
            {proximo.acao}
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-compact" variant="ghost" aria-label={`Mais opções do pedido de ${pedido.cliente}`}>
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {pedido.pagamento.segundaMetade > 0 && pedido.status !== "CANCELADO" ? (
              <>
                <DropdownMenuItem className="min-h-10 md:min-h-8" onSelect={() => void marcarSegundaMetade(pedido, true)}>
                  <Banknote aria-hidden="true" />
                  {pedido.status === "PENDENTE" ? "Cliente já pagou tudo" : "Segunda metade paga"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuLabel>Mudar para</DropdownMenuLabel>
            {ETAPAS.filter((etapa) => etapa !== pedido.status).map((etapa) => (
              <DropdownMenuItem key={etapa} className="min-h-10 md:min-h-8" onSelect={() => void moverPedido(pedido, etapa)}>
                <span className={cn("size-2 rounded-full", STATUS_PONTO[etapa])} aria-hidden="true" />
                {STATUS_LABEL[etapa]}
              </DropdownMenuItem>
            ))}
            {pedido.status === "CANCELADO" ? null : (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  className="min-h-10 md:min-h-8"
                  onSelect={() => void moverPedido(pedido, "CANCELADO")}
                >
                  Cancelar pedido
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  );
});
