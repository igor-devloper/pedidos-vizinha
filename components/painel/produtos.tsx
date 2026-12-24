"use client";

import { ImageUp, Package, Pencil, Plus, Trash2 } from "lucide-react";
import Image from "next/image";
import { useId, useState } from "react";
import { toast } from "sonner";

import { api, mensagemDeErro, usePainel } from "@/components/painel/painel-provider";
import { Bloco, Campo, Etiqueta, Opcoes, Pagina, Vazio } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getAllowedSalgadoTypes } from "@/lib/cart-quantity";
import { flavorKey } from "@/lib/flavor-availability";
import { formatarReais } from "@/lib/painel/formato";
import type { ProdutoPainel } from "@/lib/painel/tipos";
import { PREPARO_LABEL, PREPAROS } from "@/lib/sabores-catalogo";
import { cn } from "@/lib/utils";

type Venda = "ESCOLHA" | "UNIDADE" | "COMBO";

function comoVende(produto: ProdutoPainel): Venda {
  if (produto.categoria === "COMBO") return "COMBO";
  return produto.precisaSelecaoDeTipos ? "ESCOLHA" : "UNIDADE";
}

/** Dados do produto no formato que a rota espera, para mudar um campo sem abrir o formulário. */
function paraEnvio(produto: ProdutoPainel) {
  const { tipoId, tipoNome: _tipoNome, imagemUrl: _imagemUrl, id: _id, slug: _slug, ...dados } = produto;
  void _tipoNome; void _imagemUrl; void _id; void _slug;
  return { ...dados, productTypeId: tipoId };
}

