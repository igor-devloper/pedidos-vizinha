"use client";

import { Ban, Check, Copy, ExternalLink, MapPin, MessageCircle, Pencil, Printer, Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { usePainel } from "@/components/painel/painel-provider";
import { EditarPedido } from "@/components/painel/pedidos/editar";
import { ETAPA_ICONE, PROXIMO } from "@/components/painel/pedidos/etapas";
import { Etiqueta, StatusEtiqueta } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatarDia, formatarHora, formatarQuando, formatarReais, formatarTelefone, linkWhatsapp } from "@/lib/painel/formato";
import { resumoDoItem } from "@/lib/painel/nomes";
import { ETAPAS, type PedidoPainel } from "@/lib/painel/tipos";
import { cn } from "@/lib/utils";

/** Painel lateral com tudo do pedido. Abre de qualquer tela com `abrirPedido(chave)`. */
export function DetalhePedido() {
  const { pedidoAberto, abrirPedido } = usePainel();
  const [ultimo, setUltimo] = useState<PedidoPainel | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  // Mantém o conteúdo enquanto o painel desliza para fora.
  if (pedidoAberto && pedidoAberto !== ultimo) setUltimo(pedidoAberto);
  const pedido = pedidoAberto ?? ultimo;

  return (
    <Sheet
      open={Boolean(pedidoAberto)}
      onOpenChange={(aberto) => {
        if (aberto) return;
        abrirPedido(null);
        setEditando(null);
      }}
    >
      <SheetContent
        className="w-full gap-0 overflow-hidden bg-white p-0 data-[state=closed]:duration-200 data-[state=open]:duration-250 sm:max-w-xl"
        onInteractOutside={(event) => {
          // As sugestões de endereço do Google e os avisos ficam fora do painel, mas não são "clicar fora".
          const alvo = event.detail.originalEvent.target as Element | null;
          if (alvo?.closest?.(".pac-container, [data-sonner-toaster]")) event.preventDefault();
        }}
      >
        {pedido ? (
          editando === pedido.chave ? (
            <EditarPedido key={pedido.chave} pedido={pedido} aoSair={() => setEditando(null)} />
          ) : (
            <Conteudo pedido={pedido} aoEditar={() => setEditando(pedido.chave)} />
          )
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="border-t px-5 py-4">
      <h3 className="mb-2 text-sm font-bold text-ink">{titulo}</h3>
      {children}
    </section>
  );
}

function Linha({ nome, children, forte }: { nome: string; children: ReactNode; forte?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-1 text-sm", forte && "font-bold text-ink")}>
      <dt className={cn(!forte && "text-muted-foreground")}>{nome}</dt>
      <dd className="min-w-0 text-right font-medium text-ink tabular-nums">{children}</dd>
    </div>
  );
}

const ORIGEM = { SITE: "Site", WHATSAPP: "WhatsApp", PAINEL: "Painel" } as const;

function Conteudo({ pedido, aoEditar }: { pedido: PedidoPainel; aoEditar: () => void }) {
  const { moverPedido, marcarSegundaMetade, imprimirPedido } = usePainel();
  const { pagamento, entrega, avisos } = pedido;
  const proximo = PROXIMO[pedido.status];
  const cancelado = pedido.status === "CANCELADO";
  const podeEditar = pedido.chave.startsWith("c:") && !cancelado && !pagamento.saldoPagoEm;
  const indiceAtual = ETAPAS.findIndex((etapa) => etapa === pedido.status);

  return (
    <>
      <SheetHeader className="gap-1 px-5 pt-5 pr-14 pb-4">
        <SheetTitle className="text-xl leading-tight font-extrabold">{pedido.cliente}</SheetTitle>
        <SheetDescription asChild>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="button"
              className="inline-flex min-h-8 items-center gap-1.5 font-mono text-xs hover:text-ink"
              onClick={() => {
                void navigator.clipboard.writeText(pedido.codigo).then(() => toast.success("Código copiado."));
              }}
            >
              #{pedido.codigo}
              <Copy className="size-3.5" aria-label="Copiar código" />
            </button>
            <StatusEtiqueta status={pedido.status} />
            {pedido.confeiteira ? <Etiqueta className="bg-brand-soft text-brand-dark">Confeiteira</Etiqueta> : null}
          </div>
        </SheetDescription>
      </SheetHeader>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {cancelado ? null : (
          <div className="px-5 pb-4">
            <div role="group" aria-label="Etapa do pedido" className="grid grid-cols-4 gap-1">
              {ETAPAS.map((etapa, indice) => {
                const Icone = ETAPA_ICONE[etapa];
                return (
                  <button
                    key={etapa}
                    type="button"
                    aria-current={indice === indiceAtual ? "step" : undefined}
                    onClick={() => void moverPedido(pedido, etapa)}
                    className={cn(
                      "flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg px-1 text-center text-xs leading-tight font-semibold transition-colors duration-150",
                      indice < indiceAtual && "bg-brand-soft text-brand-dark hover:bg-brand-line/40",
                      indice === indiceAtual && "bg-brand text-white",
                      indice > indiceAtual && "bg-muted text-muted-foreground hover:bg-accent hover:text-ink",
                    )}
                  >
                    <Icone className="size-4" aria-hidden="true" />
                    {{ PENDENTE: "A pagar", PAGO: "Preparar", PRONTO: "Pronto", ENTREGUE: "Entregue" }[etapa]}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">Toque em qualquer etapa para ir ou voltar.</p>
          </div>
        )}

        <Secao titulo={entrega ? "Entrega" : "Retirada na loja"}>
          <p className="text-lg font-extrabold text-ink first-letter:uppercase">
            {pedido.dia ? formatarDia(pedido.dia) : "Sem data combinada"}
            {pedido.hora ? `, às ${formatarHora(pedido.hora)}` : ""}
          </p>
          {entrega ? (
            <div className="mt-1 space-y-1 text-sm text-ink">
              <p>
                {entrega.endereco}
                {entrega.bairro && !entrega.endereco.includes(entrega.bairro) ? `, ${entrega.bairro}` : ""}
              </p>
              {entrega.referencia ? <p className="text-muted-foreground">Referência: {entrega.referencia}</p> : null}
              <a
                href={entrega.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(entrega.endereco)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-9 items-center gap-1.5 font-semibold text-brand hover:underline"
              >
                <MapPin className="size-4" aria-hidden="true" />
                Abrir no mapa
              </a>
            </div>
          ) : null}
        </Secao>

        <Secao titulo="O que preparar">
          <ul className="space-y-4">
            {pedido.itens.map((item) => {
              const resumo = resumoDoItem(item);
              return (
                <li key={item.id}>
                  <div className="flex items-baseline justify-between gap-4 text-sm font-bold text-ink">
                    <span>
                      {resumo.titulo} <span className="font-medium text-muted-foreground">· {resumo.unidades}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">{formatarReais(item.subtotal)}</span>
                  </div>
                  {item.nomeNaVenda ? <p className="text-xs text-muted-foreground">Vendido como “{item.nomeNaVenda}”</p> : null}
                  {item.sabores.length ? (
                    <dl className="mt-1.5 divide-y divide-border/70">
                      {item.sabores.map((sabor) => (
                        <div key={sabor.tipo} className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
                          <dt className="text-ink">{sabor.tipo}</dt>
                          <dd className="font-bold text-ink tabular-nums">{sabor.quantidade}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">O cliente não escolheu os sabores.</p>
                  )}
                </li>
              );
            })}
          </ul>
          {pedido.observacoes ? (
            <p className="mt-3 rounded-lg bg-notice/40 px-3 py-2 text-sm text-notice-ink">{pedido.observacoes}</p>
          ) : null}
        </Secao>

        <Secao titulo="Pagamento">
          <dl>
            {entrega ? (
              <Linha nome="Taxa de entrega">
                {entrega.taxaCombinada ? (entrega.taxa > 0 ? formatarReais(entrega.taxa) : "Grátis") : "A combinar"}
              </Linha>
            ) : null}
            <Linha nome="Total do pedido" forte>
              {formatarReais(pagamento.total)}
            </Linha>
            {pagamento.cupom ? <Linha nome="Cupom">{pagamento.cupom}</Linha> : null}
            <Linha nome={`Pago (${pagamento.forma})`}>{formatarReais(pagamento.pago)}</Linha>
            {pagamento.pagoComTaxa - pagamento.pago >= 0.01 ? (
              <p className="text-xs text-muted-foreground">No comprovante do cliente: {formatarReais(pagamento.pagoComTaxa)}, com a taxa.</p>
            ) : null}
            {pagamento.saldo > 0 && !cancelado ? (
              <div className="mt-2 flex items-baseline justify-between gap-4 rounded-lg bg-[#fff0c2] px-3 py-2 text-sm font-bold text-[#5c3d00]">
                <dt>Falta receber</dt>
                <dd className="tabular-nums">{formatarReais(pagamento.saldo)}</dd>
              </div>
            ) : null}
          </dl>
          {pagamento.segundaMetade > 0 && !cancelado ? (
            <>
              <Button variant="outline" size="compact" className="mt-2 w-full" onClick={() => void marcarSegundaMetade(pedido, true)}>
                <Check />
                {pedido.status === "PENDENTE" ? "Cliente já pagou tudo" : "Marcar segunda metade como paga"}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                {pedido.status === "PENDENTE"
                  ? "Use quando as duas metades caíram direto na sua conta."
                  : pedido.status === "PAGO"
                    ? "Recebeu por Pix direto ou dinheiro? Marque antes de ficar pronto, senão o cliente recebe o link para pagar."
                    : "Recebeu por Pix direto ou dinheiro? Marque aqui e o link de cobrança deixa de valer."}
              </p>
            </>
          ) : null}
          {pagamento.saldoPagoEm && !cancelado ? (
            <div className="mt-2 flex min-h-9 flex-wrap items-center justify-between gap-x-4 text-sm">
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <Check className="size-4" aria-hidden="true" />
                Segunda metade paga{pagamento.saldoManual ? "" : " pelo link"}
              </span>
              {pagamento.saldoManual ? (
                <Button variant="ghost" size="compact" onClick={() => void marcarSegundaMetade(pedido, false)}>
                  Desmarcar
                </Button>
              ) : null}
            </div>
          ) : null}
        </Secao>

        <Secao titulo="Contato e avisos">
          <dl>
            {pedido.telefone ? <Linha nome="Telefone">{formatarTelefone(pedido.telefone)}</Linha> : null}
            {pedido.email ? (
              <Linha nome="E-mail">
                <span className="break-all">{pedido.email}</span>
              </Linha>
            ) : null}
            <Linha nome="Pedido feito em">
              {formatarQuando(pedido.criadoEm)} pelo {ORIGEM[pedido.origem]}
            </Linha>
            <Linha nome="Cliente avisado da confirmação">{avisos.cliente ? formatarQuando(avisos.cliente) : "Ainda não"}</Linha>
            {pedido.status === "PRONTO" || pedido.status === "ENTREGUE" ? (
              <Linha nome="Cliente avisado que está pronto">{avisos.pronto ? formatarQuando(avisos.pronto) : "Ainda não"}</Linha>
            ) : null}
            {entrega ? <Linha nome="Motoboy avisado">{avisos.motoboy ? formatarQuando(avisos.motoboy) : "Ainda não"}</Linha> : null}
            <Linha nome="Impresso">{avisos.impresso ? formatarQuando(avisos.impresso) : "Ainda não"}</Linha>
          </dl>
        </Secao>
      </div>

      <div className="flex flex-wrap gap-2 border-t bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {proximo ? (
          <Button
            variant={pedido.status === "PAGO" ? "success" : "default"}
            className="h-12 w-full text-base"
            onClick={() => void moverPedido(pedido, proximo.destino)}
          >
            <proximo.icone />
            {proximo.acao}
          </Button>
        ) : cancelado ? (
          <Button variant="outline" className="h-12 w-full text-base" onClick={() => void moverPedido(pedido, pagamento.pago > 0 ? "PAGO" : "PENDENTE")}>
            <Undo2 />
            Reabrir pedido
          </Button>
        ) : null}
        {pedido.telefone ? (
          <Button asChild variant="outline" size="compact" className="flex-1">
            <a href={linkWhatsapp(pedido.telefone)} target="_blank" rel="noreferrer">
              <MessageCircle />
              Conversar
            </a>
          </Button>
        ) : null}
        <Button variant="outline" size="compact" className="flex-1" onClick={() => void imprimirPedido(pedido)}>
          <Printer />
          Imprimir
        </Button>
        {podeEditar ? (
          <Button variant="outline" size="compact" className="flex-1" onClick={aoEditar}>
            <Pencil />
            Editar
          </Button>
        ) : pedido.chave.startsWith("s:") ? (
          <Button asChild variant="outline" size="compact" className="flex-1">
            <a href={`/manhia/pedidos/${pedido.id}/imprimir`} target="_blank" rel="noreferrer">
              <ExternalLink />
              Ver recibo
            </a>
          </Button>
        ) : null}
        {cancelado ? null : (
          <Button
            variant="ghost"
            size="compact"
            className="flex-1 text-destructive hover:bg-closed-soft hover:text-destructive"
            onClick={() => void moverPedido(pedido, "CANCELADO")}
          >
            <Ban />
            Cancelar
          </Button>
        )}
      </div>
    </>
  );
}
