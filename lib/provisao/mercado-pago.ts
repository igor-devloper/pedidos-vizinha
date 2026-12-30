import { createPrivateKey, sign } from "crypto";

import type { TipoChave } from "@/lib/provisao/chave";

// Payouts do Mercado Pago: https://www.mercadopago.com.br/developers/pt/docs/payouts/overview

const enderecoBase = () =>
  (process.env.NODE_ENV !== "production" && process.env.MP_PAYOUTS_BASE_URL) || "https://api.mercadopago.com";

const token = () => process.env.MP_PAYOUTS_ACCESS_TOKEN?.trim() || process.env.MERCADO_PAGO_ACCESS_TOKEN?.trim() || "";

/** Aceita o PEM com quebras de linha de verdade ou escritas como \n. */
function chavePrivada() {
  const texto = process.env.MP_PAYOUTS_PRIVATE_KEY?.trim().replace(/^"|"$/g, "").replace(/\\n/g, "\n");
  if (!texto) return null;
  try {
    const chave = createPrivateKey(texto);
    return chave.asymmetricKeyType === "ed25519" ? chave : null;
  } catch {
    return null;
  }
}

export const envioConfigurado = () => Boolean(token() && chavePrivada());

export function montarCorpo(envio: { id: string; valor: number; tipoChave: TipoChave; chave: string }) {
  const referencia = `provisao-${envio.id}`;
  return JSON.stringify({
    external_reference: referencia,
    description: "Provisao da loja",
    transactions: [
      {
        type: "pix",
        description: "Provisao da loja",
        external_reference: referencia,
        pix: { type: envio.tipoChave, chave: envio.chave },
        amount: { currency: "BRL", value: envio.valor },
      },
    ],
  });
}

export function assinar(corpo: string) {
  const chave = chavePrivada();
  if (!chave) throw new Error("Chave de segurança do Mercado Pago não configurada.");
  return sign(null, Buffer.from(corpo, "utf8"), chave).toString("base64");
}

export type RespostaCriacao =
  | { tipo: "aceito"; payoutId: string; transacaoId: string }
  /** O Mercado Pago respondeu que não aceitou. */
  | { tipo: "recusado"; motivo: string }
  /** Sem resposta, erro do servidor ou resposta estranha: o Pix pode ter saído. */
  | { tipo: "duvida"; motivo: string };

const RECUSA: Record<string, string> = {
  invalid_signature: "O Mercado Pago não reconheceu a chave de segurança. Ela já foi cadastrada pela equipe de Integrações?",
  invalid_token: "O Mercado Pago não aceitou o token de acesso.",
  forbidden: "Esta conta do Mercado Pago não tem permissão para enviar Pix por aqui.",
};

export async function criarPayout(corpo: string, idempotencia: string): Promise<RespostaCriacao> {
  let resposta: Response;
  try {
    resposta = await fetch(`${enderecoBase()}/v1/payouts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token()}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": idempotencia,
        "X-signature": assinar(corpo),
        "X-enforce-signature": "true",
        "X-test-token": "false",
      },
      body: corpo,
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return { tipo: "duvida", motivo: "O Mercado Pago não respondeu." };
  }
  const dados = (await resposta.json().catch(() => null)) as Record<string, unknown> | null;
  if (resposta.ok) {
    const transacao = (dados?.transactions as { id?: unknown }[] | undefined)?.[0];
    return typeof dados?.id === "string" && typeof transacao?.id === "string"
      ? { tipo: "aceito", payoutId: dados.id, transacaoId: transacao.id }
      : { tipo: "duvida", motivo: "O Mercado Pago aceitou, mas não disse o número do envio." };
  }
  const codigo = [dados?.code, dados?.error, dados?.message].find((valor): valor is string => typeof valor === "string") ?? "";
  if ([400, 401, 403, 404, 422].includes(resposta.status)) {
    const padrao = resposta.status === 401 ? RECUSA.invalid_token : resposta.status === 403 ? RECUSA.forbidden : null;
    return { tipo: "recusado", motivo: RECUSA[codigo] ?? padrao ?? `O Mercado Pago recusou o envio (${codigo.slice(0, 80) || resposta.status}).` };
  }
  return { tipo: "duvida", motivo: `O Mercado Pago está com problema (${resposta.status}).` };
}

export type Situacao = { tipo: "concluido" } | { tipo: "falhou"; motivo: string } | { tipo: "andamento" } | { tipo: "duvida"; motivo: string };

const NAO_SAIU: Record<string, string> = {
  invalid_chave_pix: "A chave Pix não é válida ou está bloqueada.",
  missing_pix_alias: "O banco não devolveu os dados da chave Pix.",
  incomplete_recipient_data: "O banco não devolveu os dados completos da conta.",
  insufficient_funds: "Faltou saldo disponível na conta do Mercado Pago.",
  by_bank: "O banco de destino recusou.",
  by_provider: "O Mercado Pago recusou o envio.",
  high_risk: "O Mercado Pago barrou por segurança.",
};

/**
 * Só chama de "falhou" o que a documentação dá como certo que não saiu. `error/failed`, por exemplo, também aparece
 * quando o Mercado Pago apenas não consegue mostrar a situação: vira dúvida, para ninguém pagar duas vezes.
 */
export function lerSituacao(status: string, detalhe: string): Situacao {
  if ((status === "success" && detalhe === "accredited") || (status === "processed" && detalhe === "approved")) return { tipo: "concluido" };
  if (status === "rejected" && detalhe === "review_manual") return { tipo: "duvida", motivo: "O Mercado Pago colocou o envio em análise." };
  if (status === "rejected") return { tipo: "falhou", motivo: NAO_SAIU[detalhe] ?? "O Mercado Pago recusou o envio." };
  if (status === "canceled") return { tipo: "falhou", motivo: "O envio foi cancelado no Mercado Pago." };
  if (status === "refunded") return { tipo: "falhou", motivo: "O banco de destino devolveu o dinheiro." };
  if (status === "error") {
    return ["invalid_chave_pix", "missing_pix_alias", "incomplete_recipient_data"].includes(detalhe)
      ? { tipo: "falhou", motivo: NAO_SAIU[detalhe] }
      : { tipo: "duvida", motivo: "O Mercado Pago informou um erro sem dizer se o Pix saiu." };
  }
  if (detalhe === "partially_refunded") return { tipo: "duvida", motivo: "O banco de destino devolveu uma parte do dinheiro." };
  return { tipo: "andamento" };
}

export async function consultarTransacao(payoutId: string, transacaoId: string): Promise<Situacao> {
  try {
    const resposta = await fetch(
      `${enderecoBase()}/v1/payouts/${encodeURIComponent(payoutId)}/transactions/${encodeURIComponent(transacaoId)}`,
      { headers: { Authorization: `Bearer ${token()}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) },
    );
    if (!resposta.ok) return { tipo: "andamento" };
    const dados = (await resposta.json()) as { status?: unknown; status_detail?: unknown };
    return lerSituacao(String(dados.status ?? ""), String(dados.status_detail ?? ""));
  } catch {
    return { tipo: "andamento" };
  }
}
