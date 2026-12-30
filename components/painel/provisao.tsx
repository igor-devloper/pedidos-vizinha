"use client";

import { AlertTriangle } from "lucide-react";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Bloco, Campo, Etiqueta } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatarReais } from "@/lib/painel/formato";
import type { TipoChave } from "@/lib/provisao/chave";
import type { SituacaoProvisao } from "@/lib/provisao/config";

const ROTA = "/api/manhia/provisoes/envio";

const TIPOS: Record<TipoChave, { nome: string; exemplo: string }> = {
  CPF: { nome: "CPF", exemplo: "000.000.000-00" },
  CNPJ: { nome: "CNPJ", exemplo: "00.000.000/0000-00" },
  EMAIL: { nome: "E-mail", exemplo: "nome@email.com" },
  PHONE: { nome: "Celular", exemplo: "(83) 90000-0000" },
  PIX_CODE: { nome: "Chave aleatória", exemplo: "00000000-0000-0000-0000-000000000000" },
};

const STATUS: Record<string, { nome: string; cor: string }> = {
  ENVIANDO: { nome: "Enviando", cor: "bg-[#fff0c2] text-[#5c3d00]" },
  PROCESSANDO: { nome: "A caminho", cor: "bg-[#fff0c2] text-[#5c3d00]" },
  VERIFICAR: { nome: "Conferir", cor: "bg-closed-soft text-closed" },
  CONCLUIDO: { nome: "Enviado", cor: "bg-open-soft text-open" },
  FALHOU: { nome: "Não saiu", cor: "bg-closed-soft text-closed" },
  BLOQUEADO: { nome: "Não saiu", cor: "bg-closed-soft text-closed" },
};

const ORIGEM: Record<string, string> = { AUTOMATICO: "Automático", PAINEL: "Pelo painel", TESTE: "Teste", MANUAL: "Transferido por você" };

const quando = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

type Pedido = { titulo: string; descricao: string; botao: string; corpo: Record<string, unknown>; aviso: string };

