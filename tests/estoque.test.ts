import assert from "node:assert/strict";
import test from "node:test";

import { calcularEstoque, faltaNoEstoque, montarLimites, type PedidoNoEstoque } from "../lib/estoque";
import { flavorKey } from "../lib/flavor-availability";
import { padronizadorPadrao as padrao, SABORES_PADRAO } from "../lib/sabores-catalogo";
import { applyStock, setLine, type AgentProduct } from "../services/whatsapp-bot/src/agent/cart.js";

const at = (hora: string) => new Date(`2026-12-24T${hora}:00-03:00`);
const contadoEm = at("09:00");
const pedido = (patch: Partial<PedidoNoEstoque> & { qtd: number }): PedidoNoEstoque => ({
  id: "p", situacao: "PAGO", criadoEm: at("07:00"), dia: "2026-12-24", prontoEm: null, seguraAte: at("23:00"),
  itens: [{ tipo: "Coxinha", quantidade: patch.qtd }], ...patch,
});
const conta = (pedidos: PedidoNoEstoque[], agora = at("12:00")) => {
  const linhas = calcularEstoque({
    catalogo: SABORES_PADRAO, padrao, contagens: [{ nome: "Coxinha", quantidade: 1000, contadoEm }], pedidos, ate: "2026-12-24", desde: contadoEm, agora,
  });
  return { linhas, coxinha: linhas.find((linha) => linha.nome === "Coxinha")! };
};

test("1000 em estoque e 837 encomendadas: sobram 163", () => {
  const { coxinha } = conta([pedido({ qtd: 837 }), pedido({ qtd: 245, dia: "2026-12-31" })]);
  assert.equal(coxinha.livre, 163);
  assert.equal(coxinha.paraDepois, 245);
});

test("venda nova desconta mesmo sendo para depois", () => {
  assert.equal(conta([pedido({ qtd: 837 }), pedido({ qtd: 100, dia: "2026-12-31", criadoEm: at("10:00") })]).coxinha.livre, 63);
});

test("pedido pronto antes da contagem não desconta; pronto ou entregue depois continua descontando", () => {
  assert.equal(conta([pedido({ qtd: 100, situacao: "PRONTO", prontoEm: at("08:00") })]).coxinha.livre, 1000);
  assert.equal(conta([pedido({ qtd: 100, situacao: "ENTREGUE", prontoEm: at("10:00") })]).coxinha.livre, 900);
  assert.equal(conta([pedido({ qtd: 100, situacao: "ENTREGUE", prontoEm: null })]).coxinha.livre, 1000);
});

test("o que já saiu baixa o Tem agora e não conta como falta fazer", () => {
  const saiu = pedido({ qtd: 450, situacao: "ENTREGUE", prontoEm: at("10:00") });
  const { coxinha, linhas } = conta([saiu, pedido({ qtd: 650, dia: "2026-12-24" })]);
  assert.deepEqual([coxinha.tem, coxinha.encomendas, coxinha.livre], [550, 650, -100]);
  assert.equal(linhas.find((linha) => linha.nome === "Churros")!.tem, null);
  // Saiu mais do que foi contado: tem zero, e o que falta é só o que está por fazer.
  const vazio = conta([pedido({ qtd: 1200, situacao: "PRONTO", prontoEm: at("10:00") }), pedido({ qtd: 50 })]).coxinha;
  assert.deepEqual([vazio.tem, vazio.livre], [0, -50]);
});

test("Pix em aberto segura até vencer", () => {
  const aberto = pedido({ qtd: 50, situacao: "PENDENTE", seguraAte: at("13:00") });
  assert.equal(conta([aberto]).coxinha.livre, 950);
  assert.equal(conta([aberto], at("13:01")).coxinha.livre, 1000);
});

test("limite vale para apelido, e salgado sem contagem não vende", () => {
  const { linhas } = conta([pedido({ qtd: 837 })]);
  const limites = montarLimites(linhas, padrao, ["Coxinha", "Coxinha de frango", "Churros"]);
  assert.deepEqual(limites, { coxinha: 163, "coxinha de frango": 163, churros: 0 });
  assert.equal(faltaNoEstoque([{ tipo: "Coxinha", quantidade: 163 }], limites, padrao), null);
  // Nome antigo e novo no mesmo pedido somam.
  assert.match(faltaNoEstoque([{ tipo: "Coxinha", quantidade: 100 }, { tipo: "Coxinha de frango", quantidade: 64 }], limites, padrao)!, /Só temos 163 de Coxinha/);
  assert.match(faltaNoEstoque([{ tipo: "Churros", quantidade: 1 }], limites, padrao)!, /acabou/);
  assert.equal(faltaNoEstoque([{ tipo: "Churros", quantidade: 999 }], null, padrao), null);
});

test("encomenda acima do estoque aparece negativa no painel e zero para o cliente", () => {
  const { coxinha, linhas } = conta([pedido({ qtd: 1082 })]);
  assert.equal(coxinha.livre, -82);
  assert.equal(montarLimites(linhas, padrao, ["Coxinha"]).coxinha, 0);
});

test("bot não anota acima do estoque", () => {
  const produto = {
    id: "cento", nome: "Cento", descricao: "", preco: "50", descontoPercentual: "0", categoria: "CENTO", emPromocao: false,
    totalUnidades: 50, maxTiposSalgado: 2, permitePagamentoParcial: true, saboresSugeridos: ["Coxinha", "Churros", "Risole misto"], comboItens: [],
    antecedenciaMinimaHoras: null, precisaSelecaoDeTipos: true, minQuantity: 50, allowsMultiple: true, saboresIndisponiveis: [],
  } as AgentProduct;
  const produtos = applyStock([produto], { esgotados: ["Churros"], livres: { [flavorKey("Coxinha")]: 163, churros: 0, "risole misto": 500 } });
  assert.deepEqual(produtos[0].saboresIndisponiveis, ["Churros"]);
  const pedir = (quantidade: number, sabor: string) =>
    setLine(produtos, [], { produto: "Cento", quantidade, sabores: [{ sabor, quantidade }] } as never);
  assert.equal(pedir(150, "Coxinha").ok, true);
  const demais = pedir(200, "Coxinha");
  assert.equal(demais.ok, false);
  assert.match((demais as { erro: string }).erro, /só temos 163 de Coxinha/);
  assert.equal(pedir(50, "Churros").ok, false);
  assert.equal(applyStock([produto], null)[0], produto);
});
