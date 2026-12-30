"use client";

import { AlertTriangle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Bloco, Campo, Opcoes } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LinhaEstoque } from "@/lib/estoque";
import type { EstoquePainel } from "@/lib/estoque-service";
import { diaDeHoje, formatarDia } from "@/lib/painel/formato";
import { cn } from "@/lib/utils";

type Modo = "MANUAL" | "ESTOQUE";

const numero = (valor: number) => valor.toLocaleString("pt-BR");

/** O que mudou na tela e ainda não foi salvo. */
type Rascunho = { modo?: Modo; ate?: string; contagens: Record<string, string> };
const VAZIO: Rascunho = { contagens: {} };

/** Escolha entre controlar só pela marcação "tem/acabou" ou também pelo estoque contado. */
export function Estoque({ aoMudarEstoque }: { aoMudarEstoque: (semEstoque: string[]) => void }) {
  const { pedidos, catalogo, esgotados } = usePainel();
  const [dados, setDados] = useState<EstoquePainel | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho>(VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const pedido = useRef(0);
  const ateRascunho = rascunho.ate;

  const carregar = useCallback(async () => {
    const vez = ++pedido.current;
    try {
      const resposta = await api<EstoquePainel>(`/api/manhia/estoque${ateRascunho ? `?ate=${ateRascunho}` : ""}`, "GET");
      if (vez !== pedido.current) return;
      setDados(resposta);
      setErro(null);
    } catch (falha) {
      if (vez === pedido.current) setErro(mensagemDeErro(falha));
    }
  }, [ateRascunho]);

  // Pedido novo, pago ou pronto muda o que está livre.
  useEffect(() => {
    void carregar();
  }, [carregar, pedidos, catalogo]);

  const porEstoque = dados?.porEstoque ?? false;
  // Só o que está salvo vale para o site; a prévia com outra data não.
  useEffect(() => {
    if (dados && !ateRascunho) aoMudarEstoque(dados.porEstoque ? dados.linhas.filter((linha) => linha.livre <= 0).map((linha) => linha.nome) : []);
  }, [aoMudarEstoque, ateRascunho, dados]);

  if (!dados) {
    return (
      <Bloco titulo="Como limitar as vendas">
        <p className="text-sm text-muted-foreground" role={erro ? "alert" : "status"}>{erro ?? "Carregando o estoque…"}</p>
      </Bloco>
    );
  }

  const modo: Modo = rascunho.modo ?? (porEstoque ? "ESTOQUE" : "MANUAL");
  const ate = ateRascunho ?? dados.ate;
  const mudou = modo !== (porEstoque ? "ESTOQUE" : "MANUAL") || Boolean(ateRascunho) || Object.keys(rascunho.contagens).length > 0;
  const doCatalogo = new Set(catalogo.map((sabor) => sabor.nome));
  const linhas = dados.linhas.filter((linha) => doCatalogo.has(linha.nome) || linha.encomendas || linha.aguardando);

  const comRascunho = (linha: LinhaEstoque) => {
    const digitado = rascunho.contagens[linha.nome];
    if (digitado === undefined) return { valor: linha.tem === null ? "" : String(linha.tem), contado: linha.tem, livre: linha.livre };
    const contado = digitado === "" ? null : Number(digitado);
    // Contagem nova: o que já ficou pronto não está mais na prateleira.
    return { valor: digitado, contado, livre: (contado ?? 0) - linha.encomendas - linha.aguardando };
  };
  const semContagem = linhas.filter((linha) => comRascunho(linha).contado === null).length;
  const passou = linhas.filter((linha) => { const atual = comRascunho(linha); return atual.contado !== null && atual.livre < 0; });

  const salvar = async () => {
    setSalvando(true);
    try {
      const resposta = await api<EstoquePainel>("/api/manhia/estoque", "PUT", {
        porEstoque: modo === "ESTOQUE",
        ate,
        contagens: modo === "ESTOQUE"
          ? Object.entries(rascunho.contagens).map(([nome, valor]) => ({ nome, quantidade: valor === "" ? null : Number(valor) }))
          : [],
      });
      pedido.current += 1;
      setDados(resposta);
      setRascunho(VAZIO);
      toast.success(resposta.porEstoque ? "Estoque salvo. O site e o WhatsApp só vendem o que está livre." : "Controle manual ligado. O estoque não limita mais.");
    } catch (falha) {
      toast.error(mensagemDeErro(falha));
    } finally {
      setSalvando(false);
    }
  };

  const cancelarAviso = async () => {
    setCancelando(true);
    try {
      const resposta = await api<EstoquePainel>("/api/manhia/estoque", "DELETE");
      pedido.current += 1;
      // Mantém a tela como está; só o aviso muda.
      setDados((atual) => (atual ? { ...atual, aviso: resposta.aviso } : resposta));
      toast.success("Envio cancelado. Ninguém mais recebe o aviso.");
    } catch (falha) {
      toast.error(mensagemDeErro(falha));
    } finally {
      setCancelando(false);
    }
  };

  return (
    <Bloco
      titulo="Como limitar as vendas"
      descricao={
        modo === "ESTOQUE"
          ? "O site e o WhatsApp vendem só até o que está livre. A chave Tem/Acabou continua valendo."
          : "Você decide na chave Tem/Acabou de cada salgado. Não há limite de quantidade."
      }
      acoes={
        <Opcoes
          rotulo="Como limitar as vendas"
          valor={modo}
          aoMudar={(valor) => setRascunho((atual) => ({ ...atual, modo: valor }))}
          opcoes={[{ valor: "MANUAL", texto: "Manual" }, { valor: "ESTOQUE", texto: "Por estoque" }]}
        />
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void salvar();
        }}
      >
        {modo === "ESTOQUE" ? (
          <>
            <Campo
              rotulo="Este estoque atende as encomendas até"
              htmlFor="estoque-ate"
              ajuda={`Encomendas já feitas para depois de ${formatarDia(ate, true)} aparecem como “para depois” e não descontam. Toda venda nova desconta, para qualquer dia.`}
            >
              <Input
                id="estoque-ate"
                type="date"
                required
                value={ate}
                onChange={(event) => event.target.value && setRascunho((atual) => ({ ...atual, ate: event.target.value }))}
                className="h-11 w-44 bg-white font-semibold md:h-9"
              />
            </Campo>
            {ate < diaDeHoje() ? <Aviso>Essa data já passou. Confira a data e conte o estoque de novo.</Aviso> : null}

            <p className="text-sm text-muted-foreground">Quando um pedido fica pronto, os salgados dele saem do “Tem agora” sozinhos. Fez mais ou contou de novo? Digite o número que tem.</p>

            <table className="w-full text-sm tabular-nums">
              <caption className="sr-only">Estoque, quanto falta fazer e quanto está livre de cada salgado</caption>
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th scope="col" className="py-2 text-left font-semibold">Salgado</th>
                  <th scope="col" className="w-24 px-2 py-2 text-left sm:w-28 font-semibold">Tem agora</th>
                  <th scope="col" className="hidden px-2 py-2 text-right font-semibold sm:table-cell">Falta fazer</th>
                  <th scope="col" className="w-14 py-2 text-right sm:w-20 font-semibold">Livre</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {linhas.map((linha) => {
                  const atual = comRascunho(linha);
                  const desligado = esgotados.includes(linha.nome);
                  return (
                    <tr key={linha.nome}>
                      <th scope="row" className="py-2 pr-2 text-left font-bold text-ink">
                        {linha.nome}
                        <span className="block text-xs font-normal text-muted-foreground sm:hidden">Falta fazer {numero(linha.encomendas)}</span>
                        {linha.aguardando ? <span className="block text-xs font-normal text-muted-foreground">{numero(linha.aguardando)} aguardando pagamento</span> : null}
                        {linha.paraDepois ? <span className="block text-xs font-normal text-muted-foreground">{numero(linha.paraDepois)} para depois</span> : null}
                        {desligado ? <span className="block text-xs font-normal text-closed">Marcado como Acabou</span> : null}
                      </th>
                      <td className="px-2 py-2">
                        <Input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={5}
                          aria-label={`Quantidade de ${linha.nome} que tem agora`}
                          placeholder="—"
                          value={atual.valor}
                          onChange={(event) => {
                            const valor = event.target.value.replace(/\D/g, "");
                            setRascunho((anterior) => ({ ...anterior, contagens: { ...anterior.contagens, [linha.nome]: valor } }));
                          }}
                          className="h-11 bg-white text-right font-semibold md:h-9"
                        />
                      </td>
                      <td className="hidden px-2 py-2 text-right sm:table-cell">{numero(linha.encomendas)}</td>
                      <td className={cn("py-2 text-right text-base font-extrabold", atual.contado === null ? "text-muted-foreground" : atual.livre > 0 ? "text-open" : "text-closed")}>
                        {atual.contado === null ? "—" : numero(atual.livre)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {passou.length ? (
              <Aviso>
                Já tem mais encomenda do que estoque: {passou.map((linha) => `${linha.nome} (faltam ${numero(-comRascunho(linha).livre)})`).join(", ")}.
              </Aviso>
            ) : null}
            {semContagem ? <Aviso>{semContagem === 1 ? "1 salgado sem quantidade fica" : `${semContagem} salgados sem quantidade ficam`} fora do site.</Aviso> : null}
          </>
        ) : null}

        {dados.aviso?.faltam ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-brand-soft px-3 py-2 text-sm text-ink">
            <span className="min-w-0 flex-1 basis-56">
              {dados.aviso.situacao === "AGUARDANDO"
                ? `Ao salvar uma nova contagem, ${dados.aviso.faltam === 1 ? "1 cliente recebe" : `${dados.aviso.faltam} clientes recebem`} no WhatsApp o aviso de que abriu vaga, um a cada 2 minutos.`
                : `Avisando os clientes que abriu vaga: ${dados.aviso.faltam === 1 ? "falta 1" : `faltam ${dados.aviso.faltam}`}. Um a cada 2 minutos.`}
            </span>
            <Button type="button" variant="outline" size="compact" disabled={cancelando} onClick={() => void cancelarAviso()}>
              {cancelando ? "Cancelando…" : "Cancelar envio"}
            </Button>
          </div>
        ) : null}

        {mudou ? (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="compact" disabled={salvando}>
              {salvando ? "Salvando…" : modo === "ESTOQUE" ? (porEstoque ? "Salvar estoque" : "Ligar controle de estoque") : "Voltar para o manual"}
            </Button>
            <Button type="button" variant="ghost" size="compact" disabled={salvando} onClick={() => setRascunho(VAZIO)}>
              Descartar
            </Button>
          </div>
        ) : null}
        {erro ? <Aviso>{erro}</Aviso> : null}
      </form>
    </Bloco>
  );
}

function Aviso({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 rounded-lg bg-[#fff0c2] px-3 py-2 text-sm text-[#5c3d00]">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