export function Provisao() {
  const { pedidos, recarregarPedidos, confirmar } = usePainel();
  const [situacao, setSituacao] = useState<SituacaoProvisao | null>(null);
  const [erro, setErro] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [comSenha, setComSenha] = useState<Pedido | null>(null);
  const [configurando, setConfigurando] = useState(false);
  const pendente = pedidos.reduce((soma, pedido) => soma + pedido.provisao.pendente, 0);
  const emAberto = situacao?.emAberto ?? false;

  const carregar = useCallback(
    () =>
      api<SituacaoProvisao>(ROTA, "GET").then(
        (nova) => {
          setSituacao(nova);
          setErro(false);
        },
        () => setErro(true),
      ),
    [],
  );

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Só pergunta de novo enquanto há um Pix no caminho.
  useEffect(() => {
    if (!emAberto) return;
    const relogio = setInterval(() => void Promise.all([carregar(), recarregarPedidos()]), 20_000);
    return () => clearInterval(relogio);
  }, [emAberto, carregar, recarregarPedidos]);

  const executar = async (corpo: Record<string, unknown>, aviso: string) => {
    setOcupado(true);
    try {
      const nova = await api<SituacaoProvisao>(ROTA, "POST", corpo);
      setSituacao(nova);
      const envio = nova.envios[0];
      if ((corpo.acao === "testar" || corpo.acao === "enviar") && envio?.status === "FALHOU") toast.error(envio.motivo ?? "O Pix não saiu.");
      else if (envio?.status === "VERIFICAR") toast.error("Não deu para saber se o Pix saiu. Confira o extrato.");
      else toast.success(aviso);
      await recarregarPedidos();
      return true;
    } catch (falha) {
      toast.error(mensagemDeErro(falha));
      void carregar();
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const jaTransferi = async () => {
    const sim = await confirmar({
      titulo: `Marcar ${formatarReais(pendente)} como transferidos?`,
      descricao: "Isso só registra que você já fez a transferência. O valor volta a contar do zero.",
      acao: "Já transferi",
    });
    if (!sim) return;
    setOcupado(true);
    try {
      await api("/api/manhia/provisoes", "POST");
      await Promise.all([recarregarPedidos(), carregar()]);
      toast.success("Transferência registrada.");
    } catch (falha) {
      toast.error(mensagemDeErro(falha));
    } finally {
      setOcupado(false);
    }
  };

  const conferir = situacao?.envios.find((envio) => envio.status === "VERIFICAR");
  const pronta = Boolean(situacao?.chave && !situacao.falta.senha && !situacao.falta.mercadoPago);

  return (
    <Bloco titulo="Provisão de 10%" descricao="10% de cada pagamento, sem a taxa, até sair daqui. Pedido cancelado não conta.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xl font-extrabold text-ink tabular-nums">{formatarReais(pendente)}</p>
        <div className="flex flex-wrap gap-2">
          {pronta && situacao?.testada ? (
            <Button
              variant="outline"
              size="compact"
              disabled={ocupado || emAberto || pendente < 1}
              onClick={() =>
                setComSenha({
                  titulo: `Enviar ${formatarReais(pendente)} agora?`,
                  descricao: `Pix da conta do Mercado Pago para a chave ${situacao.chave}. Depois de enviado, não dá para desfazer.`,
                  botao: "Enviar Pix",
                  corpo: { acao: "enviar" },
                  aviso: "Pix enviado. Aguarde a confirmação.",
                })
              }
            >
              Enviar agora
            </Button>
          ) : null}
          <Button variant="outline" size="compact" disabled={ocupado || pendente <= 0} onClick={() => void jaTransferi()}>
            Já transferi
          </Button>
        </div>
      </div>

      {conferir ? (
        <div role="alert" className="mt-4 rounded-lg bg-closed-soft px-4 py-3 text-sm text-closed">
          <p className="flex items-center gap-2 font-bold">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />O Pix de {formatarReais(conferir.valor)} saiu?
          </p>
          <p className="mt-1">
            {conferir.motivo} Abra o extrato do Mercado Pago e procure o Pix para a chave {conferir.chave}. Nenhum outro Pix sai antes da sua resposta.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[true, false].map((saiu) => (
              <Button
                key={String(saiu)}
                variant="outline"
                size="compact"
                disabled={ocupado}
                onClick={() =>
                  setComSenha({
                    titulo: saiu ? "O Pix saiu da conta?" : "O Pix não saiu mesmo?",
                    descricao: saiu
                      ? "O valor fica registrado como transferido."
                      : "O valor volta para a provisão pendente e será enviado de novo. Se o Pix tiver saído, você paga duas vezes.",
                    botao: saiu ? "Sim, saiu" : "Não saiu",
                    corpo: { acao: "resolver", id: conferir.id, saiu },
                    aviso: "Conferência registrada.",
                  })
                }
              >
                {saiu ? "Saiu" : "Não saiu"}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="mt-5 border-t pt-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 id="pix-automatico" className="text-sm font-bold text-ink">
              Pix automático
            </h3>
            <p className="text-sm text-muted-foreground">
              {erro
                ? "Não deu para carregar. Atualize a página."
                : !situacao
                  ? "Carregando…"
                  : !situacao.chave
                    ? "Envia a provisão todo dia para outra conta."
                    : `${situacao.ativo ? "Envia" : "Desligado. Enviaria"} todo dia às ${situacao.horario} para ${TIPOS[situacao.tipoChave!].nome} ${situacao.chave}, até ${formatarReais(situacao.limite)} por dia.`}
            </p>
          </div>
          {situacao?.chave ? (
            <Switch
              aria-labelledby="pix-automatico"
              checked={situacao.ativo}
              disabled={ocupado || (!situacao.ativo && (!pronta || !situacao.testada))}
              onCheckedChange={(ligar) =>
                ligar
                  ? setComSenha({
                      titulo: "Ligar o Pix automático?",
                      descricao: `Todo dia às ${situacao.horario}, a provisão pendente vai para a chave ${situacao.chave}. Se já passou da hora, o de hoje sai em alguns minutos.`,
                      botao: "Ligar",
                      corpo: { acao: "ligar" },
                      aviso: "Pix automático ligado.",
                    })
                  : void executar({ acao: "desligar" }, "Pix automático desligado.")
              }
            />
          ) : null}
        </div>

        {situacao && (situacao.falta.senha || situacao.falta.mercadoPago) ? (
          <ul className="mt-3 list-disc space-y-1 rounded-lg bg-notice/40 py-2 pr-3 pl-7 text-sm text-notice-ink">
            {situacao.falta.senha ? <li>Falta criar a senha da provisão no servidor.</li> : null}
            {situacao.falta.mercadoPago ? <li>Falta a chave de segurança do Mercado Pago no servidor.</li> : null}
          </ul>
        ) : null}

        {situacao && !situacao.falta.senha ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" size="compact" disabled={ocupado} onClick={() => setConfigurando(true)}>
              {situacao.chave ? "Mudar chave, horário ou limite" : "Cadastrar chave Pix"}
            </Button>
            {pronta && !situacao.testada ? (
              <Button
                size="compact"
                disabled={ocupado || emAberto || pendente < 1}
                onClick={() =>
                  setComSenha({
                    titulo: "Enviar R$ 1,00 de teste?",
                    descricao: `Um Pix de verdade, de R$ 1,00, para a chave ${situacao.chave}. Ele já conta como parte da provisão.`,
                    botao: "Enviar R$ 1,00",
                    corpo: { acao: "testar" },
                    aviso: "Teste enviado. Confira se chegou na outra conta.",
                  })
                }
              >
                Enviar R$ 1,00 de teste
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {situacao?.envios.length ? (
        <div className="mt-5 border-t pt-4">
          <h3 className="text-sm font-bold text-ink">Últimas transferências</h3>
          <ul className="mt-1 divide-y">
            {situacao.envios.map((envio) => (
              <li key={envio.id} className="py-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-bold text-ink tabular-nums">{formatarReais(envio.valor)}</span>
                  <Etiqueta className={STATUS[envio.status]?.cor}>{STATUS[envio.status]?.nome ?? envio.status}</Etiqueta>
                </div>
                <p className="text-xs text-muted-foreground">
                  {quando.format(new Date(envio.em))} · {ORIGEM[envio.origem] ?? envio.origem}
                  {envio.chave ? ` · ${envio.chave}` : ""}
                </p>
                {envio.motivo ? <p className="text-xs text-ink">{envio.motivo}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <Dialog open={comSenha !== null} onOpenChange={(aberto) => !aberto && !ocupado && setComSenha(null)}>
        <DialogContent>
          {comSenha ? (
            <ComSenha
              titulo={comSenha.titulo}
              descricao={comSenha.descricao}
              botao={comSenha.botao}
              ocupado={ocupado}
              aoEnviar={async (senha) => {
                if (await executar({ ...comSenha.corpo, senha }, comSenha.aviso)) setComSenha(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={configurando} onOpenChange={(aberto) => !ocupado && setConfigurando(aberto)}>
        <DialogContent>
          {configurando && situacao ? (
            <Configurar
              situacao={situacao}
              ocupado={ocupado}
              aoSalvar={async (dados) => {
                if (await executar({ acao: "salvar", ...dados }, "Pix da provisão atualizado.")) setConfigurando(false);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Bloco>
  );
}

function ComSenha({
  titulo,
  descricao,
  botao,
  ocupado,
  aoEnviar,
  children,
}: {
  titulo: string;
  descricao: string;
  botao: string;
  ocupado: boolean;
  aoEnviar: (senha: string) => Promise<void>;
  children?: ReactNode;
}) {
  const [senha, setSenha] = useState("");
  const id = useId();
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ocupado) void aoEnviar(senha);
      }}
    >
      <DialogHeader>
        <DialogTitle>{titulo}</DialogTitle>
        <DialogDescription>{descricao}</DialogDescription>
      </DialogHeader>
      {children}
      <Campo rotulo="Senha da provisão" htmlFor={`${id}-senha`} ajuda="É diferente da senha do painel.">
        <Input id={`${id}-senha`} type="password" autoComplete="off" required value={senha} onChange={(event) => setSenha(event.target.value)} className="h-11 bg-white" />
      </Campo>
      <DialogFooter>
        <Button type="submit" disabled={ocupado || !senha} className="h-11">
          {ocupado ? "Aguarde…" : botao}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Configurar({
  situacao,
  ocupado,
  aoSalvar,
}: {
  situacao: SituacaoProvisao;
  ocupado: boolean;
  aoSalvar: (dados: Record<string, unknown>) => Promise<void>;
}) {
  const [tipoChave, setTipoChave] = useState<TipoChave>(situacao.tipoChave ?? "CPF");
  const [chave, setChave] = useState("");
  const [horario, setHorario] = useState(situacao.horario);
  const [limite, setLimite] = useState(String(situacao.limite).replace(".", ","));
  const id = useId();
  return (
    <ComSenha
      titulo="Pix da provisão"
      descricao="Confira a chave com calma: é para ela que o dinheiro vai. Ao trocar a chave, o envio desliga até um novo teste de R$ 1,00."
      botao="Salvar"
      ocupado={ocupado}
      aoEnviar={(senha) => aoSalvar({ tipoChave, chave, horario, limite: Number(limite.replace(",", ".")), senha })}
    >
      <Campo rotulo="Tipo da chave" htmlFor={`${id}-tipo`}>
        <Select value={tipoChave} onValueChange={(tipo) => setTipoChave(tipo as TipoChave)}>
          <SelectTrigger id={`${id}-tipo`} className="h-11 w-full bg-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(TIPOS).map(([tipo, { nome }]) => (
              <SelectItem key={tipo} value={tipo}>
                {nome}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Campo>
      <Campo rotulo="Chave Pix que recebe" htmlFor={`${id}-chave`} ajuda={situacao.chave ? `Hoje: ${situacao.chave}. Deixe vazio para não mudar.` : undefined}>
        <Input
          id={`${id}-chave`}
          required={!situacao.chave}
          autoComplete="off"
          placeholder={TIPOS[tipoChave].exemplo}
          value={chave}
          onChange={(event) => setChave(event.target.value)}
          className="h-11 bg-white"
        />
      </Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Horário" htmlFor={`${id}-horario`}>
          <Input id={`${id}-horario`} type="time" required value={horario} onChange={(event) => setHorario(event.target.value)} className="h-11 bg-white" />
        </Campo>
        <Campo rotulo="Limite por dia (R$)" htmlFor={`${id}-limite`}>
          <Input
            id={`${id}-limite`}
            inputMode="decimal"
            required
            pattern="\d+([.,]\d{1,2})?"
            value={limite}
            onChange={(event) => setLimite(event.target.value)}
            className="h-11 bg-white"
          />
        </Campo>
      </div>
    </ComSenha>
  );
}
