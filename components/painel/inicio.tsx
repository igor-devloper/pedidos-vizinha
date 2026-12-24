"use client";

import { ArrowRight, Banknote, CircleCheck, Clock3, Cookie } from "lucide-react";
import Link from "next/link";
import { useMemo, type ReactNode } from "react";

import { ManhiaWhatsappStatus } from "@/components/manhia-whatsapp-status";
import { usePainel } from "@/components/painel/painel-provider";
import { ordenarPorHorario } from "@/components/painel/pedidos/etapas";
import { Bloco, Pagina, Vazio } from "@/components/painel/ui";
import { diaDeHoje, formatarDia, formatarHora, formatarReais, nomeDoDia } from "@/lib/painel/formato";
import { resumoDoItem } from "@/lib/painel/nomes";
import { montarProducao } from "@/lib/painel/producao";
import type { PedidoPainel } from "@/lib/painel/tipos";

const unidades = (pedidos: PedidoPainel[]) =>
  pedidos.reduce((soma, pedido) => soma + pedido.itens.reduce((total, item) => total + item.unidades, 0), 0);

export function Inicio() {
  const { pedidos, padrao, esgotados, abrirPedido } = usePainel();
  const hoje = diaDeHoje();
  const semEstoque = padrao.lista(esgotados).length;

  const { proximos, dias, pendentes, atrasados } = useMemo(() => {
    const aFazer = pedidos.filter((pedido) => pedido.status === "PAGO" || pedido.status === "PRONTO").sort(ordenarPorHorario);
    const futuros = aFazer.filter((pedido) => pedido.dia && pedido.dia >= hoje);
    const porDia = new Map<string, PedidoPainel[]>([[hoje, []]]);
    for (const pedido of futuros) porDia.set(pedido.dia!, [...(porDia.get(pedido.dia!) ?? []), pedido]);
    return {
      proximos: futuros.slice(0, 8),
      dias: [...porDia].slice(0, 6),
      pendentes: pedidos.filter((pedido) => pedido.status === "PENDENTE"),
      atrasados: aFazer.filter((pedido) => pedido.dia && pedido.dia < hoje),
    };
  }, [pedidos, hoje]);

  const diaPrincipal = proximos[0]?.dia ?? hoje;
  const producao = useMemo(() => montarProducao(pedidos, diaPrincipal, "FAZER", padrao), [pedidos, diaPrincipal, padrao]);

  return (
    <Pagina titulo={`${nomeDoDia(hoje, hoje)}, ${formatarDia(hoje)}`}>
      <ManhiaWhatsappStatus />

      {pendentes.length || atrasados.length || semEstoque ? (
        <ul className="flex flex-wrap gap-2">
          {atrasados.length ? (
            <Aviso href="/manhia/pedidos" icone={<Clock3 />}>
              {atrasados.length} de dias anteriores sem marcar como entregue
            </Aviso>
          ) : null}
          {pendentes.length ? (
            <Aviso href="/manhia/pedidos" icone={<Banknote />}>
              {pendentes.length} aguardando pagamento, {formatarReais(pendentes.reduce((soma, item) => soma + item.pagamento.cobrado, 0))}
            </Aviso>
          ) : null}
          {semEstoque ? (
            <Aviso href="/manhia/sabores" icone={<Cookie />}>
              {semEstoque} {semEstoque === 1 ? "salgado marcado" : "salgados marcados"} como esgotado
            </Aviso>
          ) : null}
        </ul>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-1 gap-4">
          <Bloco titulo="Próximos dias">
            <ul className="divide-y">
              {dias.map(([dia, lista]) => {
                const entregas = lista.filter((pedido) => pedido.entrega).length;
                return (
                  <li key={dia} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 first:pt-0 last:pb-0">
                    <span className="text-base font-bold text-ink">{nomeDoDia(dia, hoje)}</span>
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {lista.length ? (
                        <>
                          <strong className="text-ink">{lista.length}</strong> {lista.length === 1 ? "pedido" : "pedidos"},{" "}
                          <strong className="text-ink">{unidades(lista)}</strong> salgados, <strong className="text-ink">{entregas}</strong>{" "}
                          {entregas === 1 ? "entrega" : "entregas"}
                        </>
                      ) : (
                        "Nenhum pedido"
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Bloco>

          <Bloco titulo="Próximos pedidos" acoes={<VerTudo href="/manhia/pedidos">Ver pedidos</VerTudo>}>
            {proximos.length === 0 ? (
              <Vazio icone={CircleCheck} titulo="Tudo em dia">
                Nenhum pedido pago esperando para ser feito.
              </Vazio>
            ) : (
              <ul className="-mx-2">
                {proximos.map((pedido) => (
                  <li key={pedido.chave}>
                    <button
                      type="button"
                      onClick={() => abrirPedido(pedido.chave)}
                      className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors duration-150 hover:bg-accent"
                    >
                      <span className="w-24 shrink-0 font-bold text-ink">
                        {pedido.dia === hoje ? "" : `${formatarDia(pedido.dia!, true).split(", ")[1]} · `}
                        {pedido.hora ? formatarHora(pedido.hora) : ""}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink">{pedido.cliente}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {pedido.itens
                            .map((item) => {
                              const resumo = resumoDoItem(item);
                              return `${resumo.titulo}, ${resumo.unidades}`;
                            })
                            .join(" + ")}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{pedido.entrega ? "Entrega" : "Retirada"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        </div>

        <Bloco titulo={`Para fazer: ${nomeDoDia(diaPrincipal, hoje).toLowerCase()}`} acoes={<VerTudo href="/manhia/producao">Ver por horário</VerTudo>}>
          {producao.total === 0 ? (
            <Vazio icone={Cookie} titulo="Nada para fazer" />
          ) : (
            <dl className="divide-y">
              {producao.linhas.map((linha) => (
                <div key={linha.nome} className="flex items-baseline justify-between gap-4 py-2 text-sm">
                  <dt className="text-ink">{linha.nome}</dt>
                  <dd className="text-base font-extrabold text-ink tabular-nums">{linha.total}</dd>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-4 pt-3 text-sm font-bold text-ink">
                <dt>Total</dt>
                <dd className="text-lg font-extrabold tabular-nums">{producao.total}</dd>
              </div>
            </dl>
          )}
        </Bloco>
      </div>
    </Pagina>
  );
}

function VerTudo({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-brand hover:underline">
      {children}
      <ArrowRight className="size-4" aria-hidden="true" />
    </Link>
  );
}

function Aviso({ href, icone, children }: { href: string; icone: ReactNode; children: ReactNode }) {
  return (
    <li>
      <Link
        href={href}
        className="flex min-h-11 items-center gap-2 rounded-lg bg-[#fff0c2] px-3 py-2 text-sm font-semibold text-[#5c3d00] transition-colors duration-150 hover:bg-[#ffe7a0] md:min-h-9 [&_svg]:size-4 [&_svg]:shrink-0"
      >
        {icone}
        {children}
      </Link>
    </li>
  );
}
