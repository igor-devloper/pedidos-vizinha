const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatarReais = (valor: number) => reais.format(valor);

const dataHora = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});
/** "23/12, 14:05" no horário da loja. */
export const formatarQuando = (iso: string) => dataHora.format(new Date(iso));

/** Dia de hoje ("AAAA-MM-DD") no fuso da loja. */
export function diaDeHoje(agora = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(agora);
}

export function somarDias(dia: string, quantos: number) {
  const data = new Date(`${dia}T12:00:00Z`);
  data.setUTCDate(data.getUTCDate() + quantos);
  return data.toISOString().slice(0, 10);
}

/** "quinta, 24/12" (ou "qui, 24/12" no curto). */
export function formatarDia(dia: string, curto = false) {
  const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
  const [, mes, numero] = dia.split("-");
  return `${(curto ? DIAS_CURTOS : DIAS)[semana]}, ${numero}/${mes}`;
}

/** "hoje", "amanhã" ou a data. */
export function nomeDoDia(dia: string, hoje = diaDeHoje()) {
  if (dia === hoje) return "Hoje";
  if (dia === somarDias(hoje, 1)) return "Amanhã";
  if (dia === somarDias(hoje, -1)) return "Ontem";
  const texto = formatarDia(dia);
  return texto[0].toUpperCase() + texto.slice(1);
}

/** "17:00" vira "17h"; "17:30" vira "17h30". */
export function formatarHora(hora: string) {
  const [h, m] = hora.split(":");
  if (!m) return hora;
  return m === "00" ? `${Number(h)}h` : `${Number(h)}h${m}`;
}

/** "5573999998888" vira "(73) 99999-8888". */
export function formatarTelefone(telefone: string) {
  const digitos = telefone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  const partes = digitos.match(/^(\d{2})(\d{4,5})(\d{4})$/);
  return partes ? `(${partes[1]}) ${partes[2]}-${partes[3]}` : telefone;
}

export function linkWhatsapp(telefone: string) {
  const digitos = telefone.replace(/\D/g, "");
  return `https://wa.me/${digitos.length <= 11 ? `55${digitos}` : digitos}`;
}

/** Quanto é cobrado do cliente para a loja receber `valor` (mesma conta do checkout). */
export const comTaxa = (valor: number, percentual: number) => Number((valor + Number(((valor * percentual) / 100).toFixed(2))).toFixed(2));
