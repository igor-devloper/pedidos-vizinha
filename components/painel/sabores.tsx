"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Estoque } from "@/components/painel/estoque";
import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Bloco, Campo, Etiqueta, Opcoes, Pagina } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { flavorKey } from "@/lib/flavor-availability";
import type { ProdutoPainel } from "@/lib/painel/tipos";
import { PREPARO_LABEL, PREPAROS, type Preparo, type SaborCatalogo } from "@/lib/sabores-catalogo";

type Resposta = { catalogo: SaborCatalogo[]; produtos: ProdutoPainel[]; esgotados: string[] };

export function Sabores() {
  const { catalogo, setCatalogo, produtos, setProdutos, pedidos, esgotados, setEsgotados, padrao, recarregarPedidos, confirmar } = usePainel();
  const [editando, setEditando] = useState<SaborCatalogo | "NOVO" | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [semEstoque, setSemEstoque] = useState<string[]>([]);

  const acabou = useMemo(() => new Set(esgotados.map((nome) => flavorKey(padrao.nomeOficial(nome)))), [esgotados, padrao]);

  /** Nomes soltos em pedidos e produtos que ainda não pertencem a nenhum salgado do catálogo. */
  const semPadrao = useMemo(() => {
    const soltos = new Map<string, { nome: string; unidades: number }>();
    const somar = (nome: string, unidades: number) => {
      if (padrao.buscar(nome)) return;
      const chave = flavorKey(nome);
      const atual = soltos.get(chave) ?? { nome, unidades: 0 };
      atual.unidades += unidades;
      soltos.set(chave, atual);
    };
    for (const produto of produtos) if (produto.ativo) produto.saboresSugeridos.forEach((nome) => somar(nome, 0));
    for (const pedido of pedidos) {
      if (pedido.status === "CANCELADO") continue;
      for (const item of pedido.itens) item.sabores.forEach((sabor) => somar(sabor.tipo, sabor.quantidade));
    }
    return [...soltos.values()].sort((a, b) => b.unidades - a.unidades);
  }, [padrao, pedidos, produtos]);

  const salvarCatalogo = async (metodo: "PUT" | "POST" | "DELETE", corpo: unknown, aviso: string) => {
    setSalvando(true);
    try {
      const resposta = await api<Resposta>("/api/manhia/sabores/catalogo", metodo, corpo);
      setCatalogo(resposta.catalogo);
      setProdutos(resposta.produtos);
      setEsgotados(resposta.esgotados);
      // Os pedidos vêm do servidor já com o nome oficial.
      await recarregarPedidos();
      toast.success(aviso);
      setEditando(null);
    } catch (erro) {
      toast.error(mensagemDeErro(erro));
    } finally {
      setSalvando(false);
    }
  };

  const marcar = async (nome: string, disponivel: boolean) => {
    const antes = esgotados;
    const chave = flavorKey(nome);
    // Junta apelidos esgotados sob o nome oficial antes de mudar, para não sobrar nome antigo na lista.
    const outros = padrao.lista(antes).filter((item) => flavorKey(item) !== chave);
    const proximos = disponivel ? outros : [...outros, nome];
    setEsgotados(proximos);
    try {
      // Produto ainda com nome antigo no cadastro também precisa sair do site.
      const chaves = new Set(proximos.map(flavorKey));
      const nomesNosProdutos = produtos.flatMap((produto) =>
        produto.saboresSugeridos.filter((item) => chaves.has(flavorKey(padrao.nomeOficial(item)))),
      );
      const nomes = [...proximos, ...nomesNosProdutos];
      const resposta = await api<{ unavailableFlavors: string[] }>("/api/manhia/sabores", "PATCH", { esgotados: nomes });
      setEsgotados(resposta.unavailableFlavors);
    } catch (erro) {
      setEsgotados(antes);
      toast.error(mensagemDeErro(erro));
    }
  };

  return (
    <Pagina
      titulo="Salgados"
      descricao="Um nome só para cada salgado. É o que aparece no site, nos pedidos, na produção e no bot."
      acoes={
        <>
          {acabou.size ? (
            <Button
              variant="outline"
              size="compact"
              onClick={async () => {
                try {
                  await api("/api/manhia/sabores", "PATCH", { todos: "disponiveis" });
                  setEsgotados([]);
                  toast.success("Todos os salgados voltaram para o site.");
                } catch (erro) {
                  toast.error(mensagemDeErro(erro));
                }
              }}
            >
              Marcar que tem todos
            </Button>
          ) : null}
          <Button size="compact" onClick={() => setEditando("NOVO")}>
            <Plus />
            Novo salgado
          </Button>
        </>
      }
    >
      <Estoque aoMudarEstoque={setSemEstoque} />

      {semPadrao.length ? (
        <Bloco titulo="Nomes para juntar" descricao="Aparecem em pedidos ou produtos, mas não são nenhum salgado do catálogo. Diga qual é cada um.">
          <ul className="divide-y">
            {semPadrao.map((solto) => (
              <li key={solto.nome} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <span className="min-w-0 text-sm font-semibold text-ink">
                  {solto.nome}
                  {solto.unidades ? <span className="font-normal text-muted-foreground"> · {solto.unidades} un em pedidos</span> : null}
                </span>
                <Select
                  value=""
                  disabled={salvando}
                  onValueChange={(destino) =>
                    void salvarCatalogo("POST", { nome: solto.nome, destino }, `“${solto.nome}” agora conta como ${destino}.`)
                  }
                >
                  <SelectTrigger className="h-11 w-56 bg-white md:h-9" aria-label={`Juntar ${solto.nome} com`}>
                    <SelectValue placeholder="É o mesmo que…" />
                  </SelectTrigger>
                  <SelectContent>
                    {catalogo.map((sabor) => (
                      <SelectItem key={sabor.id} value={sabor.nome}>
                        {sabor.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
        </Bloco>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {PREPAROS.map((preparo) => (
          <Bloco key={preparo} titulo={PREPARO_LABEL[preparo]}>
            <ul className="divide-y">
              {catalogo
                .filter((sabor) => sabor.preparo === preparo)
                .map((sabor) => {
                  const tem = !acabou.has(flavorKey(sabor.nome));
                  const zerado = tem && semEstoque.includes(sabor.nome);
                  return (
                    <li key={sabor.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-ink">{sabor.nome}</p>
                        {sabor.apelidos.length ? (
                          <p className="text-xs text-muted-foreground">Também: {sabor.apelidos.join(", ")}</p>
                        ) : null}
                      </div>
                      <label className="flex min-h-11 cursor-pointer items-center gap-2 md:min-h-9">
                        <Etiqueta className={tem && !zerado ? "bg-open-soft text-open" : "bg-closed-soft text-closed"}>{zerado ? "Sem estoque" : tem ? "Tem" : "Acabou"}</Etiqueta>
                        <Switch
                          checked={tem}
                          onCheckedChange={(disponivel) => void marcar(sabor.nome, disponivel)}
                          aria-label={`${sabor.nome} disponível hoje`}
                          className="data-[state=checked]:bg-[#12894b]"
                        />
                      </label>
                      <Button variant="ghost" size="icon-compact" aria-label={`Editar ${sabor.nome}`} onClick={() => setEditando(sabor)}>
                        <Pencil />
                      </Button>
                    </li>
                  );
                })}
            </ul>
          </Bloco>
        ))}
      </div>

      <Dialog open={editando !== null} onOpenChange={(aberto) => !aberto && setEditando(null)}>
        <DialogContent>
          {editando ? (
            <FormularioSabor
              key={editando === "NOVO" ? "novo" : editando.id}
              sabor={editando === "NOVO" ? null : editando}
              salvando={salvando}
              aoSalvar={(dados) => void salvarCatalogo("PUT", dados, "Salgado salvo.")}
              aoExcluir={async (sabor) => {
                const sim = await confirmar({
                  titulo: `Excluir ${sabor.nome}?`,
                  descricao: "Sai do catálogo e dos produtos. Os pedidos já feitos continuam mostrando o nome.",
                  acao: "Excluir",
                  perigo: true,
                });
                if (sim) await salvarCatalogo("DELETE", { id: sabor.id }, `${sabor.nome} excluído.`);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Pagina>
  );
}

function FormularioSabor({
  sabor,
  salvando,
  aoSalvar,
  aoExcluir,
}: {
  sabor: SaborCatalogo | null;
  salvando: boolean;
  aoSalvar: (dados: { id: string | null; nome: string; preparo: Preparo; apelidos: string[] }) => void;
  aoExcluir: (sabor: SaborCatalogo) => void;
}) {
  const [nome, setNome] = useState(sabor?.nome ?? "");
  const [preparo, setPreparo] = useState<Preparo>(sabor?.preparo ?? "FRITO");
  const [apelidos, setApelidos] = useState(sabor?.apelidos.join(", ") ?? "");
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        aoSalvar({ id: sabor?.id ?? null, nome, preparo, apelidos: apelidos.split(",").map((item) => item.trim()).filter(Boolean) });
      }}
    >
      <DialogHeader>
        <DialogTitle>{sabor ? `Editar ${sabor.nome}` : "Novo salgado"}</DialogTitle>
        <DialogDescription>
          {sabor ? "Mudar o nome atualiza os produtos e os pedidos já feitos." : "Depois de criar, marque em Produtos onde ele pode ser escolhido."}
        </DialogDescription>
      </DialogHeader>
      <Campo rotulo="Nome" htmlFor="sabor-nome">
        <Input id="sabor-nome" required minLength={2} value={nome} onChange={(event) => setNome(event.target.value)} className="h-11 bg-white" />
      </Campo>
      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-ink">Preparo</p>
        <Opcoes
          rotulo="Preparo"
          valor={preparo}
          aoMudar={setPreparo}
          opcoes={PREPAROS.map((valor) => ({ valor, texto: valor === "FRITO" ? "Frito" : "De forno" }))}
        />
      </div>
      <Campo rotulo="Outros nomes que são a mesma coisa" htmlFor="sabor-apelidos" ajuda="Separe com vírgula. Ex.: Pastel de forno de frango">
        <Input id="sabor-apelidos" value={apelidos} onChange={(event) => setApelidos(event.target.value)} className="h-11 bg-white" />
      </Campo>
      <DialogFooter>
        {sabor ? (
          <Button type="button" variant="ghost" className="mr-auto text-destructive hover:text-destructive" disabled={salvando} onClick={() => aoExcluir(sabor)}>
            <Trash2 />
            Excluir
          </Button>
        ) : null}
        <Button type="submit" disabled={salvando}>
          {salvando ? "Salvando…" : "Salvar"}
        </Button>
      </DialogFooter>
    </form>
  );
}
