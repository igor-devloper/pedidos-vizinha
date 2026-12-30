"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AvisoPedidoNovo } from "@/components/painel/aviso-pedido-novo";
import { assinarAudio, audioLiberado, pararAlarme, prepararAudio, tocarAlarme } from "@/lib/painel/alarme";
import type { ConfiguracoesPainel } from "@/lib/painel/cadastros";
import { comTaxa, formatarReais } from "@/lib/painel/formato";
import {
  STATUS_LABEL,
  type CupomPainel,
  type PedidoPainel,
  type ProdutoPainel,
  type RotaPainel,
  type StatusPainel,
} from "@/lib/painel/tipos";
import { criarPadronizador, type Padronizador, type SaborCatalogo } from "@/lib/sabores-catalogo";

const INTERVALO_ATUALIZACAO_MS = 15_000;
const TEMPO_DESFAZER_MS = 7000;
const CHAVE_SOM = "manhia-order-sound";

export type DadosPainel = {
  cursor: string;
  pedidos: PedidoPainel[];
  produtos: ProdutoPainel[];
  cupons: CupomPainel[];
  catalogo: SaborCatalogo[];
  esgotados: string[];
  configuracoes: ConfiguracoesPainel;
  rotas: RotaPainel[];
};

type Confirmacao = { titulo: string; descricao?: ReactNode; acao: string; perigo?: boolean };

type Painel = Omit<DadosPainel, "cursor"> & {
  padrao: Padronizador;
  setProdutos: Dispatch<SetStateAction<ProdutoPainel[]>>;
  setCupons: Dispatch<SetStateAction<CupomPainel[]>>;
  setCatalogo: Dispatch<SetStateAction<SaborCatalogo[]>>;
  setEsgotados: Dispatch<SetStateAction<string[]>>;
  setRotas: Dispatch<SetStateAction<RotaPainel[]>>;
  salvarConfiguracoes: (patch: Partial<ConfiguracoesPainel>, aviso?: string) => Promise<boolean>;
  /** Busca só o que mudou nos pedidos. */
  atualizarPedidos: () => Promise<void>;
  /** Busca tudo de novo (ex.: depois de renomear um salgado). */
  recarregarPedidos: () => Promise<void>;
  moverPedido: (pedido: PedidoPainel, destino: StatusPainel) => Promise<void>;
  /** Segunda metade recebida por fora (Pix direto, dinheiro). `false` desmarca. */
  marcarSegundaMetade: (pedido: PedidoPainel, paga: boolean) => Promise<void>;
  imprimirPedido: (pedido: PedidoPainel) => Promise<void>;
  trocarPedido: (pedido: PedidoPainel) => void;
  pedidoAberto: PedidoPainel | null;
  abrirPedido: (chave: string | null) => void;
  confirmar: (pergunta: Confirmacao) => Promise<boolean>;
  semConexao: boolean;
  som: boolean;
  ligarSom: (ligado: boolean) => void;
};

const PainelContext = createContext<Painel | null>(null);

export function usePainel() {
  const painel = useContext(PainelContext);
  if (!painel) throw new Error("usePainel precisa estar dentro de PainelProvider.");
  return painel;
}

/** fetch com a mensagem de erro que o servidor escreveu. */
export async function api<T>(url: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    cache: "no-store",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }).catch(() => {
    throw new Error("Sem conexão. Confira a internet e tente de novo.");
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.status === 401) throw new Error("Sua sessão expirou. Atualize a página e entre de novo.");
  if (!response.ok || !data) throw new Error(data?.error || "Não deu certo. Tente de novo.");
  return data;
}

export const mensagemDeErro = (erro: unknown) => (erro instanceof Error ? erro.message : "Não deu certo. Tente de novo.");

const STATUS_ORDER = { PENDENTE: "PENDING", PAGO: "PAID", PRONTO: "READY", ENTREGUE: "DELIVERED", CANCELADO: "CANCELLED" } as const;

