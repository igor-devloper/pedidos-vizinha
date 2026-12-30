import {
  DATE_KEY_PATTERN,
  getDateOverride,
  getScheduleForDate,
  type BusinessScheduleByWeekday,
} from "@/lib/site-config";

const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const TODA_SEMANA = ["aos domingos", "às segundas-feiras", "às terças-feiras", "às quartas-feiras", "às quintas-feiras", "às sextas-feiras", "aos sábados"];
/** O recesso cadastrado no painel pode ter até 60 dias. */
const DIAS_DE_BUSCA = 90;

const emUtc = (dia: string, somar = 0) => {
  const [ano, mes, data] = dia.split("-").map(Number);
  return new Date(Date.UTC(ano, mes - 1, data + somar));
};
const nomeDoDia = (dia: string) => `${DIAS[emUtc(dia).getUTCDay()]}, ${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

function proximoDiaAberto(horarios: BusinessScheduleByWeekday, dia: string) {
  for (let somar = 1; somar <= DIAS_DE_BUSCA; somar += 1) {
    const data = emUtc(dia, somar);
    const chave = data.toISOString().slice(0, 10);
    if (getScheduleForDate(horarios, chave, data.getUTCDay())) return chave;
  }
  return null;
}

/** Por que a loja não atende no dia (AAAA-MM-DD) e quando volta, em palavras para o cliente. Null = atende. */
export function motivoDoDiaFechado(horarios: BusinessScheduleByWeekday, dia: string) {
  if (!DATE_KEY_PATTERN.test(dia)) return null;
  const semana = emUtc(dia).getUTCDay();
  if (getScheduleForDate(horarios, dia, semana)) return null;

  const especial = getDateOverride(horarios, dia);
  const nome = nomeDoDia(dia);
  const motivo = especial
    ? `Estaremos fechados ${semana === 0 || semana === 6 ? "no" : "na"} ${nome}.${especial.note ? ` Motivo: ${especial.note.replace(/[.\s]+$/, "")}.` : ""}`
    : `Não atendemos ${TODA_SEMANA[semana]}.`;
  const proximo = proximoDiaAberto(horarios, dia);
  return `${motivo}${proximo ? ` O próximo dia com atendimento é ${nomeDoDia(proximo)}.` : ""}`;
}
