"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";

import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Atalho, Bloco, Pagina } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { diaDeHoje, formatarHora, formatarReais, somarDias } from "@/lib/painel/formato";
import { STATUS_LABEL, type PedidoPainel, type StatusPainel } from "@/lib/painel/tipos";

type Periodo = { de: string; ate: string };

function presets(hoje: string): { nome: string; periodo: Periodo }[] {
  const mes = hoje.slice(0, 8);
  const fimDoMesPassado = somarDias(`${mes}01`, -1);
  const fimDoMes = somarDias(`${somarDias(`${mes}28`, 7).slice(0, 8)}01`, -1);
  return [
    { nome: "Este mês", periodo: { de: `${mes}01`, ate: fimDoMes } },
    { nome: "Mês passado", periodo: { de: `${fimDoMesPassado.slice(0, 8)}01`, ate: fimDoMesPassado } },
    { nome: "Últimos 7 dias", periodo: { de: somarDias(hoje, -6), ate: hoje } },
    { nome: "Desde o começo", periodo: { de: "", ate: "" } },
  ];
}

function somarPor<T>(itens: T[], chave: (item: T) => string, valor: (item: T) => number) {
  const mapa = new Map<string, number>();
  for (const item of itens) mapa.set(chave(item), (mapa.get(chave(item)) ?? 0) + valor(item));
  return [...mapa].map(([nome, total]) => ({ nome, total }));
}

export function Analise() {
  const { pedidos } = usePainel();
  const hoje = diaDeHoje();
  const [periodo, setPeriodo] = useState<Periodo>(() => presets(hoje)[0].periodo);

  const dados = useMemo(() => {
    const dia = (pedido: PedidoPainel) => pedido.dia ?? pedido.criadoEm.slice(0, 10);
    const noPeriodo = pedidos.filter((pedido) => (!periodo.de || dia(pedido) >= periodo.de) && (!periodo.ate || dia(pedido) <= periodo.ate));
    const pagos = noPeriodo.filter((pedido) => pedido.status !== "CANCELADO" && pedido.status !== "PENDENTE");
    const itens = pagos.flatMap((pedido) => pedido.itens);
    const soma = (lista: PedidoPainel[], valor: (pedido: PedidoPainel) => number) => lista.reduce((total, pedido) => total + valor(pedido), 0);
    const vendido = soma(pagos, (pedido) => pedido.pagamento.total);
    const maiorPrimeiro = (a: { total: number }, b: { total: number }) => b.total - a.total;
    return {
      total: noPeriodo.length,
      pagos: pagos.length,
      vendido,
      recebido: soma(pagos, (pedido) => pedido.pagamento.pago),
      aReceber: soma(pagos, (pedido) => pedido.pagamento.saldo),
      ticket: pagos.length ? vendido / pagos.length : 0,
      salgados: itens.reduce((total, item) => total + item.unidades, 0),
      porStatus: (["PENDENTE", "PAGO", "PRONTO", "ENTREGUE", "CANCELADO"] as StatusPainel[]).map((status) => ({
        nome: STATUS_LABEL[status],
        total: noPeriodo.filter((pedido) => pedido.status === status).length,
      })),
      sabores: somarPor(itens.flatMap((item) => item.sabores), (sabor) => sabor.tipo, (sabor) => sabor.quantidade).sort(maiorPrimeiro),
      produtos: somarPor(itens, (item) => item.nome, (item) => item.subtotal).sort(maiorPrimeiro).slice(0, 8),
      horarios: somarPor(pagos.filter((pedido) => pedido.hora), (pedido) => `${pedido.hora!.slice(0, 2)}:00`, () => 1).sort((a, b) => a.nome.localeCompare(b.nome)),
      pagamentos: somarPor(pagos, (pedido) => pedido.pagamento.forma, (pedido) => pedido.pagamento.total).sort(maiorPrimeiro),
    };
  }, [pedidos, periodo]);

  return (
    <Pagina titulo="Análise" descricao="Conta pelo dia da entrega ou retirada. Pedidos não pagos e cancelados ficam fora. Valores sem a taxa do Mercado Pago.">
      <div className="flex flex-wrap items-center gap-1.5">
        {presets(hoje).map((preset) => (
          <Atalho
            key={preset.nome}
            ativo={preset.periodo.de === periodo.de && preset.periodo.ate === periodo.ate}
            onClick={() => setPeriodo(preset.periodo)}
          >
            {preset.nome}
          </Atalho>
        ))}
        <Input type="date" aria-label="De" value={periodo.de} onChange={(event) => setPeriodo({ ...periodo, de: event.target.value })} className="h-10 w-40 bg-white md:h-8" />
        <span className="text-sm text-muted-foreground">até</span>
        <Input type="date" aria-label="Até" value={periodo.ate} onChange={(event) => setPeriodo({ ...periodo, ate: event.target.value })} className="h-10 w-40 bg-white md:h-8" />
      </div>

      <Bloco>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 md:grid-cols-3 xl:grid-cols-6">
          {[
            ["Vendido", formatarReais(dados.vendido)],
            ["Recebido", formatarReais(dados.recebido)],
            ["Falta receber", formatarReais(dados.aReceber)],
            ["Valor médio", formatarReais(dados.ticket)],
            ["Pedidos pagos", String(dados.pagos)],
            ["Salgados", dados.salgados.toLocaleString("pt-BR")],
          ].map(([nome, valor]) => (
            <div key={nome}>
              <dt className="text-sm text-muted-foreground">{nome}</dt>
              <dd className="text-lg font-extrabold whitespace-nowrap text-ink tabular-nums sm:text-xl">{valor}</dd>
            </div>
          ))}
        </dl>
      </Bloco>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Barras titulo="Salgados mais pedidos" linhas={dados.sabores} formatar={(valor) => `${valor.toLocaleString("pt-BR")} un`} />
        <div className="grid grid-cols-1 gap-4">
          <Barras titulo="Horários mais pedidos" linhas={dados.horarios.map((linha) => ({ ...linha, nome: formatarHora(linha.nome) }))} formatar={String} />
          <Barras titulo="Valor por produto" linhas={dados.produtos} formatar={formatarReais} />
          <Barras titulo="Forma de pagamento" linhas={dados.pagamentos} formatar={formatarReais} />
          <Barras titulo="Etapa dos pedidos" linhas={dados.porStatus} formatar={String} />
          <Provisao />
        </div>
      </div>
    </Pagina>
  );
}

