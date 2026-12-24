"use client";

import { Bike, MapPin, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { diaInicial, diasComPedido } from "@/components/painel/dias";
import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Bloco, Campo, EscolherDia, Etiqueta, Pagina, StatusEtiqueta, Vazio } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { entregasDoDia, montarMensagensDaRota, podeIrParaRota } from "@/lib/painel/entregas";
import { diaDeHoje, formatarDia, formatarHora, formatarQuando, formatarReais, formatarTelefone, nomeDoDia } from "@/lib/painel/formato";
import { resumoDoItem } from "@/lib/painel/nomes";
import type { RotaPainel } from "@/lib/painel/tipos";

export function Entregas() {
  const { pedidos, configuracoes, rotas, setRotas, abrirPedido, atualizarPedidos, salvarConfiguracoes, confirmar } = usePainel();
  const hoje = diaDeHoje();
  const comEntrega = useMemo(() => pedidos.filter((pedido) => pedido.entrega && pedido.status !== "CANCELADO"), [pedidos]);
  const [dia, setDia] = useState(() => diaInicial(comEntrega.filter(podeIrParaRota), hoje));
  const [desmarcados, setDesmarcados] = useState<ReadonlySet<string>>(new Set());
  const [telefone, setTelefone] = useState(() =>
    configuracoes.motorcycleCourierPhone ? formatarTelefone(configuracoes.motorcycleCourierPhone) : "",
  );
  const [guardar, setGuardar] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const entregas = useMemo(() => entregasDoDia(pedidos, dia), [pedidos, dia]);
  const enviaveis = entregas.filter(podeIrParaRota);
  const escolhidas = enviaveis.filter((pedido) => !desmarcados.has(pedido.chave));
  const mensagens = useMemo(() => montarMensagensDaRota(escolhidas, dia), [escolhidas, dia]);
  const semPagamento = entregas.filter((pedido) => pedido.status === "PENDENTE").length;
  const rotasDoDia = rotas.filter((rota) => rota.dia === dia);
  const digitos = telefone.replace(/\D/g, "");
  const telefoneSalvo = (configuracoes.motorcycleCourierPhone ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  const telefoneMudou = digitos.replace(/^55(?=\d{10,11}$)/, "") !== telefoneSalvo;

  const alternar = (chave: string) =>
    setDesmarcados((atuais) => {
      const novos = new Set(atuais);
      if (!novos.delete(chave)) novos.add(chave);
      return novos;
    });

  const enviar = async (event: React.FormEvent) => {
    event.preventDefault();
    if (rotasDoDia.length) {
      const sim = await confirmar({
        titulo: "Enviar de novo?",
        descricao: `A lista de ${formatarDia(dia)} já foi enviada em ${formatarQuando(rotasDoDia[0].criadaEm)}.`,
        acao: "Enviar de novo",
      });
      if (!sim) return;
    }
    setEnviando(true);
    try {
      const resposta = await api<{ entregas: number; rotas: RotaPainel[] }>("/api/manhia/entregas", "POST", {
        dia,
        telefone,
        pedidos: escolhidas.map((pedido) => pedido.id),
        salvarTelefone: guardar && telefoneMudou,
      });
      setRotas(resposta.rotas);
      toast.success(`${resposta.entregas} ${resposta.entregas === 1 ? "entrega enviada" : "entregas enviadas"} para o motoboy.`);
      if (guardar && telefoneMudou) await salvarConfiguracoes({ motorcycleCourierPhone: telefone }, "Número do motoboy salvo.");
      void atualizarPedidos();
    } catch (erro) {
      toast.error(mensagemDeErro(erro));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Pagina titulo="Entregas" descricao="Escolha o dia e mande a lista inteira para o WhatsApp do motoboy, em ordem de horário.">
      <EscolherDia
        dia={dia}
        aoMudar={(novo) => {
          setDia(novo);
          setDesmarcados(new Set());
        }}
        diasComPedido={diasComPedido(comEntrega, hoje)}
      />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Bloco
          titulo={`${nomeDoDia(dia, hoje)}: ${entregas.length} ${entregas.length === 1 ? "entrega" : "entregas"}`}
          descricao={
            semPagamento
              ? `${semPagamento} ainda sem pagamento ${semPagamento === 1 ? "não vai" : "não vão"} para o motoboy.`
              : undefined
          }
        >
          {entregas.length === 0 ? (
            <Vazio icone={Bike} titulo="Nenhuma entrega neste dia">
              Pedidos para retirar na loja não aparecem aqui.
            </Vazio>
          ) : (
            <ul className="divide-y">
              {entregas.map((pedido) => {
                const pode = podeIrParaRota(pedido);
                return (
                  <li key={pedido.chave} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                    <Checkbox
                      checked={pode && !desmarcados.has(pedido.chave)}
                      disabled={!pode}
                      onCheckedChange={() => alternar(pedido.chave)}
                      aria-label={`Incluir a entrega de ${pedido.cliente}`}
                      className="mt-0.5 size-5"
                    />
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <button
                          type="button"
                          onClick={() => abrirPedido(pedido.chave)}
                          className="text-left font-bold text-ink hover:text-brand hover:underline"
                        >
                          {pedido.hora ? formatarHora(pedido.hora) : "Sem hora"} · {pedido.cliente}
                        </button>
                        <StatusEtiqueta status={pedido.status} />
                        {pedido.pagamento.saldo > 0 && pode ? (
                          <Etiqueta className="bg-[#fff0c2] text-[#5c3d00]">Falta {formatarReais(pedido.pagamento.saldo)}</Etiqueta>
                        ) : null}
                      </div>
                      <p className="mt-0.5 flex items-start gap-1.5 text-muted-foreground">
                        <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>
                          {pedido.entrega!.endereco}
                          {pedido.entrega!.referencia ? ` (${pedido.entrega!.referencia})` : ""}
                        </span>
                      </p>
                      <p className="mt-0.5 text-muted-foreground">
                        {pedido.itens
                          .map((item) => {
                            const resumo = resumoDoItem(item);
                            return `${resumo.titulo}, ${resumo.unidades}`;
                          })
                          .join(" + ")}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Bloco>

        <Bloco titulo="Enviar para o motoboy" className="lg:sticky lg:top-18">
          <form onSubmit={enviar} className="space-y-4">
            <Campo rotulo="WhatsApp do motoboy" htmlFor="motoboy">
              <Input
                id="motoboy"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                required
                placeholder="(83) 99999-9999"
                value={telefone}
                onChange={(event) => setTelefone(event.target.value)}
                className="h-11 bg-white"
              />
            </Campo>
            {telefoneMudou && digitos.length >= 10 ? (
              <div className="flex items-center gap-2">
                <Checkbox id="guardar-motoboy" checked={guardar} onCheckedChange={(valor) => setGuardar(valor === true)} className="size-5" />
                <Label htmlFor="guardar-motoboy" className="py-1 text-sm">
                  Usar este número sempre
                </Label>
              </div>
            ) : null}
            <Button type="submit" className="h-12 w-full" disabled={enviando || escolhidas.length === 0 || digitos.length < 10}>
              <Send />
              {enviando
                ? "Enviando…"
                : escolhidas.length === enviaveis.length && enviaveis.length > 1
                  ? `Enviar todas as ${enviaveis.length} entregas`
                  : `Enviar ${escolhidas.length} ${escolhidas.length === 1 ? "entrega" : "entregas"}`}
            </Button>
            {rotasDoDia.length ? (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {rotasDoDia.map((rota) => (
                  <li key={rota.id}>
                    Enviada em {formatarQuando(rota.criadaEm)} para {formatarTelefone(rota.telefone)}, com {rota.pedidos}{" "}
                    {rota.pedidos === 1 ? "entrega" : "entregas"}.
                  </li>
                ))}
              </ul>
            ) : null}
            {mensagens.length ? (
              <details className="border-t pt-3">
                <summary className="cursor-pointer py-1 text-sm font-semibold text-brand">
                  Ver a mensagem{mensagens.length > 1 ? ` (${mensagens.length} partes)` : ""}
                </summary>
                <div className="mt-2 max-h-96 space-y-2 overflow-y-auto">
                  {mensagens.map((mensagem, indice) => (
                    <p key={indice} className="rounded-lg bg-[#e7f6df] p-3 text-xs leading-relaxed whitespace-pre-wrap text-[#14301c]">
                      {mensagem}
                    </p>
                  ))}
                </div>
              </details>
            ) : null}
          </form>
        </Bloco>
      </div>
    </Pagina>
  );
}
