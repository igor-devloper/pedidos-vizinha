"use client";

import { ClipboardList, RefreshCw, Search, Volume2, VolumeX } from "lucide-react";
import { useMemo, useState } from "react";

import { usePainel } from "@/components/painel/painel-provider";
import { CartaoPedido } from "@/components/painel/pedidos/cartao";
import { ordenarMaisRecente, ordenarPorHorario } from "@/components/painel/pedidos/etapas";
import { Atalho, Pagina, STATUS_PONTO, StatusEtiqueta, Vazio } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { diaDeHoje, formatarDia, formatarReais, nomeDoDia, somarDias } from "@/lib/painel/formato";
import { ETAPAS, STATUS_LABEL, type PedidoPainel, type StatusPainel } from "@/lib/painel/tipos";
import { cn } from "@/lib/utils";

type Etapa = (typeof ETAPAS)[number];
type Filtro = "TODOS" | "ATRASADOS" | (string & {});

const POR_COLUNA = 30;
const semAcento = (texto: string) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function combina(pedido: PedidoPainel, busca: string) {
  const termo = semAcento(busca.trim()).replace(/^#/, "");
  if (!termo) return true;
  const digitos = termo.replace(/\D/g, "");
  return (
    semAcento(pedido.cliente).includes(termo) ||
    pedido.codigo.toLowerCase().includes(termo) ||
    (digitos.length >= 4 && Boolean(pedido.telefone?.replace(/\D/g, "").includes(digitos)))
  );
}

export function QuadroPedidos() {
  const { pedidos, moverPedido, atualizarPedidos, som, ligarSom, abrirPedido } = usePainel();
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("TODOS");
  const [etapaNoCelular, setEtapaNoCelular] = useState<Etapa>("PAGO");
  const [arrastado, setArrastado] = useState<PedidoPainel | null>(null);
  const [alvo, setAlvo] = useState<Etapa | null>(null);
  const [limites, setLimites] = useState<Partial<Record<Etapa, number>>>({});
  const [verCancelados, setVerCancelados] = useState(false);
  const [atualizando, setAtualizando] = useState(false);

  const hoje = diaDeHoje();
  const abertos = useMemo(() => pedidos.filter((pedido) => pedido.status === "PAGO" || pedido.status === "PRONTO"), [pedidos]);
  const atrasados = abertos.filter((pedido) => pedido.dia && pedido.dia < hoje).length;
  const dias = useMemo(() => {
    const contagem = new Map<string, number>([[hoje, 0], [somarDias(hoje, 1), 0]]);
    for (const pedido of abertos) {
      if (pedido.dia && pedido.dia >= hoje) contagem.set(pedido.dia, (contagem.get(pedido.dia) ?? 0) + 1);
    }
    return [...contagem].sort(([a], [b]) => a.localeCompare(b)).slice(0, 7);
  }, [abertos, hoje]);

  const filtrados = useMemo(
    () =>
      pedidos.filter((pedido) => {
        if (!combina(pedido, busca)) return false;
        if (filtro === "TODOS") return true;
        if (filtro === "ATRASADOS") return Boolean(pedido.dia && pedido.dia < hoje && pedido.status !== "ENTREGUE");
        return pedido.dia === filtro;
      }),
    [pedidos, busca, filtro, hoje],
  );
  const colunas = useMemo(() => {
    const porEtapa = Object.fromEntries(ETAPAS.map((etapa) => [etapa, [] as PedidoPainel[]])) as Record<Etapa, PedidoPainel[]>;
    for (const pedido of filtrados) if (pedido.status !== "CANCELADO") porEtapa[pedido.status].push(pedido);
    for (const etapa of ETAPAS) porEtapa[etapa].sort(etapa === "ENTREGUE" ? ordenarMaisRecente : ordenarPorHorario);
    return porEtapa;
  }, [filtrados]);
  const cancelados = filtrados.filter((pedido) => pedido.status === "CANCELADO");
  const escolheuDia = filtro !== "TODOS" && filtro !== "ATRASADOS";

  return (
    <Pagina
      titulo="Pedidos"
      descricao="Arraste o pedido para mudar de etapa, ou use o botão do cartão. Toque nele para ver tudo."
      acoes={
        <>
          <Button
            variant="outline"
            size="compact"
            aria-pressed={som}
            onClick={() => ligarSom(!som)}
            title={som ? "Tocar som quando chegar pedido novo: ligado" : "Tocar som quando chegar pedido novo: desligado"}
          >
            {som ? <Volume2 /> : <VolumeX />}
            {som ? "Som ligado" : "Som desligado"}
          </Button>
          <Button
            variant="outline"
            size="compact"
            disabled={atualizando}
            onClick={async () => {
              setAtualizando(true);
              await atualizarPedidos();
              setAtualizando(false);
            }}
          >
            <RefreshCw className={cn(atualizando && "animate-spin")} />
            Atualizar
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Buscar pedido"
            placeholder="Nome, telefone ou código"
            value={busca}
            onChange={(event) => setBusca(event.target.value)}
            className="h-11 bg-white pl-9 md:h-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Atalho ativo={filtro === "TODOS"} onClick={() => setFiltro("TODOS")}>
            Todos os dias
          </Atalho>
          {atrasados ? (
            <Atalho ativo={filtro === "ATRASADOS"} quantidade={atrasados} onClick={() => setFiltro("ATRASADOS")}>
              Dias anteriores
            </Atalho>
          ) : null}
          {dias.map(([dia, quantidade]) => (
            <Atalho key={dia} ativo={filtro === dia} quantidade={quantidade} onClick={() => setFiltro(dia)}>
              {dia === hoje || dia === somarDias(hoje, 1) ? nomeDoDia(dia, hoje) : formatarDia(dia, true)}
            </Atalho>
          ))}
          <Input
            type="date"
            aria-label="Escolher outro dia"
            value={escolheuDia ? filtro : ""}
            onChange={(event) => setFiltro(event.target.value || "TODOS")}
            className="h-10 w-40 bg-white md:h-8"
          />
        </div>
      </div>

      <div className="@container">
        <div role="tablist" aria-label="Etapa" className="mb-3 grid grid-cols-4 gap-1 rounded-lg bg-muted p-1 @4xl:hidden">
          {ETAPAS.map((etapa) => (
            <button
              key={etapa}
              type="button"
              role="tab"
              aria-selected={etapaNoCelular === etapa}
              onClick={() => setEtapaNoCelular(etapa)}
              className="flex min-h-14 flex-col items-center justify-center rounded-md px-1 text-xs leading-tight font-semibold text-muted-foreground transition-colors duration-150 aria-selected:bg-white aria-selected:text-ink aria-selected:shadow-xs"
            >
              <span className="text-base font-extrabold tabular-nums">{colunas[etapa].length}</span>
              {{ PENDENTE: "A pagar", PAGO: "Preparar", PRONTO: "Prontos", ENTREGUE: "Entregues" }[etapa]}
            </button>
          ))}
        </div>

        <div className="grid gap-3 @4xl:grid-cols-4">
          {ETAPAS.map((etapa) => {
            const lista = colunas[etapa];
            const visiveis = lista.slice(0, limites[etapa] ?? POR_COLUNA);
            const recebe = arrastado && arrastado.status !== etapa;
            return (
              <section
                key={etapa}
                aria-label={STATUS_LABEL[etapa]}
                onDragOver={(event) => {
                  if (!recebe) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (alvo !== etapa) setAlvo(etapa);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAlvo(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (recebe) void moverPedido(arrastado, etapa);
                  setAlvo(null);
                  setArrastado(null);
                }}
                className={cn(
                  "min-w-0 flex-col rounded-xl bg-muted/70 p-2 outline-2 -outline-offset-2 outline-transparent transition-[background-color,outline-color] duration-150 @4xl:flex",
                  etapa === etapaNoCelular ? "flex" : "hidden",
                  recebe && "outline-dashed outline-brand-line",
                  recebe && alvo === etapa && "bg-brand-soft outline-solid outline-brand",
                )}
              >
                <h2 className="flex items-center gap-2 px-1.5 pt-1 pb-2.5 text-sm font-bold text-ink">
                  <span className={cn("size-2 shrink-0 rounded-full", STATUS_PONTO[etapa])} aria-hidden="true" />
                  <span className="truncate">{STATUS_LABEL[etapa]}</span>
                  <span className="ml-auto font-semibold text-muted-foreground tabular-nums">{lista.length}</span>
                </h2>
                <div className="flex flex-col gap-2">
                  {visiveis.map((pedido, indice) => {
                    const novoDia = !escolheuDia && pedido.dia !== visiveis[indice - 1]?.dia;
                    return (
                      <div key={pedido.chave} className="contents">
                        {novoDia ? (
                          <p className="px-1.5 pt-2 text-xs font-bold text-muted-foreground first:pt-0">
                            {pedido.dia ? nomeDoDia(pedido.dia, hoje) : "Sem data"}
                          </p>
                        ) : null}
                        <CartaoPedido
                          pedido={pedido}
                          mostrarDia={false}
                          arrastando={arrastado?.chave === pedido.chave}
                          aoArrastar={setArrastado}
                          aoSoltar={() => {
                            setArrastado(null);
                            setAlvo(null);
                          }}
                        />
                      </div>
                    );
                  })}
                  {lista.length === 0 ? (
                    <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                      {busca || filtro !== "TODOS" ? "Nenhum pedido com esse filtro." : "Nenhum pedido aqui."}
                    </p>
                  ) : null}
                  {lista.length > visiveis.length ? (
                    <Button
                      variant="ghost"
                      size="compact"
                      onClick={() => setLimites((atuais) => ({ ...atuais, [etapa]: visiveis.length + POR_COLUNA }))}
                    >
                      Ver mais {Math.min(POR_COLUNA, lista.length - visiveis.length)}
                    </Button>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {pedidos.length === 0 ? (
        <Vazio icone={ClipboardList} titulo="Nenhum pedido ainda">
          Os pedidos do site e do WhatsApp aparecem aqui sozinhos.
        </Vazio>
      ) : null}

      {cancelados.length ? (
        <div>
          <Button variant="ghost" size="compact" aria-expanded={verCancelados} onClick={() => setVerCancelados(!verCancelados)}>
            {verCancelados ? "Esconder" : "Ver"} {cancelados.length} {cancelados.length === 1 ? "cancelado" : "cancelados"}
          </Button>
          {verCancelados ? (
            <ul className="mt-2 divide-y rounded-xl border bg-white">
              {cancelados.map((pedido) => (
                <li key={pedido.chave}>
                  <button
                    type="button"
                    onClick={() => abrirPedido(pedido.chave)}
                    className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-accent"
                  >
                    <span className="min-w-0 flex-1 truncate font-semibold text-ink">{pedido.cliente}</span>
                    <span className="shrink-0 text-muted-foreground max-sm:hidden">
                      {pedido.dia ? formatarDia(pedido.dia, true) : "Sem data"}
                    </span>
                    <span className="shrink-0 tabular-nums">{formatarReais(pedido.pagamento.total)}</span>
                    <StatusEtiqueta status={pedido.status as StatusPainel} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Pagina>
  );
}