function Barras({ titulo, linhas, formatar }: { titulo: string; linhas: { nome: string; total: number }[]; formatar: (valor: number) => string }) {
  const maior = Math.max(1, ...linhas.map((linha) => linha.total));
  return (
    <Bloco titulo={titulo}>
      {linhas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada neste período.</p>
      ) : (
        <dl className="space-y-3">
          {linhas.map((linha) => (
            <div key={linha.nome}>
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <dt className="min-w-0 truncate text-ink">{linha.nome}</dt>
                <dd className="shrink-0 font-bold text-ink tabular-nums">{formatar(linha.total)}</dd>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-brand" style={{ width: `${(linha.total / maior) * 100}%` }} />
              </div>
            </div>
          ))}
        </dl>
      )}
    </Bloco>
  );
}

function Provisao() {
  const { pedidos, recarregarPedidos, confirmar } = usePainel();
  const [enviando, setEnviando] = useState(false);
  const pendente = pedidos.reduce((soma, pedido) => soma + (pedido.provisao.repassadaEm ? 0 : pedido.provisao.valor), 0);
  return (
    <Bloco titulo="Provisão de 10%" descricao="Guardada de cada pagamento, sem a taxa, de todos os períodos, até você marcar que transferiu.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xl font-extrabold text-ink tabular-nums">{formatarReais(pendente)}</p>
        <Button
          variant="outline"
          size="compact"
          disabled={enviando || pendente <= 0}
          onClick={async () => {
            const sim = await confirmar({
              titulo: `Marcar ${formatarReais(pendente)} como transferidos?`,
              descricao: "Isso só registra que você já fez a transferência. O valor volta a contar do zero.",
              acao: "Já transferi",
            });
            if (!sim) return;
            setEnviando(true);
            try {
              await api("/api/manhia/provisoes", "POST");
              await recarregarPedidos();
              toast.success("Transferência registrada.");
            } catch (erro) {
              toast.error(mensagemDeErro(erro));
            } finally {
              setEnviando(false);
            }
          }}
        >
          Já transferi
        </Button>
      </div>
    </Bloco>
  );
}
