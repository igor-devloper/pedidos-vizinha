"use client";

import { Send, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Bloco, Campo, Pagina } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";

type Campanha = { campaignId: string; status: string; total: number; processed: number; sent: number; failed: number; previouslySent?: number };

const ROTA = "/api/manhia/mensagens";
const LIMITE = 1500;

/** Mesma mensagem para todos os clientes, com intervalo entre um envio e outro. */
export function Mensagens() {
  const { confirmar } = usePainel();
  const [clientes, setClientes] = useState<number | null>(null);
  const [mensagem, setMensagem] = useState("");
  const [intervalo, setIntervalo] = useState("15");
  const [campanha, setCampanha] = useState<Campanha | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api<{ total: number }>(ROTA, "GET").then(
      (resposta) => setClientes(resposta.total),
      (erro) => toast.error(mensagemDeErro(erro)),
    );
  }, []);

  useEffect(() => {
    if (!enviando) return;
    const avisar = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [enviando]);

  const enviar = async (event: React.FormEvent) => {
    event.preventDefault();
    const sim = await confirmar({
      titulo: `Enviar para ${clientes ?? "todos os"} clientes?`,
      descricao: "Quem já recebeu esta mesma mensagem não recebe de novo.",
      acao: "Enviar mensagem",
    });
    if (!sim) return;
    setEnviando(true);
    try {
      let atual = await api<Campanha>(ROTA, "POST", { action: "create", message: mensagem.trim(), delaySeconds: Number(intervalo) });
      if (atual.previouslySent) toast.info(`${atual.previouslySent} já tinham recebido esta mensagem e ficaram de fora.`);
      setCampanha(atual);
      while (atual.status === "RUNNING") {
        atual = await api<Campanha>(ROTA, "POST", { action: "process", campaignId: atual.campaignId });
        setCampanha(atual);
      }
      if (atual.status === "STOPPED") toast.info("Envio interrompido.");
      else toast.success(`Mensagem enviada para ${atual.sent} clientes.`);
    } catch (erro) {
      toast.error(mensagemDeErro(erro));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Pagina titulo="Mensagens" descricao="Mande um aviso para todos que já pediram, pelo WhatsApp da loja." className="max-w-3xl">
      <Bloco>
        <form onSubmit={enviar} className="space-y-4">
          <Campo rotulo="Mensagem" htmlFor="mensagem" ajuda={`${mensagem.length} de ${LIMITE} caracteres`}>
            <Textarea id="mensagem" required rows={7} maxLength={LIMITE} disabled={enviando} value={mensagem} onChange={(event) => setMensagem(event.target.value)} className="bg-white" />
          </Campo>
          <Campo rotulo="Segundos entre um envio e outro" htmlFor="intervalo" ajuda="De 10 a 60. Com mais tempo, menor o risco de o WhatsApp bloquear o número.">
            <Input id="intervalo" type="number" min={10} max={60} required disabled={enviando} value={intervalo} onChange={(event) => setIntervalo(event.target.value)} className="h-11 max-w-28 bg-white" />
          </Campo>
          {campanha ? (
            <div className="space-y-2" role="status">
              <Progress value={campanha.total ? (campanha.processed / campanha.total) * 100 : 0} />
              <p className="text-sm text-ink tabular-nums">
                {campanha.sent} de {campanha.total} enviadas{campanha.failed ? `, ${campanha.failed} falharam` : ""}.
                {enviando ? " Deixe esta tela aberta até terminar." : ""}
              </p>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={enviando || !mensagem.trim() || !clientes}>
              <Send />
              {enviando ? "Enviando…" : `Enviar para ${clientes ?? "…"} clientes`}
            </Button>
            {enviando && campanha ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void api(ROTA, "POST", { action: "stop", campaignId: campanha.campaignId }).catch((erro) => toast.error(mensagemDeErro(erro)))}
              >
                <Square />
                Parar
              </Button>
            ) : null}
          </div>
        </form>
      </Bloco>
    </Pagina>
  );
}
