import assert from "node:assert/strict";
import test from "node:test";

import { ajustarAoProduto, criarPadronizador, SABORES_PADRAO } from "../lib/sabores-catalogo";
import { getAllowedSalgadoTypes, validateCartItemQuantities } from "../lib/cart-quantity";
import { entregasDoDia, montarMensagensDaRota } from "../lib/painel/entregas";
import { montarProducao } from "../lib/painel/producao";
import type { PedidoPainel, StatusPainel } from "../lib/painel/tipos";

const padrao = criarPadronizador(SABORES_PADRAO);

let sequencia = 0;
function pedido(
  dados: { hora?: string | null; dia?: string; status?: StatusPainel; entrega?: boolean; saldo?: number; sabores?: [string, number][]; cliente?: string } = {},
): PedidoPainel {
  const id = String(++sequencia);
  const sabores = (dados.sabores ?? [["Coxinha", 50]]).map(([tipo, quantidade]) => ({ tipo, quantidade }));
  const unidades = sabores.reduce((soma, sabor) => soma + sabor.quantidade, 0);
  return {
    chave: `c:${id}`, id, origem: "SITE", codigo: `COD${id}`, status: dados.status ?? "PAGO", confeiteira: false,
    cliente: dados.cliente ?? `Cliente ${id}`, telefone: null, email: null, observacoes: null, criadoEm: "2026-12-20T12:00:00.000Z",
    dia: dados.dia ?? "2026-12-24", hora: dados.hora === undefined ? "17:00" : dados.hora,
    entrega: dados.entrega ? { endereco: "Rua A, 1", referencia: null, bairro: null, mapsUrl: null, taxa: 5, taxaCombinada: true } : null,
    pagamento: { forma: "Pix", percentual: 100, total: 50, pago: 50, pagoComTaxa: 50.5, cobrado: 50, cobradoComTaxa: 50.5, taxaPercentual: 1, saldo: dados.saldo ?? 0, segundaMetade: dados.saldo ?? 0, saldoPagoEm: null, saldoManual: false, cobrancaSaldoEm: null, cupom: null },
    itens: [{ id: `i${id}`, produtoId: null, nome: "Cento de salgados", nomeNaVenda: null, quantidade: unidades, unidades, precoUnitario: 1, subtotal: 50, sabores }],
    avisos: { cliente: null, loja: null, pronto: null, motoboy: null, impresso: null },
    provisao: { pendente: 0, transferida: 0 },
  };
}

test("nomes diferentes do mesmo salgado viram um só", () => {
  assert.equal(padrao.nomeOficial("Pastel de Forno de frango"), "Pastel de forno");
  assert.equal(padrao.nomeOficial("PASTEL FRITO DOCE DE CARNE"), "Pastel frito doce");
  assert.equal(padrao.nomeOficial("Pastel frito de carne"), "Pastel frito");
  assert.equal(padrao.nomeOficial("Pão delicia"), "Pão delícia");
  assert.notEqual(padrao.nomeOficial("Pastel de forno de queijo"), "Pastel de forno");
  assert.deepEqual(padrao.itens([{ tipo: "Pastel Frito", quantidade: 20 }, { tipo: "Pastel frito de carne", quantidade: 30 }]), [
    { tipo: "Pastel frito", quantidade: 50 },
  ]);
});

test("nenhum nome ou apelido padrão pertence a dois salgados", () => {
  for (const sabor of SABORES_PADRAO) {
    for (const nome of [sabor.nome, ...sabor.apelidos]) assert.equal(padrao.nomeOficial(nome), sabor.nome);
  }
});

test("carrinho aberto com nome antigo é aceito pelo produto já padronizado", () => {
  assert.deepEqual(ajustarAoProduto([{ tipo: "Pastel Frito de carne", quantidade: 50 }], ["Pastel frito", "Coxinha"]), [
    { tipo: "Pastel frito", quantidade: 50 },
  ]);
  assert.deepEqual(ajustarAoProduto([{ tipo: "Quibe", quantidade: 50 }], ["Coxinha"]), [{ tipo: "Quibe", quantidade: 50 }]);
});

test("meio cento tem até 2 tipos e o cento até 4", () => {
  assert.equal(getAllowedSalgadoTypes(50, 2, 50), 2);
  assert.equal(getAllowedSalgadoTypes(100, 2, 50), 4);
  assert.equal(typeof validateCartItemQuantities, "function");
});

test("produção soma por salgado e por horário, só do dia e só do que está pago", () => {
  const dados = montarProducao(
    [
      pedido({ hora: "17:00", sabores: [["Coxinha", 50], ["Pastel frito de carne", 50]] }),
      pedido({ hora: "17:00", sabores: [["Coxinha de frango", 25]] }),
      pedido({ hora: "18:00", sabores: [["Pastel frito", 100]] }),
      pedido({ hora: "18:00", status: "PRONTO", sabores: [["Coxinha", 500]] }),
      pedido({ status: "PENDENTE", sabores: [["Coxinha", 500]] }),
      pedido({ status: "CANCELADO", sabores: [["Coxinha", 500]] }),
      pedido({ dia: "2026-12-31", sabores: [["Coxinha", 500]] }),
    ],
    "2026-12-24",
    "FAZER",
    padrao,
  );
  assert.deepEqual(dados.horas, ["17:00", "18:00"]);
  assert.deepEqual(dados.linhas.find((linha) => linha.nome === "Coxinha")?.porHora, { "17:00": 75 });
  assert.deepEqual(dados.linhas.find((linha) => linha.nome === "Pastel frito")?.porHora, { "17:00": 50, "18:00": 100 });
  assert.equal(dados.total, 225);
  assert.equal(dados.pedidos, 3);
  assert.equal(dados.aguardandoPagamento, 1);
});

test("rota do motoboy leva só entrega paga do dia, em ordem de horário", () => {
  const pedidos = [
    pedido({ entrega: true, hora: "18:00", cliente: "Depois", saldo: 25 }),
    pedido({ entrega: true, hora: "11:00", cliente: "Antes" }),
    pedido({ entrega: true, status: "PENDENTE", cliente: "Nao pagou" }),
    pedido({ entrega: true, status: "ENTREGUE", cliente: "Ja foi" }),
    pedido({ entrega: false, cliente: "Retira" }),
    pedido({ entrega: true, dia: "2026-12-31", cliente: "Outro dia" }),
  ];
  const texto = montarMensagensDaRota(pedidos, "2026-12-24").join("\n");
  assert.ok(texto.indexOf("Antes") < texto.indexOf("Depois"));
  for (const fora of ["Nao pagou", "Ja foi", "Retira", "Outro dia"]) assert.ok(!texto.includes(fora));
  assert.match(texto, /Falta pagar/);
  assert.equal(entregasDoDia(pedidos, "2026-12-24").length, 4);
  assert.deepEqual(montarMensagensDaRota([], "2026-12-24"), []);
});

test("rota grande é dividida em partes sem perder nem cortar entrega", () => {
  const pedidos = Array.from({ length: 60 }, (_, indice) => pedido({ entrega: true, cliente: `Pessoa ${String(indice).padStart(2, "0")}` }));
  const partes = montarMensagensDaRota(pedidos, "2026-12-24");
  assert.ok(partes.length > 1);
  for (const parte of partes) assert.ok(parte.length <= 3000);
  for (const item of pedidos) assert.equal(partes.filter((parte) => parte.includes(`Pedido #${item.codigo}\n`) || parte.endsWith(`Pedido #${item.codigo}`)).length, 1);
});
