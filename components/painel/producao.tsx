"use client";

import { ChefHat, Printer } from "lucide-react";
import { useMemo, useState } from "react";

import { diaInicial, diasComPedido } from "@/components/painel/dias";
import { usePainel } from "@/components/painel/painel-provider";
import { ordenarPorHorario } from "@/components/painel/pedidos/etapas";
import { Bloco, EscolherDia, Opcoes, Pagina, Vazio } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { diaDeHoje, formatarHora, nomeDoDia } from "@/lib/painel/formato";
import { montarProducao, SEM_HORARIO, STATUS_DA_PRODUCAO, type FiltroProducao, type LinhaProducao, type Producao as Dados } from "@/lib/painel/producao";
import { PREPARO_LABEL, PREPAROS } from "@/lib/sabores-catalogo";

type Visao = "TABELA" | "HORARIO";

const nomeDaHora = (hora: string) => (hora === SEM_HORARIO ? "Sem hora" : formatarHora(hora));

export function Producao() {
  const { pedidos, padrao, abrirPedido } = usePainel();
  const celular = useIsMobile();
  const hoje = diaDeHoje();
  const vivos = useMemo(
    () => pedidos.filter((pedido) => pedido.status === "PAGO" || pedido.status === "PRONTO" || pedido.status === "ENTREGUE"),
    [pedidos],
  );
  const [dia, setDia] = useState(() => diaInicial(pedidos.filter((pedido) => pedido.status === "PAGO"), hoje));
  const [filtro, setFiltro] = useState<FiltroProducao>("FAZER");
  /** null = automático: por horário no celular, tabela no computador. */
  const [visao, setVisao] = useState<Visao | null>(null);

  const producao = useMemo(() => montarProducao(pedidos, dia, filtro, padrao), [pedidos, dia, filtro, padrao]);
  const pedidosDoDia = useMemo(
    () => pedidos.filter((pedido) => pedido.dia === dia && STATUS_DA_PRODUCAO[filtro].includes(pedido.status)).sort(ordenarPorHorario),
    [pedidos, dia, filtro],
  );
  const grupos = [
    ...PREPAROS.map((preparo) => ({ nome: PREPARO_LABEL[preparo], linhas: producao.linhas.filter((linha) => linha.preparo === preparo) })),
    { nome: "Sem padrão", linhas: producao.linhas.filter((linha) => linha.preparo === null) },
  ].filter((grupo) => grupo.linhas.length);

  return (
    <Pagina
      titulo="Produção"
      descricao="Quanto fazer de cada salgado no dia e em cada horário. Só entram pedidos pagos."
      acoes={
        <Button variant="outline" size="compact" className="print:hidden" onClick={() => window.print()}>
          <Printer />
          Imprimir lista
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <EscolherDia dia={dia} aoMudar={setDia} diasComPedido={diasComPedido(vivos, hoje)} />
        <div className="flex flex-wrap gap-2">
          <Opcoes
            rotulo="Quais pedidos somar"
            valor={filtro}
            aoMudar={setFiltro}
            opcoes={[
              { valor: "FAZER", texto: "Falta fazer" },
              { valor: "TUDO", texto: "Tudo do dia" },
            ]}
          />
          <Opcoes
            rotulo="Como mostrar"
            valor={visao ?? (celular ? "HORARIO" : "TABELA")}
            aoMudar={setVisao}
            opcoes={[
              { valor: "TABELA", texto: "Tabela" },
              { valor: "HORARIO", texto: "Por horário" },
            ]}
          />
        </div>
      </div>

      {producao.total === 0 ? (
        <Bloco>
          <Vazio icone={ChefHat} titulo={filtro === "FAZER" ? "Nada para fazer neste dia" : "Nenhum pedido neste dia"}>
            {filtro === "FAZER" ? "Se já ficou tudo pronto, veja em “Tudo do dia”." : "Escolha outro dia acima."}
          </Vazio>
        </Bloco>
      ) : (
        <>
          <p className="text-lg text-ink">
            <strong className="font-extrabold">{nomeDoDia(dia, hoje)}</strong>: <strong className="font-extrabold tabular-nums">{producao.total}</strong>{" "}
            salgados em {producao.pedidos} {producao.pedidos === 1 ? "pedido" : "pedidos"}.
            {producao.aguardandoPagamento ? (
              <span className="block text-sm text-muted-foreground">
                {producao.aguardandoPagamento === 1
                  ? "1 pedido deste dia ainda não foi pago e está fora da conta."
                  : `${producao.aguardandoPagamento} pedidos deste dia ainda não foram pagos e estão fora da conta.`}
              </span>
            ) : null}
          </p>

          <div className={visao === null ? "hidden md:block print:block" : visao === "TABELA" ? "" : "hidden"}>
            <TabelaProducao producao={producao} grupos={grupos} />
          </div>
          <div className={visao === null ? "md:hidden print:hidden" : visao === "HORARIO" ? "" : "hidden"}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {producao.horas.map((hora) => (
                <Bloco key={hora} className="break-inside-avoid">
                  <h2 className="flex items-baseline justify-between gap-3">
                    <span className="text-xl font-extrabold text-ink">{nomeDaHora(hora)}</span>
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {producao.totalPorHora[hora]} salgados, {producao.pedidosPorHora[hora]}{" "}
                      {producao.pedidosPorHora[hora] === 1 ? "pedido" : "pedidos"}
                    </span>
                  </h2>
                  {grupos.map((grupo) => {
                    const linhas = grupo.linhas.filter((linha) => linha.porHora[hora]);
                    if (!linhas.length) return null;
                    return (
                      <div key={grupo.nome} className="mt-3">
                        <h3 className="text-xs font-bold text-muted-foreground">{grupo.nome}</h3>
                        <ul className="divide-y divide-border/70">
                          {linhas.map((linha) => (
                            <li key={linha.nome} className="flex items-baseline justify-between gap-3 py-1.5 text-sm text-ink">
                              {linha.nome}
                              <strong className="text-base tabular-nums">{linha.porHora[hora]}</strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </Bloco>
              ))}
            </div>
          </div>

          <Bloco titulo="De quem são" className="print:hidden">
            <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
              {pedidosDoDia.map((pedido) => (
                <li key={pedido.chave} className="border-b border-border/70">
                  <button
                    type="button"
                    onClick={() => abrirPedido(pedido.chave)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-md px-1 text-left text-sm hover:bg-accent"
                  >
                    <span className="w-12 shrink-0 font-bold text-ink">{pedido.hora ? formatarHora(pedido.hora) : "—"}</span>
                    <span className="min-w-0 flex-1 truncate">{pedido.cliente}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {pedido.itens.reduce((soma, item) => soma + item.unidades, 0)} un
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Bloco>
        </>
      )}
    </Pagina>
  );
}

function TabelaProducao({ producao, grupos }: { producao: Dados; grupos: { nome: string; linhas: LinhaProducao[] }[] }) {
  const { horas } = producao;
  const fixa = "sticky left-0 z-10 bg-white";
  return (
    <div className="overflow-hidden rounded-xl border bg-white">
      <Table className="tabular-nums">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={`${fixa} min-w-40 text-ink`}>Salgado</TableHead>
            {horas.map((hora) => (
              <TableHead key={hora} className="min-w-14 text-right font-bold text-ink">
                {nomeDaHora(hora)}
              </TableHead>
            ))}
            <TableHead className="min-w-20 text-right font-bold text-ink">Total</TableHead>
          </TableRow>
        </TableHeader>
        {grupos.map((grupo) => (
          <TableBody key={grupo.nome} className="border-b last:border-0">
            <TableRow className="bg-muted hover:bg-muted">
              <TableHead scope="rowgroup" className="sticky left-0 h-9 bg-muted font-bold text-ink">
                {grupo.nome}
              </TableHead>
              {horas.map((hora) => (
                <TableCell key={hora} className="py-1 text-right text-xs font-semibold text-muted-foreground">
                  {grupo.linhas.reduce((soma, linha) => soma + (linha.porHora[hora] ?? 0), 0) || ""}
                </TableCell>
              ))}
              <TableCell className="py-1 text-right font-bold">{grupo.linhas.reduce((soma, linha) => soma + linha.total, 0)}</TableCell>
            </TableRow>
            {grupo.linhas.map((linha) => (
              <TableRow key={linha.nome}>
                <TableHead scope="row" className={`${fixa} h-10 font-medium text-ink`}>
                  {linha.nome}
                </TableHead>
                {horas.map((hora) => (
                  <TableCell key={hora} className="py-2 text-right text-base">
                    {linha.porHora[hora] ?? <span className="text-border">·</span>}
                  </TableCell>
                ))}
                <TableCell className="py-2 text-right text-base font-extrabold text-brand-dark">{linha.total}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        ))}
        <TableFooter className="bg-white">
          <TableRow className="hover:bg-transparent">
            <TableHead scope="row" className={`${fixa} font-bold text-ink`}>
              Total do horário
            </TableHead>
            {horas.map((hora) => (
              <TableCell key={hora} className="text-right font-bold">
                {producao.totalPorHora[hora]}
              </TableCell>
            ))}
            <TableCell className="text-right text-base font-extrabold">{producao.total}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}
