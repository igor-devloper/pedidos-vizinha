"use client";

import { Pencil, Plus, TicketPercent, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Bloco, Campo, Pagina, Vazio } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { CupomPainel } from "@/lib/painel/tipos";

export function Cupons() {
  const { cupons, setCupons, confirmar } = usePainel();
  const [editando, setEditando] = useState<CupomPainel | "NOVO" | null>(null);

  const guardar = (cupom: CupomPainel) =>
    setCupons((atuais) => (atuais.some((item) => item.id === cupom.id) ? atuais.map((item) => (item.id === cupom.id ? cupom : item)) : [cupom, ...atuais]));

  const alternar = async (cupom: CupomPainel) => {
    guardar({ ...cupom, ativo: !cupom.ativo });
    try {
      guardar(await api<CupomPainel>(`/api/manhia/cupons/${cupom.id}`, "PATCH", { ...cupom, ativo: !cupom.ativo }));
    } catch (erro) {
      guardar(cupom);
      toast.error(mensagemDeErro(erro));
    }
  };

  const excluir = async (cupom: CupomPainel) => {
    if (!(await confirmar({ titulo: `Excluir o cupom ${cupom.codigo}?`, descricao: "Não dá para desfazer.", acao: "Excluir cupom", perigo: true }))) return;
    try {
      await api(`/api/manhia/cupons/${cupom.id}`, "DELETE");
      setCupons((atuais) => atuais.filter((item) => item.id !== cupom.id));
      toast.success("Cupom excluído.");
    } catch (erro) {
      toast.error(mensagemDeErro(erro));
    }
  };

  return (
    <Pagina
      titulo="Cupons"
      descricao="Desconto com código, para quem divulga a loja."
      acoes={
        <Button size="compact" onClick={() => setEditando("NOVO")}>
          <Plus />
          Novo cupom
        </Button>
      }
    >
      <Bloco>
        {cupons.length === 0 ? (
          <Vazio icone={TicketPercent} titulo="Nenhum cupom">
            Crie um código para dar desconto em um produto.
          </Vazio>
        ) : (
          <ul className="divide-y">
            {cupons.map((cupom) => (
              <li key={cupom.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-bold text-ink">
                    {cupom.codigo} <span className="font-semibold text-open">{cupom.descontoPercentual}% de desconto</span>
                  </p>
                  <p className="text-muted-foreground">
                    Em {cupom.produtoNome}, divulgado por {cupom.divulgadorNome}
                    {cupom.divulgadorContato ? ` (${cupom.divulgadorContato})` : ""}
                  </p>
                </div>
                <Switch checked={cupom.ativo} onCheckedChange={() => void alternar(cupom)} aria-label={`Cupom ${cupom.codigo} valendo`} />
                <Button variant="ghost" size="icon-compact" aria-label={`Editar ${cupom.codigo}`} onClick={() => setEditando(cupom)}>
                  <Pencil />
                </Button>
                <Button variant="ghost" size="icon-compact" aria-label={`Excluir ${cupom.codigo}`} className="text-destructive hover:text-destructive" onClick={() => void excluir(cupom)}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Bloco>
      <Dialog open={editando !== null} onOpenChange={(aberto) => !aberto && setEditando(null)}>
        <DialogContent>
          {editando ? (
            <FormularioCupom
              key={editando === "NOVO" ? "novo" : editando.id}
              cupom={editando === "NOVO" ? null : editando}
              aoSalvar={(cupom) => {
                guardar(cupom);
                setEditando(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Pagina>
  );
}

function FormularioCupom({ cupom, aoSalvar }: { cupom: CupomPainel | null; aoSalvar: (cupom: CupomPainel) => void }) {
  const { produtos } = usePainel();
  const [produtoId, setProdutoId] = useState(cupom?.produtoId ?? "");
  const [salvando, setSalvando] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const dados = Object.fromEntries(new FormData(event.currentTarget));
        setSalvando(true);
        try {
          const salvo = await api<CupomPainel>(cupom ? `/api/manhia/cupons/${cupom.id}` : "/api/manhia/cupons", cupom ? "PATCH" : "POST", {
            ...dados,
            produtoId,
            ativo: cupom?.ativo ?? true,
          });
          toast.success("Cupom salvo.");
          aoSalvar(salvo);
        } catch (erro) {
          toast.error(mensagemDeErro(erro));
        } finally {
          setSalvando(false);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{cupom ? `Editar ${cupom.codigo}` : "Novo cupom"}</DialogTitle>
        <DialogDescription>O cliente digita o código na hora de fechar o pedido.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Código" htmlFor="cupom-codigo">
          <Input id="cupom-codigo" name="codigo" required minLength={3} defaultValue={cupom?.codigo} className="h-11 bg-white uppercase" />
        </Campo>
        <Campo rotulo="Desconto (%)" htmlFor="cupom-desconto">
          <Input id="cupom-desconto" name="descontoPercentual" type="number" min={1} max={100} required defaultValue={cupom?.descontoPercentual ?? 10} className="h-11 bg-white" />
        </Campo>
      </div>
      <Campo rotulo="Produto" htmlFor="cupom-produto">
        <Select value={produtoId} onValueChange={setProdutoId} required>
          <SelectTrigger id="cupom-produto" className="h-11 w-full bg-white">
            <SelectValue placeholder="Escolha o produto" />
          </SelectTrigger>
          <SelectContent>
            {produtos
              .filter((produto) => produto.ativo || produto.id === cupom?.produtoId)
              .map((produto) => (
                <SelectItem key={produto.id} value={produto.id}>
                  {produto.nome}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </Campo>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo rotulo="Quem divulga" htmlFor="cupom-divulgador">
          <Input id="cupom-divulgador" name="divulgadorNome" required defaultValue={cupom?.divulgadorNome} className="h-11 bg-white" />
        </Campo>
        <Campo rotulo="Contato (opcional)" htmlFor="cupom-contato">
          <Input id="cupom-contato" name="divulgadorContato" defaultValue={cupom?.divulgadorContato ?? ""} className="h-11 bg-white" />
        </Campo>
      </div>
      <Campo rotulo="Observação (opcional)" htmlFor="cupom-descricao">
        <Input id="cupom-descricao" name="descricao" defaultValue={cupom?.descricao ?? ""} className="h-11 bg-white" />
      </Campo>
      <DialogFooter>
        <Button type="submit" disabled={salvando || !produtoId}>
          {salvando ? "Salvando…" : "Salvar cupom"}
        </Button>
      </DialogFooter>
    </form>
  );
}
