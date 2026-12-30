"use client";

import { ArrowLeft, Minus, Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";

import { api, mensagemDeErro, rotaDoPedido, usePainel } from "@/components/painel/painel-provider";
import { useEnderecoGoogle, type LugarGoogle } from "@/components/painel/pedidos/endereco-google";
import { Campo, Opcoes } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { getAllowedSalgadoTypes } from "@/lib/cart-quantity";
import { comTaxa, formatarReais } from "@/lib/painel/formato";
import type { PedidoPainel, ProdutoPainel } from "@/lib/painel/tipos";
import { cn } from "@/lib/utils";

type ItemEdicao = {
  chave: string;
  /** Item original do pedido, quando existe. */
  itemId?: string;
  produtoId: string | null;
  nome: string;
  quantidade: number;
  sabores: Record<string, number>;
  /** Como estava ao abrir, para saber se mudou. */
  original?: { quantidade: number; sabores: string; subtotal: number };
};

const assinatura = (sabores: Record<string, number>) =>
  JSON.stringify(Object.entries(sabores).filter(([, quantidade]) => quantidade > 0).sort(([a], [b]) => a.localeCompare(b)));

const somaSabores = (sabores: Record<string, number>) => Object.values(sabores).reduce((soma, valor) => soma + valor, 0);

function regras(item: ItemEdicao, produto: ProdutoPainel | undefined) {
  if (!produto) return { minimo: item.quantidade, passo: 0, unidades: somaSabores(item.sabores), maximoTipos: null };
  const minimo = produto.minimoPorPedido;
  return minimo
    ? {
        minimo,
        passo: minimo,
        unidades: produto.precisaSelecaoDeTipos ? item.quantidade : 0,
        maximoTipos: getAllowedSalgadoTypes(item.quantidade, produto.maxTiposSalgado, minimo),
      }
    : {
        minimo: 1,
        passo: 1,
        unidades: produto.precisaSelecaoDeTipos ? item.quantidade * produto.totalUnidades : 0,
        maximoTipos: produto.maxTiposSalgado * item.quantidade,
      };
}

function mudou(item: ItemEdicao) {
  return !item.original || item.original.quantidade !== item.quantidade || item.original.sabores !== assinatura(item.sabores);
}

function valorDoItem(item: ItemEdicao, produto: ProdutoPainel | undefined) {
  if (item.original && (!mudou(item) || !produto)) return item.original.subtotal;
  if (!produto) return 0;
  return produto.minimoPorPedido ? (produto.preco * item.quantidade) / produto.totalUnidades : produto.preco * item.quantidade;
}

export function EditarPedido({ pedido, aoSair }: { pedido: PedidoPainel; aoSair: () => void }) {
  const { produtos, trocarPedido } = usePainel();
  const ativos = produtos.filter((produto) => produto.ativo && produto.categoria !== "COMBO");
  const [itens, setItens] = useState<ItemEdicao[]>(() =>
    pedido.itens.map((item) => {
      const sabores = Object.fromEntries(item.sabores.map((sabor) => [sabor.tipo, sabor.quantidade]));
      return {
        chave: item.id,
        itemId: item.id,
        produtoId: item.produtoId,
        nome: item.nome,
        quantidade: item.quantidade,
        sabores,
        original: { quantidade: item.quantidade, sabores: assinatura(sabores), subtotal: item.subtotal },
      };
    }),
  );
  const [modalidade, setModalidade] = useState<"DELIVERY" | "PICKUP">(pedido.entrega ? "DELIVERY" : "PICKUP");
  const [dia, setDia] = useState(pedido.dia ?? "");
  const [hora, setHora] = useState(pedido.hora ?? "");
  const [endereco, setEndereco] = useState(pedido.entrega?.endereco ?? "");
  const [bairro, setBairro] = useState(pedido.entrega?.bairro ?? "");
  const [referencia, setReferencia] = useState(pedido.entrega?.referencia ?? "");
  const [lugar, setLugar] = useState<LugarGoogle | null>(null);
  const pagoOriginal = pedido.pagamento.cobrado.toFixed(2);
  const [pago, setPago] = useState(pagoOriginal);
  const [salvando, setSalvando] = useState(false);
  const campoEndereco = useRef<HTMLInputElement>(null);
  const id = useId();

  useEnderecoGoogle(campoEndereco, modalidade === "DELIVERY", (escolhido) => {
    setLugar(escolhido);
    setEndereco(escolhido.endereco);
    if (escolhido.bairro) setBairro(escolhido.bairro);
  });

  const produtoDe = (item: ItemEdicao) => ativos.find((produto) => produto.id === item.produtoId);
  const trocarItem = (chave: string, patch: Partial<ItemEdicao>) =>
    setItens((atuais) => atuais.map((item) => (item.chave === chave ? { ...item, ...patch } : item)));

  const adicionar = (produto: ProdutoPainel) =>
    setItens((atuais) => [
      ...atuais,
      {
        chave: crypto.randomUUID(),
        produtoId: produto.id,
        nome: produto.nome,
        quantidade: produto.minimoPorPedido ?? 1,
        sabores: {},
      },
    ]);

  const pendencia = itens
    .map((item) => {
      if (!mudou(item)) return null;
      const { unidades, maximoTipos } = regras(item, produtoDe(item));
      const escolhidas = somaSabores(item.sabores);
      const tipos = Object.values(item.sabores).filter((quantidade) => quantidade > 0).length;
      if (produtoDe(item) && unidades !== escolhidas) return `${item.nome}: escolha ${unidades} salgados (faltam ${unidades - escolhidas}).`;
      if (maximoTipos !== null && tipos > maximoTipos) return `${item.nome}: no máximo ${maximoTipos} tipos.`;
      return null;
    })
    .find(Boolean);

  const totalItens = itens.reduce((soma, item) => soma + valorDoItem(item, produtoDe(item)), 0);

  const salvar = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pendencia) return void toast.error(pendencia.replace(/faltam -(\d+)/, "sobram $1"));
    setSalvando(true);
    try {
      const salvo = await api<PedidoPainel>(rotaDoPedido(pedido), "PATCH", {
        action: "EDIT",
        items: itens.map((item) => ({
          itemId: item.itemId,
          productId: item.produtoId,
          quantity: item.quantidade,
          selectedItems: Object.entries(item.sabores)
            .filter(([, quantidade]) => quantidade > 0)
            .map(([tipo, quantidade]) => ({ tipo, quantidade })),
        })),
        fulfillmentType: modalidade,
        deliveryAddress: endereco,
        deliveryNeighborhood: bairro,
        deliveryReference: referencia,
        ...(lugar
          ? {
              deliveryPlaceId: lugar.placeId,
              deliveryCity: lugar.cidade,
              deliveryLatitude: lugar.latitude,
              deliveryLongitude: lugar.longitude,
            }
          : {}),
        scheduledAt: `${dia}T${hora}`,
        // O painel mostra sem taxa; o banco guarda o valor cobrado. Sem mudança, vai o original, centavo por centavo.
        paidAmount:
          pago === pagoOriginal ? pedido.pagamento.cobradoComTaxa : comTaxa(Number(pago.replace(",", ".")), pedido.pagamento.taxaPercentual),
      });
      trocarPedido(salvo);
      toast.success("Pedido atualizado. O cliente recebe o resumo no WhatsApp.");
      aoSair();
    } catch (erro) {
      toast.error(mensagemDeErro(erro));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <form onSubmit={salvar} className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b py-3 pr-14 pl-3">
        <Button type="button" variant="ghost" size="icon-compact" aria-label="Voltar sem salvar" onClick={aoSair}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0">
          <SheetTitle className="truncate text-base font-extrabold">Editar pedido de {pedido.cliente}</SheetTitle>
          <SheetDescription className="text-xs">O que você não mudar continua com o preço combinado.</SheetDescription>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-4">
        <section className="space-y-5">
          <h3 className="text-sm font-bold text-ink">Itens</h3>
          {itens.map((item) => (
            <EditarItem
              key={item.chave}
              item={item}
              produto={produtoDe(item)}
              podeRemover={itens.length > 1}
              aoMudar={(patch) => trocarItem(item.chave, patch)}
              aoRemover={() => setItens((atuais) => atuais.filter((outro) => outro.chave !== item.chave))}
            />
          ))}
          <Select
            key={itens.length}
            onValueChange={(produtoId) => {
              const produto = ativos.find((opcao) => opcao.id === produtoId);
              if (produto) adicionar(produto);
            }}
          >
            <SelectTrigger className="h-11 w-full bg-white" aria-label="Adicionar produto">
              <SelectValue placeholder="Adicionar produto" />
            </SelectTrigger>
            <SelectContent>
              {ativos.map((produto) => (
                <SelectItem key={produto.id} value={produto.id}>
                  {produto.nome}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-bold text-ink">Quando e onde</h3>
          <Opcoes
            rotulo="Entrega ou retirada"
            valor={modalidade}
            aoMudar={setModalidade}
            opcoes={[
              { valor: "PICKUP", texto: "Retirada" },
              { valor: "DELIVERY", texto: "Entrega" },
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Dia" htmlFor={`${id}-dia`}>
              <Input id={`${id}-dia`} type="date" required value={dia} onChange={(event) => setDia(event.target.value)} className="h-11 bg-white" />
            </Campo>
            <Campo rotulo="Hora" htmlFor={`${id}-hora`}>
              <Input id={`${id}-hora`} type="time" required value={hora} onChange={(event) => setHora(event.target.value)} className="h-11 bg-white" />
            </Campo>
          </div>
          {modalidade === "DELIVERY" ? (
            <>
              <Campo rotulo="Endereço com número" htmlFor={`${id}-endereco`}>
                <Input
                  id={`${id}-endereco`}
                  ref={campoEndereco}
                  required
                  value={endereco}
                  onChange={(event) => {
                    setEndereco(event.target.value);
                    setLugar(null);
                  }}
                  className="h-11 bg-white"
                />
              </Campo>
              <div className="grid gap-3 sm:grid-cols-2">
                <Campo rotulo="Bairro" htmlFor={`${id}-bairro`}>
                  <Input id={`${id}-bairro`} required value={bairro} onChange={(event) => setBairro(event.target.value)} className="h-11 bg-white" />
                </Campo>
                <Campo rotulo="Referência" htmlFor={`${id}-referencia`}>
                  <Input
                    id={`${id}-referencia`}
                    required
                    minLength={3}
                    value={referencia}
                    onChange={(event) => setReferencia(event.target.value)}
                    className="h-11 bg-white"
                  />
                </Campo>
              </div>
            </>
          ) : null}
        </section>

        <section>
          <Campo
            rotulo={pedido.status === "PENDENTE" ? "Valor cobrado agora (R$)" : "Quanto o cliente já pagou (R$)"}
            htmlFor={`${id}-pago`}
            ajuda="Sem a taxa do Mercado Pago. O que faltar é cobrado quando o pedido ficar pronto."
          >
            <Input
              id={`${id}-pago`}
              inputMode="decimal"
              required
              pattern="\d+([.,]\d{1,2})?"
              value={pago}
              onChange={(event) => setPago(event.target.value)}
              className="h-11 max-w-40 bg-white"
            />
          </Campo>
        </section>
      </div>

      <div className="flex items-center justify-between gap-4 border-t px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <p className="text-sm text-muted-foreground">
          Itens: <strong className="text-ink tabular-nums">{formatarReais(totalItens)}</strong>
          {modalidade === "DELIVERY" ? <span className="block text-xs">mais a taxa de entrega</span> : null}
        </p>
        <Button type="submit" disabled={salvando} className="h-12">
          {salvando ? "Salvando…" : "Salvar mudanças"}
        </Button>
      </div>
    </form>
  );
}

function EditarItem({
  item,
  produto,
  podeRemover,
  aoMudar,
  aoRemover,
}: {
  item: ItemEdicao;
  produto: ProdutoPainel | undefined;
  podeRemover: boolean;
  aoMudar: (patch: Partial<ItemEdicao>) => void;
  aoRemover: () => void;
}) {
  const { minimo, passo, unidades, maximoTipos } = regras(item, produto);
  const [totalFixo] = useState(() => somaSabores(item.sabores));
  const precisa = produto ? unidades : totalFixo;
  const escolhidas = somaSabores(item.sabores);
  const opcoes = [...new Set([...Object.keys(item.sabores), ...(produto?.saboresSugeridos ?? [])])];
  const sugestao = passo > 1 ? passo / 2 : 1;

  return (
    <div className="space-y-2 border-b pb-4 last:border-0">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-bold text-ink">
          {item.nome}
          {produto ? null : <span className="block text-xs font-normal text-muted-foreground">Fora do cardápio: preço e quantidade não mudam.</span>}
        </p>
        {produto ? (
          <Quantidade
            rotulo={`Quantidade de ${item.nome}`}
            valor={item.quantidade}
            minimo={minimo}
            passo={passo}
            aoMudar={(quantidade) => aoMudar({ quantidade })}
          />
        ) : null}
        {podeRemover ? (
          <Button type="button" variant="ghost" size="icon-compact" aria-label={`Tirar ${item.nome} do pedido`} onClick={aoRemover}>
            <Trash2 />
          </Button>
        ) : null}
      </div>
      {precisa > 0 ? (
        <>
          <p className={cn("text-xs font-semibold", escolhidas === precisa ? "text-open" : "text-closed")}>
            {escolhidas} de {precisa} salgados escolhidos
            {maximoTipos === null ? "" : `, até ${maximoTipos} tipos`}
          </p>
          <ul className="divide-y divide-border/70">
            {opcoes.map((nome) => (
              <li key={nome} className="flex items-center justify-between gap-3 py-1.5">
                <span className={cn("text-sm", item.sabores[nome] ? "font-semibold text-ink" : "text-muted-foreground")}>{nome}</span>
                <Quantidade
                  rotulo={nome}
                  valor={item.sabores[nome] ?? 0}
                  minimo={0}
                  passo={Math.max(1, Math.min(Math.round(sugestao), Math.max(1, precisa - escolhidas) || 1))}
                  aoMudar={(quantidade) => aoMudar({ sabores: { ...item.sabores, [nome]: quantidade } })}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function Quantidade({
  rotulo,
  valor,
  minimo,
  passo,
  aoMudar,
}: {
  rotulo: string;
  valor: number;
  minimo: number;
  passo: number;
  aoMudar: (valor: number) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        type="button"
        variant="outline"
        size="icon-compact"
        disabled={valor <= minimo}
        aria-label={`Diminuir ${rotulo}`}
        onClick={() => aoMudar(Math.max(minimo, valor - passo))}
      >
        <Minus />
      </Button>
      <Input
        type="number"
        inputMode="numeric"
        aria-label={rotulo}
        min={minimo}
        value={valor || ""}
        placeholder="0"
        onChange={(event) => aoMudar(Math.max(0, Math.floor(Number(event.target.value) || 0)))}
        className="h-11 w-16 bg-white px-1 text-center font-semibold tabular-nums [appearance:textfield] md:h-9 [&::-webkit-inner-spin-button]:appearance-none"
      />
      <Button
        type="button"
        variant="outline"
        size="icon-compact"
        aria-label={`Aumentar ${rotulo}`}
        onClick={() => aoMudar(valor + passo)}
      >
        <Plus />
      </Button>
    </div>
  );
}