export function Produtos() {
  const { produtos, setProdutos, cupons, setCupons, confirmar, configuracoes } = usePainel();
  const [editando, setEditando] = useState<ProdutoPainel | "NOVO" | null>(null);
  const ativos = produtos.filter((produto) => produto.ativo);
  const inativos = produtos.filter((produto) => !produto.ativo);

  const guardar = (produto: ProdutoPainel) =>
    setProdutos((atuais) =>
      atuais.some((item) => item.id === produto.id) ? atuais.map((item) => (item.id === produto.id ? produto : item)) : [...atuais, produto],
    );

  const alternarAtivo = async (produto: ProdutoPainel) => {
    const novo = { ...produto, ativo: !produto.ativo };
    guardar(novo);
    try {
      guardar(await api<ProdutoPainel>(`/api/manhia/produtos/${produto.id}`, "PATCH", paraEnvio(novo)));
      toast.success(novo.ativo ? `${produto.nome} está à venda.` : `${produto.nome} saiu do site.`);
    } catch (erro) {
      guardar(produto);
      toast.error(mensagemDeErro(erro));
    }
  };

  const excluir = async (produto: ProdutoPainel) => {
    const comCupom = cupons.filter((cupom) => cupom.produtoId === produto.id).length;
    const sim = await confirmar({
      titulo: `Excluir ${produto.nome}?`,
      descricao: `Não dá para desfazer. Os pedidos já feitos continuam, com nome, preço e sabores.${
        comCupom ? ` ${comCupom === 1 ? "O cupom dele também é excluído" : `Os ${comCupom} cupons dele também são excluídos`}.` : ""
      }`,
      acao: "Excluir produto",
      perigo: true,
    });
    if (!sim) return;
    try {
      const resposta = await api<{ mode: "deleted" | "deactivated" }>(`/api/manhia/produtos/${produto.id}`, "DELETE");
      if (resposta.mode === "deactivated") {
        guardar({ ...produto, ativo: false });
        toast.warning("Este produto tem pedidos e o banco ainda não foi atualizado para permitir a exclusão. Por enquanto ele só saiu do site.");
        return;
      }
      setProdutos((atuais) => atuais.filter((item) => item.id !== produto.id));
      setCupons((atuais) => atuais.filter((cupom) => cupom.produtoId !== produto.id));
      setEditando(null);
      toast.success(`${produto.nome} excluído.`);
    } catch (erro) {
      toast.error(mensagemDeErro(erro));
    }
  };

  const lista = (itens: ProdutoPainel[]) => (
    <ul className="divide-y">
      {itens.map((produto) => (
        <li key={produto.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
          <Image
            src={produto.imagemUrl}
            alt=""
            width={56}
            height={56}
            unoptimized
            className={cn("size-14 shrink-0 rounded-lg bg-muted object-cover", !produto.ativo && "opacity-60 grayscale")}
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-ink">{produto.nome}</p>
            <p className="text-sm text-muted-foreground">{resumoDaVenda(produto)}</p>
            <div className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
              {produto.emPromocao && produto.descontoPercentual > 0 ? <Etiqueta className="bg-open-soft text-open">{produto.descontoPercentual}% de desconto</Etiqueta> : null}
              {produto.ativoConfeiteira ? <Etiqueta className="bg-brand-soft text-brand-dark">Confeiteira</Etiqueta> : null}
              {configuracoes.featuredProductId === produto.id ? <Etiqueta>Destaque do site</Etiqueta> : null}
            </div>
          </div>
          <Switch
            checked={produto.ativo}
            onCheckedChange={() => void alternarAtivo(produto)}
            aria-label={`${produto.nome} à venda`}
            className="data-[state=checked]:bg-[#12894b]"
          />
          <Button variant="ghost" size="icon-compact" aria-label={`Editar ${produto.nome}`} onClick={() => setEditando(produto)}>
            <Pencil />
          </Button>
          <Button
            variant="ghost"
            size="icon-compact"
            aria-label={`Excluir ${produto.nome}`}
            className="text-destructive hover:text-destructive max-sm:hidden"
            onClick={() => void excluir(produto)}
          >
            <Trash2 />
          </Button>
        </li>
      ))}
    </ul>
  );

  return (
    <Pagina
      titulo="Produtos"
      descricao="O que o cliente compra. Os salgados que podem ser escolhidos dentro de cada um vêm de Salgados."
      acoes={
        <Button size="compact" onClick={() => setEditando("NOVO")}>
          <Plus />
          Novo produto
        </Button>
      }
    >
      <Bloco titulo="À venda">
        {ativos.length ? lista(ativos) : <Vazio icone={Package} titulo="Nenhum produto à venda">Ative um produto ou crie um novo.</Vazio>}
      </Bloco>
      {inativos.length ? (
        <Bloco titulo="Fora do site" descricao="O cliente não vê. Pode excluir: os pedidos já feitos não mudam.">
          {lista(inativos)}
        </Bloco>
      ) : null}

      <Sheet open={editando !== null} onOpenChange={(aberto) => !aberto && setEditando(null)}>
        <SheetContent className="w-full gap-0 bg-white p-0 data-[state=closed]:duration-200 data-[state=open]:duration-250 sm:max-w-xl">
          {editando ? (
            <FormularioProduto
              key={editando === "NOVO" ? "novo" : editando.id}
              produto={editando === "NOVO" ? null : editando}
              aoSalvar={(produto) => {
                guardar(produto);
                setEditando(null);
              }}
              aoExcluir={excluir}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </Pagina>
  );
}

function resumoDaVenda(produto: ProdutoPainel) {
  const venda = comoVende(produto);
  if (venda === "COMBO") return `${formatarReais(produto.preco)}, combo com ${produto.totalUnidades} un`;
  if (venda === "UNIDADE") return `${formatarReais(produto.preco)} cada`;
  return `${formatarReais(produto.preco)} por ${produto.totalUnidades} un, até ${produto.maxTiposSalgado} ${produto.maxTiposSalgado === 1 ? "tipo" : "tipos"}`;
}

/** Reduz a foto no navegador: o cadastro aceita até cerca de 1,8 MB e o site não precisa de mais que 1200 px. */
async function prepararFoto(arquivo: File) {
  const imagem = await createImageBitmap(arquivo).catch(() => {
    throw new Error("Não consegui ler essa imagem. Tente uma foto em JPG ou PNG.");
  });
  const escala = Math.min(1, 1200 / Math.max(imagem.width, imagem.height));
  const tela = document.createElement("canvas");
  tela.width = Math.round(imagem.width * escala);
  tela.height = Math.round(imagem.height * escala);
  tela.getContext("2d")?.drawImage(imagem, 0, 0, tela.width, tela.height);
  imagem.close();
  return tela.toDataURL("image/webp", 0.86);
}

const numero = (texto: string) => Number(texto.replace(",", "."));

function FormularioProduto({
  produto,
  aoSalvar,
  aoExcluir,
}: {
  produto: ProdutoPainel | null;
  aoSalvar: (produto: ProdutoPainel) => void;
  aoExcluir: (produto: ProdutoPainel) => void;
}) {
  const { catalogo, padrao } = usePainel();
  const id = useId();
  const [venda, setVenda] = useState<Venda>(produto ? comoVende(produto) : "ESCOLHA");
  const [form, setForm] = useState({
    nome: produto?.nome ?? "",
    descricao: produto?.descricao ?? "",
    preco: produto ? produto.preco.toFixed(2) : "",
    lote: String(produto?.precisaSelecaoDeTipos ? produto.totalUnidades : 50),
    tipos: String(produto?.maxTiposSalgado ?? 2),
    ativo: produto?.ativo ?? true,
    metade: produto?.permitePagamentoParcial ?? true,
    promocao: produto?.emPromocao ?? false,
    desconto: String(produto?.descontoPercentual || 10),
    antecedencia: produto?.antecedenciaMinimaHoras?.toString() ?? "",
    confeiteira: produto?.ativoConfeiteira ?? false,
    precoConfeiteira: produto?.precoConfeiteira?.toFixed(2) ?? "",
    minimoConfeiteira: produto?.quantidadeMinimaConfeiteira?.toString() ?? "",
  });
  const [sabores, setSabores] = useState<string[]>(() =>
    produto ? padrao.lista(produto.saboresSugeridos) : catalogo.map((sabor) => sabor.nome),
  );
  const [combo, setCombo] = useState(() =>
    produto?.comboItens.length
      ? produto.comboItens.map((item) => ({ nome: padrao.nomeOficial(item.nome), quantidade: String(item.quantidade) }))
      : [{ nome: "", quantidade: "10" }],
  );
  const [foto, setFoto] = useState("");
  const [lendoFoto, setLendoFoto] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const mudar = <C extends keyof typeof form>(campo: C, valor: (typeof form)[C]) => setForm((atual) => ({ ...atual, [campo]: valor }));

  const lote = Math.max(1, Math.floor(Number(form.lote)) || 1);
  const tipos = Math.max(1, Math.floor(Number(form.tipos)) || 1);
  const escolhidos = new Set(sabores.map(flavorKey));
  const foraDoCatalogo = sabores.filter((nome) => !padrao.buscar(nome));
  const imagem = foto || produto?.imagemUrl;

  const alternarSabor = (nome: string) =>
    setSabores((atuais) =>
      atuais.some((item) => flavorKey(item) === flavorKey(nome))
        ? atuais.filter((item) => flavorKey(item) !== flavorKey(nome))
        : [...atuais, nome],
    );

  const salvar = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!imagem) return void toast.error("Escolha uma foto para o produto.");
    if (venda === "ESCOLHA" && sabores.length === 0) return void toast.error("Marque ao menos um salgado.");
    setSalvando(true);
    try {
      const salvo = await api<ProdutoPainel>(produto ? `/api/manhia/produtos/${produto.id}` : "/api/manhia/produtos", produto ? "PATCH" : "POST", {
        nome: form.nome,
        descricao: form.descricao,
        preco: numero(form.preco),
        ativoConfeiteira: form.confeiteira,
        precoConfeiteira: form.confeiteira ? numero(form.precoConfeiteira) : null,
        quantidadeMinimaConfeiteira: form.minimoConfeiteira || null,
        imagemBase64: foto || undefined,
        categoria: venda === "COMBO" ? "COMBO" : venda === "UNIDADE" ? "LANCHONETE" : "CENTO",
        productTypeId: produto?.tipoId ?? null,
        minimoPorPedido: venda === "ESCOLHA" ? lote : 1,
        totalUnidades: lote,
        maxTiposSalgado: tipos,
        precisaSelecaoDeTipos: venda !== "UNIDADE",
        saboresSugeridos: sabores,
        comboItens: combo.map((item) => ({ nome: item.nome, quantidade: Number(item.quantidade) })),
        permitePagamentoParcial: form.metade,
        emPromocao: form.promocao,
        descontoPercentual: form.promocao ? form.desconto : 0,
        ativo: form.ativo,
        antecedenciaMinimaHoras: form.antecedencia || null,
      });
      toast.success(`${salvo.nome} salvo.`);
      aoSalvar(salvo);
    } catch (erro) {
      toast.error(mensagemDeErro(erro));
    } finally {
      setSalvando(false);
    }
  };

  const campo = (nome: string) => `${id}-${nome}`;
  const entrada = "h-11 bg-white";

  return (
    <form onSubmit={salvar} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader className="border-b py-4 pr-14 pl-5">
        <SheetTitle className="text-lg font-extrabold">{produto ? `Editar ${produto.nome}` : "Novo produto"}</SheetTitle>
        <SheetDescription>{form.ativo ? "Aparece no site e no bot." : "Fora do site: só você vê."}</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-4">
        <div className="flex gap-4">
          <label className="group relative grid size-24 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-lg border border-dashed border-input bg-muted text-center text-xs text-muted-foreground focus-within:ring-[3px] focus-within:ring-ring/50">
            {imagem ? (
              <Image src={imagem} alt="" fill unoptimized className="object-cover" />
            ) : (
              <span className="flex flex-col items-center gap-1">
                <ImageUp className="size-5" aria-hidden="true" />
                Foto
              </span>
            )}
            {imagem ? <span className="absolute inset-x-0 bottom-0 bg-black/60 py-1 font-semibold text-white">{lendoFoto ? "Lendo…" : "Trocar"}</span> : null}
            <input
              type="file"
              accept="image/*"
              aria-label="Foto do produto"
              className="sr-only"
              onChange={async (event) => {
                const arquivo = event.target.files?.[0];
                event.target.value = "";
                if (!arquivo) return;
                setLendoFoto(true);
                try {
                  setFoto(await prepararFoto(arquivo));
                } catch (erro) {
                  toast.error(mensagemDeErro(erro));
                } finally {
                  setLendoFoto(false);
                }
              }}
            />
          </label>
          <Campo rotulo="Nome" htmlFor={campo("nome")} className="flex-1">
            <Input id={campo("nome")} required value={form.nome} onChange={(event) => mudar("nome", event.target.value)} className={entrada} />
          </Campo>
        </div>
        <Campo rotulo="Descrição no site" htmlFor={campo("descricao")}>
          <Textarea id={campo("descricao")} required rows={2} value={form.descricao} onChange={(event) => mudar("descricao", event.target.value)} className="bg-white" />
        </Campo>

        <section className="space-y-3">
          <h3 className="text-sm font-bold text-ink">Como é vendido</h3>
          <Opcoes
            rotulo="Como é vendido"
            valor={venda}
            aoMudar={setVenda}
            opcoes={[
              { valor: "ESCOLHA", texto: "Cliente escolhe os salgados" },
              { valor: "UNIDADE", texto: "Por unidade" },
              { valor: "COMBO", texto: "Combo pronto" },
            ]}
          />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {venda === "ESCOLHA" ? (
              <>
                <Campo rotulo="Mínimo de salgados" htmlFor={campo("lote")}>
                  <Input id={campo("lote")} type="number" min={1} required value={form.lote} onChange={(event) => mudar("lote", event.target.value)} className={entrada} />
                </Campo>
                <Campo rotulo={`Tipos a cada ${lote}`} htmlFor={campo("tipos")}>
                  <Input id={campo("tipos")} type="number" min={1} required value={form.tipos} onChange={(event) => mudar("tipos", event.target.value)} className={entrada} />
                </Campo>
              </>
            ) : null}
            <Campo rotulo={venda === "ESCOLHA" ? `Preço de ${lote} (R$)` : "Preço (R$)"} htmlFor={campo("preco")}>
              <Input id={campo("preco")} inputMode="decimal" required value={form.preco} onChange={(event) => mudar("preco", event.target.value)} className={entrada} />
            </Campo>
          </div>
          {venda === "ESCOLHA" ? (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm text-ink">
              {[1, 2, 4].map((vezes, indice) => (
                <span key={vezes}>
                  {indice ? "; " : ""}
                  <strong>{lote * vezes}</strong> salgados: até {getAllowedSalgadoTypes(lote * vezes, tipos, lote)} tipos
                  {numero(form.preco) > 0 ? `, ${formatarReais(numero(form.preco) * vezes)}` : ""}
                </span>
              ))}
              .
            </p>
          ) : null}
        </section>

        {venda === "ESCOLHA" ? (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-ink">Salgados que podem ser escolhidos</h3>
              <Button type="button" variant="ghost" size="compact" onClick={() => setSabores(catalogo.map((sabor) => sabor.nome))}>
                Marcar todos
              </Button>
            </div>
            {[
              ...PREPAROS.map((preparo) => ({
                nome: PREPARO_LABEL[preparo],
                opcoes: catalogo.filter((sabor) => sabor.preparo === preparo).map((sabor) => sabor.nome),
              })),
              { nome: "Fora do catálogo", opcoes: foraDoCatalogo },
            ]
              .filter((grupo) => grupo.opcoes.length)
              .map((grupo) => (
                <div key={grupo.nome}>
                  <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{grupo.nome}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {grupo.opcoes.map((nome) => (
                      <button
                        key={nome}
                        type="button"
                        aria-pressed={escolhidos.has(flavorKey(nome))}
                        onClick={() => alternarSabor(nome)}
                        className="min-h-10 rounded-lg border bg-white px-3 text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:font-semibold aria-pressed:text-brand-dark md:min-h-8"
                      >
                        {nome}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
          </section>
        ) : null}

        {venda === "COMBO" ? (
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-ink">O que vem no combo</h3>
            {combo.map((item, indice) => (
              <div key={indice} className="flex gap-2">
                <Select value={item.nome} onValueChange={(nome) => setCombo((atuais) => atuais.map((outro, i) => (i === indice ? { ...outro, nome } : outro)))}>
                  <SelectTrigger className="h-11 flex-1 bg-white" aria-label={`Salgado ${indice + 1} do combo`}>
                    <SelectValue placeholder="Escolha o salgado" />
                  </SelectTrigger>
                  <SelectContent>
                    {[...new Set([...catalogo.map((sabor) => sabor.nome), item.nome].filter(Boolean))].map((nome) => (
                      <SelectItem key={nome} value={nome}>
                        {nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  min={1}
                  aria-label={`Quantidade do salgado ${indice + 1}`}
                  value={item.quantidade}
                  onChange={(event) => setCombo((atuais) => atuais.map((outro, i) => (i === indice ? { ...outro, quantidade: event.target.value } : outro)))}
                  className="h-11 w-20 bg-white"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-compact"
                  aria-label="Tirar do combo"
                  disabled={combo.length === 1}
                  onClick={() => setCombo((atuais) => atuais.filter((_, i) => i !== indice))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="compact" onClick={() => setCombo((atuais) => [...atuais, { nome: "", quantidade: "10" }])}>
              <Plus />
              Outro salgado
            </Button>
          </section>
        ) : null}

        <section className="divide-y">
          <Chave rotulo="À venda no site" ligado={form.ativo} aoMudar={(valor) => mudar("ativo", valor)} />
          <Chave rotulo="Pode pagar metade agora" ligado={form.metade} aoMudar={(valor) => mudar("metade", valor)} />
          <Chave rotulo="Em promoção" ligado={form.promocao} aoMudar={(valor) => mudar("promocao", valor)}>
            <Campo rotulo="Desconto (%)" htmlFor={campo("desconto")}>
              <Input id={campo("desconto")} type="number" min={1} max={100} value={form.desconto} onChange={(event) => mudar("desconto", event.target.value)} className={`${entrada} max-w-32`} />
            </Campo>
          </Chave>
          <Chave rotulo="Preço especial para confeiteira" ligado={form.confeiteira} aoMudar={(valor) => mudar("confeiteira", valor)}>
            <div className="grid grid-cols-2 gap-3">
              <Campo rotulo="Preço (R$)" htmlFor={campo("precoConfeiteira")}>
                <Input id={campo("precoConfeiteira")} inputMode="decimal" value={form.precoConfeiteira} onChange={(event) => mudar("precoConfeiteira", event.target.value)} className={entrada} />
              </Campo>
              <Campo rotulo="Mínimo de salgados" htmlFor={campo("minimoConfeiteira")}>
                <Input id={campo("minimoConfeiteira")} type="number" min={1} value={form.minimoConfeiteira} onChange={(event) => mudar("minimoConfeiteira", event.target.value)} className={entrada} />
              </Campo>
            </div>
          </Chave>
        </section>
        <Campo rotulo="Antecedência só deste produto (horas)" htmlFor={campo("antecedencia")} ajuda="Em branco, vale a antecedência das Configurações.">
          <Input id={campo("antecedencia")} type="number" min={0} value={form.antecedencia} onChange={(event) => mudar("antecedencia", event.target.value)} className={`${entrada} max-w-32`} />
        </Campo>
      </div>
      <div className="flex items-center justify-between gap-3 border-t px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {produto ? (
          <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => aoExcluir(produto)}>
            <Trash2 />
            Excluir
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" disabled={salvando || lendoFoto}>
          {salvando ? "Salvando…" : "Salvar produto"}
        </Button>
      </div>
    </form>
  );
}

function Chave({
  rotulo,
  ligado,
  aoMudar,
  children,
}: {
  rotulo: string;
  ligado: boolean;
  aoMudar: (ligado: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="py-2">
      <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4 text-sm font-semibold text-ink">
        {rotulo}
        <Switch checked={ligado} onCheckedChange={aoMudar} />
      </label>
      {ligado && children ? <div className="pt-1 pb-2">{children}</div> : null}
    </div>
  );
}