const doCarrinho = (pedido: PedidoPainel) => pedido.chave.startsWith("c:");
export const rotaDoPedido = (pedido: PedidoPainel) =>
  `/api/manhia/${doCarrinho(pedido) ? "orders" : "pedidos"}/${pedido.id}`;

export function PainelProvider({ iniciais, children }: { iniciais: DadosPainel; children: ReactNode }) {
  const [pedidos, setPedidos] = useState(iniciais.pedidos);
  const [produtos, setProdutos] = useState(iniciais.produtos);
  const [cupons, setCupons] = useState(iniciais.cupons);
  const [catalogo, setCatalogo] = useState(iniciais.catalogo);
  const [esgotados, setEsgotados] = useState(iniciais.esgotados);
  const [configuracoes, setConfiguracoes] = useState(iniciais.configuracoes);
  const [rotas, setRotas] = useState(iniciais.rotas);
  const [chaveAberta, setChaveAberta] = useState<string | null>(null);
  const [semConexao, setSemConexao] = useState(false);
  const [som, setSom] = useState(false);
  /** Pedidos que chegaram e ninguém viu ainda, do mais novo para o mais antigo. */
  const [chegaram, setChegaram] = useState<string[]>([]);
  const liberado = useSyncExternalStore(assinarAudio, audioLiberado, () => true);
  const [confirmacao, setConfirmacao] = useState<(Confirmacao & { resolver: (sim: boolean) => void }) | null>(null);

  const cursor = useRef(iniciais.cursor);
  const pedidosRef = useRef(pedidos);
  /** Pedidos com gravação em andamento: a atualização automática não mexe neles. */
  const gravando = useRef(new Map<string, number>());
  /** Gravações do mesmo pedido saem uma de cada vez, na ordem dos cliques. */
  const filas = useRef(new Map<string, Promise<unknown>>());

  useEffect(() => {
    pedidosRef.current = pedidos;
  }, [pedidos]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preferência guardada só no navegador
    setSom(localStorage.getItem(CHAVE_SOM) === "1");
  }, []);

  const ligarSom = useCallback((ligado: boolean) => {
    setSom(ligado);
    localStorage.setItem(CHAVE_SOM, ligado ? "1" : "0");
    if (ligado) tocarAlarme({ umaVez: true });
    else setChegaram([]);
  }, []);

  useEffect(() => (som ? prepararAudio() : undefined), [som]);

  // Visto, entregue ou cancelado em outro aparelho também conta como visto.
  const naoVistos = chegaram.flatMap((chave) => pedidos.filter((pedido) => pedido.chave === chave && pedido.status === "PAGO"));
  const alarme = som && naoVistos.length > 0 ? chegaram[0] : null;
  useEffect(() => {
    if (!alarme) return;
    tocarAlarme();
    return pararAlarme;
  }, [alarme]);

  const abrirPedido = useCallback((chave: string | null) => {
    setChaveAberta(chave);
    if (chave) setChegaram([]);
  }, []);

  const confirmar = useCallback(
    (pergunta: Confirmacao) => new Promise<boolean>((resolver) => setConfirmacao({ ...pergunta, resolver })),
    [],
  );

  const trocarPedido = useCallback((novo: PedidoPainel) => {
    setPedidos((atuais) => atuais.map((pedido) => (pedido.chave === novo.chave ? novo : pedido)));
  }, []);

  const avisarNovos = useEffectEvent((recebidos: PedidoPainel[]) => {
    const conhecidos = new Map(pedidosRef.current.map((pedido) => [pedido.chave, pedido.status]));
    const novos = recebidos.filter((pedido) => {
      const antes = conhecidos.get(pedido.chave);
      return pedido.status === "PAGO" && (antes === undefined || antes === "PENDENTE");
    });
    if (novos.length === 0) return;
    if (som) {
      setChegaram((atuais) => [...new Set([...novos.map((pedido) => pedido.chave), ...atuais])]);
      return;
    }
    const [primeiro] = novos;
    toast.success(novos.length === 1 ? `Pedido novo de ${primeiro.cliente}` : `${novos.length} pedidos novos`, {
      description: novos.length === 1 ? formatarReais(primeiro.pagamento.total) : undefined,
      action: { label: "Ver", onClick: () => abrirPedido(primeiro.chave) },
    });
  });

  const buscar = useCallback(async (tudo: boolean) => {
    const resposta = await api<{ cursor: string; pedidos: PedidoPainel[] }>(
      tudo ? "/api/manhia/pedidos" : `/api/manhia/pedidos?desde=${encodeURIComponent(cursor.current)}`,
      "GET",
    );
    cursor.current = resposta.cursor;
    return resposta.pedidos.filter((pedido) => !gravando.current.has(pedido.chave));
  }, []);

  const juntar = useCallback((recebidos: PedidoPainel[]) => {
    if (recebidos.length === 0) return;
    setPedidos((atuais) => {
      const mapa = new Map(atuais.map((pedido) => [pedido.chave, pedido]));
      for (const pedido of recebidos) mapa.set(pedido.chave, pedido);
      return [...mapa.values()].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
    });
  }, []);

  const consultar = useEffectEvent(async () => {
    try {
      const recebidos = await buscar(false);
      avisarNovos(recebidos);
      juntar(recebidos);
      setSemConexao(false);
    } catch {
      setSemConexao(true);
    }
  });

  // Com o som ligado consulta também em segundo plano, senão o alarme não toca para quem está em outra aba.
  // Desligado, só com a aba visível: painel esquecido não fica consultando o dia todo.
  const consultarSePreciso = useEffectEvent(() => {
    if (som || document.visibilityState === "visible") void consultar();
  });

  useEffect(() => {
    const consultarSeVisivel = () => consultarSePreciso();
    const intervalo = window.setInterval(consultarSeVisivel, INTERVALO_ATUALIZACAO_MS);
    document.addEventListener("visibilitychange", consultarSeVisivel);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener("visibilitychange", consultarSeVisivel);
    };
  }, []);

  const atualizarPedidos = useCallback(async () => {
    try {
      juntar(await buscar(false));
      setSemConexao(false);
    } catch (erro) {
      setSemConexao(true);
      toast.error(mensagemDeErro(erro));
    }
  }, [buscar, juntar]);

  const recarregarPedidos = useCallback(async () => {
    juntar(await buscar(true));
  }, [buscar, juntar]);

  /** Mostra a mudança na hora, grava em segundo plano e volta atrás se o servidor recusar. */
  const gravar = useCallback(
    (pedido: PedidoPainel, otimista: Partial<PedidoPainel>, enviar: () => Promise<PedidoPainel>) => {
      const { chave } = pedido;
      setPedidos((atuais) => atuais.map((item) => (item.chave === chave ? { ...item, ...otimista } : item)));
      gravando.current.set(chave, (gravando.current.get(chave) ?? 0) + 1);

      const anterior = filas.current.get(chave) ?? Promise.resolve();
      const envio = anterior.catch(() => undefined).then(enviar);
      filas.current.set(chave, envio);

      return envio.finally(() => {
        const restantes = (gravando.current.get(chave) ?? 1) - 1;
        if (restantes > 0) gravando.current.set(chave, restantes);
        else {
          gravando.current.delete(chave);
          filas.current.delete(chave);
        }
      }).then(
        (salvo) => {
          // Com outro clique ainda na fila, quem manda na tela é o último.
          if (!gravando.current.has(chave)) trocarPedido(salvo);
          return true;
        },
        (erro) => {
          if (!gravando.current.has(chave)) trocarPedido(pedido);
          toast.error(mensagemDeErro(erro));
          return false;
        },
      );
    },
    [trocarPedido],
  );

  const enviarStatus = useCallback(
    (pedido: PedidoPainel, destino: StatusPainel) =>
      api<PedidoPainel>(rotaDoPedido(pedido), "PATCH", {
        status: doCarrinho(pedido) ? STATUS_ORDER[destino] : destino === "PENDENTE" ? "PENDENTE_PAGAMENTO" : destino,
      }),
    [],
  );

  const moverPedido = useCallback(
    async (pedido: PedidoPainel, destino: StatusPainel) => {
      const origem = pedido.status;
      if (origem === destino) return;

      const recebeAgora = origem === "PENDENTE" && destino !== "CANCELADO";
      if (recebeAgora) {
        const sim = await confirmar({
          titulo: `Confirmar o pagamento de ${pedido.cliente}?`,
          descricao: `Registra ${formatarReais(pedido.pagamento.cobrado)} como recebido e avisa o cliente que o pedido foi confirmado.`,
          acao: "Confirmar pagamento",
        });
        if (!sim) return;
      }
      if (destino === "CANCELADO") {
        const sim = await confirmar({
          titulo: `Cancelar o pedido de ${pedido.cliente}?`,
          descricao:
            pedido.pagamento.pago > 0
              ? `Este pedido já tem ${formatarReais(pedido.pagamento.pago)} pagos. A devolução do dinheiro é feita por você, fora do painel.`
              : "O pedido sai da produção e fica guardado em Cancelados.",
          acao: "Cancelar pedido",
          perigo: true,
        });
        if (!sim) return;
      }

      const gravado = gravar(pedido, { status: destino }, async () => {
        if (!recebeAgora) return enviarStatus(pedido, destino);
        const pago = await api<PedidoPainel>(`${rotaDoPedido(pedido)}/pagamento-manual`, "PATCH", {});
        return destino === "PAGO" ? pago : enviarStatus(pedido, destino);
      });

      toast.success(`${pedido.cliente}: ${STATUS_LABEL[destino].toLowerCase()}`, {
        id: `mover-${pedido.chave}`,
        duration: TEMPO_DESFAZER_MS,
        description: 
          destino !== "PRONTO" || origem === "ENTREGUE"
            ? undefined
            : pedido.pagamento.saldo > 0 && !recebeAgora
              ? `O cliente será avisado e vai receber o link dos ${formatarReais(pedido.pagamento.saldo)} que faltam, mais a taxa. Já pagou? Desfaça e marque a segunda metade como paga.`
              : "O cliente será avisado em alguns segundos.",
        action: recebeAgora
          ? undefined
          : {
              label: "Desfazer",
              onClick: () => {
                const atual = pedidosRef.current.find((item) => item.chave === pedido.chave) ?? pedido;
                void gravar(atual, { status: origem }, () => enviarStatus(atual, origem));
              },
            },
      });
      if (!(await gravado)) toast.dismiss(`mover-${pedido.chave}`);
    },
    [confirmar, enviarStatus, gravar],
  );

  const marcarSegundaMetade = useCallback(
    async (pedido: PedidoPainel, paga: boolean) => {
      const enviar = (valor: boolean) => () => api<PedidoPainel>(`${rotaDoPedido(pedido)}/segunda-metade`, "PATCH", { paga: valor });
      const { pagamento } = pedido;

      // Ainda sem a primeira metade: o que se recebe aqui é o pedido inteiro.
      if (paga && pedido.status === "PENDENTE") {
        const sim = await confirmar({
          titulo: `${pedido.cliente} já pagou tudo?`,
          descricao: `Registra os ${formatarReais(pagamento.cobrado + pagamento.segundaMetade)} como recebidos, coloca o pedido em “Para preparar” e avisa o cliente que está confirmado. Nada mais será cobrado.`,
          acao: "Sim, pagou tudo",
        });
        if (!sim) return;
        const gravado = gravar(pedido, { status: "PAGO" }, async () => {
          await enviar(true)();
          return api<PedidoPainel>(`${rotaDoPedido(pedido)}/pagamento-manual`, "PATCH", {});
        });
        if (await gravado) toast.success(`${pedido.cliente}: tudo pago`);
        else await atualizarPedidos();
        return;
      }

      const gravado = gravar(
        pedido,
        {
          pagamento: paga
            ? { ...pagamento, pago: pagamento.pago + pagamento.saldo, pagoComTaxa: pagamento.pagoComTaxa + comTaxa(pagamento.saldo, pagamento.taxaPercentual), saldo: 0, segundaMetade: 0, saldoPagoEm: new Date().toISOString(), saldoManual: true }
            : { ...pagamento, saldoPagoEm: null, saldoManual: false },
        },
        enviar(paga),
      );
      const id = `saldo-${pedido.chave}`;
      toast.success(paga ? `${pedido.cliente}: segunda metade paga` : `${pedido.cliente}: segunda metade em aberto`, {
        id,
        duration: TEMPO_DESFAZER_MS,
        description: paga ? "O cliente não será mais cobrado." : undefined,
        action: paga
          ? {
              label: "Desfazer",
              onClick: () => {
                const atual = pedidosRef.current.find((item) => item.chave === pedido.chave) ?? pedido;
                void gravar(atual, { pagamento }, enviar(false));
              },
            }
          : undefined,
      });
      if (!(await gravado)) toast.dismiss(id);
    },
    [atualizarPedidos, confirmar, gravar],
  );

  const imprimirPedido = useCallback(
    async (pedido: PedidoPainel) => {
      const envio = api<PedidoPainel>(`${rotaDoPedido(pedido)}/imprimir`, "POST").then(trocarPedido);
      toast.promise(envio, {
        loading: "Mandando para a impressora…",
        success: "Enviado para a impressora.",
        error: mensagemDeErro,
      });
      await envio.catch(() => undefined);
    },
    [trocarPedido],
  );

  const salvarConfiguracoes = useCallback(
    async (patch: Partial<ConfiguracoesPainel>, aviso = "Configuração salva.") => {
      const antes = configuracoes;
      setConfiguracoes({ ...antes, ...patch });
      try {
        const salvas = await api<ConfiguracoesPainel>("/api/manhia/configuracoes", "PATCH", patch);
        const campos = Object.keys(patch) as (keyof ConfiguracoesPainel)[];
        setConfiguracoes((atuais) => ({ ...atuais, ...Object.fromEntries(campos.map((campo) => [campo, salvas[campo]])) }));
        toast.success(aviso);
        return true;
      } catch (erro) {
        setConfiguracoes(antes);
        toast.error(mensagemDeErro(erro));
        return false;
      }
    },
    [configuracoes],
  );

  const padrao = useMemo(() => criarPadronizador(catalogo), [catalogo]);
  const pedidoAberto = pedidos.find((pedido) => pedido.chave === chaveAberta) ?? null;

  const valor: Painel = {
    pedidos,
    produtos,
    cupons,
    catalogo,
    esgotados,
    configuracoes,
    rotas,
    padrao,
    setProdutos,
    setCupons,
    setCatalogo,
    setEsgotados,
    setRotas,
    salvarConfiguracoes,
    atualizarPedidos,
    recarregarPedidos,
    moverPedido,
    marcarSegundaMetade,
    imprimirPedido,
    trocarPedido,
    pedidoAberto,
    abrirPedido,
    confirmar,
    semConexao,
    som,
    ligarSom,
  };

  const responder = (sim: boolean) => {
    confirmacao?.resolver(sim);
    setConfirmacao(null);
  };

  return (
    <PainelContext value={valor}>
      {children}
      {som && naoVistos.length > 0 ? (
        <AvisoPedidoNovo pedidos={naoVistos} onVer={abrirPedido} onParar={() => setChegaram([])} />
      ) : null}
      {som && !liberado ? (
        <button
          type="button"
          className="fixed inset-x-0 bottom-4 z-50 mx-auto w-fit rounded-full bg-foreground px-5 py-3 text-sm font-medium text-background shadow-lg"
        >
          Toque aqui para liberar o som dos pedidos
        </button>
      ) : null}
      <AlertDialog open={Boolean(confirmacao)} onOpenChange={(aberto) => !aberto && responder(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmacao?.titulo}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>{confirmacao?.descricao}</div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              variant={confirmacao?.perigo ? "destructive" : "default"}
              onClick={() => responder(true)}
            >
              {confirmacao?.acao}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PainelContext>
  );
}
