"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { usePainel } from "@/components/painel/painel-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { validarBairros, type BairroEntrega } from "@/lib/delivery";

const escreverPreco = (taxa: number) => taxa.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "5", "5,50" ou "R$ 5.50". Vazio ou texto = null. */
const lerPreco = (texto: string) => {
  const limpo = texto.replace(/r\$|\s/gi, "").replace(",", ".");
  return /^\d{1,3}(\.\d{1,2})?$/.test(limpo) ? Number(limpo) : null;
};

export function BairrosEntrega() {
  const { configuracoes, salvarConfiguracoes, confirmar } = usePainel();
  const [nome, setNome] = useState("");
  const [preco, setPreco] = useState("");
  const [salvando, setSalvando] = useState(false);
  const bairros = configuracoes.deliveryAreas;

  const salvar = async (lista: BairroEntrega[], aviso: string) => {
    const conferida = validarBairros(lista);
    if ("erro" in conferida) {
      toast.error(conferida.erro);
      return false;
    }
    setSalvando(true);
    const salvou = await salvarConfiguracoes({ deliveryAreas: conferida.bairros }, aviso);
    setSalvando(false);
    return salvou;
  };

  const adicionar = async () => {
    const taxa = lerPreco(preco);
    if (nome.trim().length < 2) return void toast.error("Escreva o nome do bairro.");
    if (taxa === null) return void toast.error("Escreva o preço da entrega. Exemplo: 5,00. Para grátis, use 0.");
    if (await salvar([...bairros, { nome, taxa }], `${nome.trim()} entrou na lista.`)) {
      setNome("");
      setPreco("");
    }
  };

  const tirar = async (bairro: BairroEntrega) => {
    const ok = await confirmar({
      titulo: `Parar de entregar em ${bairro.nome}?`,
      descricao: "O site e o bot passam a oferecer só retirada para esse bairro. Pedidos já feitos não mudam.",
      acao: "Tirar da lista",
      perigo: true,
    });
    if (ok) await salvar(bairros.filter((item) => item.nome !== bairro.nome), `${bairro.nome} saiu da lista.`);
  };

  return (
    <div className="max-w-xl">
      <ul className="divide-y">
        {bairros.map((bairro) => (
          <li key={bairro.nome} className="flex min-h-13 items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1 text-sm font-semibold break-words text-ink">{bairro.nome}</span>
            {bairro.taxa === 0 ? <span className="text-sm font-semibold text-open">Grátis</span> : null}
            <Preco
              key={bairro.taxa}
              bairro={bairro}
              desligado={salvando}
              aoMudar={(taxa) => salvar(bairros.map((item) => (item.nome === bairro.nome ? { ...item, taxa } : item)), `Entrega em ${bairro.nome}: ${taxa === 0 ? "grátis" : `R$ ${escreverPreco(taxa)}`}.`)}
            />
            <Button type="button" variant="ghost" size="icon-compact" className="text-muted-foreground" aria-label={`Tirar ${bairro.nome}`} disabled={salvando} onClick={() => void tirar(bairro)}>
              <Trash2 aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex flex-wrap items-end gap-2 border-t pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          void adicionar();
        }}
      >
        <label className="min-w-0 flex-1 basis-44 text-sm font-semibold text-ink">
          Novo bairro
          <Input value={nome} maxLength={60} onChange={(event) => setNome(event.target.value)} className="mt-1 h-11 bg-white md:h-9" />
        </label>
        <label className="w-28 text-sm font-semibold text-ink">
          Preço (R$)
          <Input value={preco} inputMode="decimal" placeholder="5,00" onChange={(event) => setPreco(event.target.value)} className="mt-1 h-11 bg-white text-right tabular-nums md:h-9" />
        </label>
        <Button type="submit" variant="outline" size="compact" disabled={salvando}>
          <Plus aria-hidden="true" /> Adicionar
        </Button>
      </form>
    </div>
  );
}

/** Salva ao sair do campo ou com Enter. Valor que não dá para ler volta ao que estava. */
function Preco({ bairro, desligado, aoMudar }: { bairro: BairroEntrega; desligado: boolean; aoMudar: (taxa: number) => Promise<boolean> }) {
  const salvo = escreverPreco(bairro.taxa);
  const [texto, setTexto] = useState(salvo);
  const confirmarPreco = async () => {
    const taxa = lerPreco(texto);
    if (taxa === null) {
      toast.error(`Preço inválido para ${bairro.nome}. Exemplo: 5,00.`);
      setTexto(salvo);
      return;
    }
    if (taxa === bairro.taxa) return setTexto(salvo);
    if (!(await aoMudar(taxa))) setTexto(salvo);
  };
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      R$
      <Input
        aria-label={`Preço da entrega em ${bairro.nome}, em reais`}
        inputMode="decimal"
        value={texto}
        readOnly={desligado}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setTexto(event.target.value)}
        onBlur={() => void confirmarPreco()}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className="h-11 w-20 bg-white text-right font-semibold text-ink tabular-nums md:h-9"
      />
    </span>
  );
}
