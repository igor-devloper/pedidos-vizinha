"use client";

import { useState, type ReactNode } from "react";

import { SpecialDatesEditor } from "@/components/manhia/special-dates";
import { BairrosEntrega } from "@/components/painel/bairros-entrega";
import { usePainel } from "@/components/painel/painel-provider";
import { Bloco, Pagina } from "@/components/painel/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatarTelefone } from "@/lib/painel/formato";
import type { BusinessDaySchedule, WeekdayIndex } from "@/lib/site-config";
import type { StoreSiteTheme } from "@/lib/site-theme";

const SECOES = [
  { id: "loja", nome: "Loja" },
  { id: "horarios", nome: "Horário da semana" },
  { id: "datas", nome: "Datas especiais" },
  { id: "entregas", nome: "Entregas" },
  { id: "bairros", nome: "Bairros e preços" },
  { id: "site", nome: "Site" },
  { id: "aparelho", nome: "Este aparelho" },
];

const SEMANA: { dia: WeekdayIndex; nome: string }[] = [
  { dia: 1, nome: "Segunda" },
  { dia: 2, nome: "Terça" },
  { dia: 3, nome: "Quarta" },
  { dia: 4, nome: "Quinta" },
  { dia: 5, nome: "Sexta" },
  { dia: 6, nome: "Sábado" },
  { dia: 0, nome: "Domingo" },
];

const TEMAS: Record<StoreSiteTheme, string> = {
  PADRAO: "Padrão da Vizinha",
  NAMORADOS: "Dia dos Namorados",
  COPA: "Copa",
  SAO_JOAO: "São João",
  BLACK: "Black da Vizinha",
};

const ANTECEDENCIAS = [0, 1, 2, 3, 4, 6, 12, 24, 48, 72];
const NENHUM = "nenhum";

export function Configuracoes() {
  const { configuracoes, salvarConfiguracoes, produtos, som, ligarSom } = usePainel();
  const [salvandoDatas, setSalvandoDatas] = useState(false);
  const agenda = configuracoes.operationSchedule;
  const antecedencias = [...new Set([...ANTECEDENCIAS, configuracoes.minimumLeadHours])].sort((a, b) => a - b);
  const destaque = produtos.find((produto) => produto.id === configuracoes.featuredProductId);

  const mudarDia = (dia: WeekdayIndex, patch: Partial<BusinessDaySchedule>) => {
    const novo = { ...agenda[dia], ...patch };
    if (novo.closeHour < novo.openHour) novo.closeHour = novo.openHour;
    void salvarConfiguracoes({ operationSchedule: { ...agenda, [dia]: novo } }, "Horário salvo.");
  };

  return (
    <Pagina titulo="Configurações" descricao="Tudo da loja em um lugar só. Cada mudança é salva na hora." className="max-w-5xl">
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[11rem_minmax(0,1fr)]">
        <nav aria-label="Seções" className="sticky top-18 hidden lg:block">
          <ul className="space-y-0.5">
            {SECOES.map((secao) => (
              <li key={secao.id}>
                <a href={`#${secao.id}`} className="block rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-ink">
                  {secao.nome}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="grid min-w-0 grid-cols-1 gap-4 [&>section]:scroll-mt-20">
          <Secao id="loja" titulo="Loja">
            <Ajuste nome="Loja aberta" ajuda="Desligada, o site e o bot não aceitam pedidos para hoje. Encomendas para outros dias continuam.">
              <Switch
                aria-label="Loja aberta"
                checked={configuracoes.isOpen}
                onCheckedChange={(isOpen) => void salvarConfiguracoes({ isOpen }, isOpen ? "Loja aberta no site." : "Loja fechada no site.")}
                className="data-[state=checked]:bg-[#12894b]"
              />
            </Ajuste>
            <Ajuste nome="Antecedência mínima" ajuda="Tempo entre fazer o pedido e receber. Um produto pode pedir mais.">
              <Select value={String(configuracoes.minimumLeadHours)} onValueChange={(horas) => void salvarConfiguracoes({ minimumLeadHours: Number(horas) })}>
                <SelectTrigger className="h-11 w-40 bg-white md:h-9" aria-label="Antecedência mínima">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {antecedencias.map((horas) => (
                    <SelectItem key={horas} value={String(horas)}>
                      {horas === 0 ? "Sem espera" : horas === 1 ? "1 hora" : horas >= 24 && horas % 24 === 0 ? `${horas / 24} ${horas === 24 ? "dia" : "dias"}` : `${horas} horas`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Ajuste>
            <Ajuste nome="Vários pedidos no mesmo horário" ajuda="Desligado, cada horário aceita um pedido só.">
              <Switch
                aria-label="Vários pedidos no mesmo horário"
                checked={configuracoes.allowMultipleOrdersPerSlot}
                onCheckedChange={(allowMultipleOrdersPerSlot) => void salvarConfiguracoes({ allowMultipleOrdersPerSlot })}
              />
            </Ajuste>
          </Secao>

          <Secao id="horarios" titulo="Horário da semana">
            {SEMANA.map(({ dia, nome }) => {
              const horario = agenda[dia];
              return (
                <div key={dia} className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-2 py-2 first:pt-0 last:pb-0">
                  <label className="flex w-36 cursor-pointer items-center gap-3 py-1 text-sm font-semibold text-ink">
                    <Switch checked={horario.isOpen} onCheckedChange={(isOpen) => mudarDia(dia, { isOpen })} aria-label={`${nome} aberto`} />
                    {nome}
                  </label>
                  {horario.isOpen ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Hora rotulo={`${nome}, abre às`} valor={horario.openHour} aoMudar={(openHour) => mudarDia(dia, { openHour })} />
                      até
                      <Hora rotulo={`${nome}, fecha às`} valor={horario.closeHour} aoMudar={(closeHour) => mudarDia(dia, { closeHour })} />
                    </div>
                  ) : (
                    <span className="text-sm font-semibold text-closed">Fechado</span>
                  )}
                </div>
              );
            })}
          </Secao>

          <Secao id="datas" titulo="Datas especiais" descricao="Feriado, folga ou horário diferente. Vale no lugar do horário da semana.">
            <SpecialDatesEditor
              schedule={agenda}
              saving={salvandoDatas}
              onSave={async (operationSchedule) => {
                setSalvandoDatas(true);
                await salvarConfiguracoes({ operationSchedule }, "Datas especiais salvas.");
                setSalvandoDatas(false);
              }}
            />
          </Secao>

          <Secao id="entregas" titulo="Entregas">
            <Ajuste nome="WhatsApp do motoboy" ajuda="Recebe um aviso a cada entrega paga ou pronta, e a lista do dia quando você enviar. Em branco, nenhum aviso sai sozinho.">
              <TelefoneMotoboy key={configuracoes.motorcycleCourierPhone} />
            </Ajuste>
          </Secao>

          <Secao id="bairros" titulo="Bairros e preço da entrega" descricao="O site e o bot do WhatsApp só entregam nestes bairros de Cabedelo, com estes preços. Camboinha vale para I, II e III.">
            <BairrosEntrega />
          </Secao>

          <Secao id="site" titulo="Site">
            <Ajuste nome="Tema" ajuda="Cores e enfeites do site para o cliente. O painel não muda.">
              <Select value={configuracoes.siteTheme} onValueChange={(siteTheme) => void salvarConfiguracoes({ siteTheme: siteTheme as StoreSiteTheme }, "Tema do site salvo.")}>
                <SelectTrigger className="h-11 w-56 bg-white md:h-9" aria-label="Tema do site">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(TEMAS).map(([valor, nome]) => (
                    <SelectItem key={valor} value={valor}>
                      {nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Ajuste>
            <Ajuste
              nome="Produto em destaque"
              ajuda={destaque && !destaque.ativo ? "O produto escolhido está fora do site, então o destaque não aparece." : "Aparece primeiro na página inicial."}
            >
              <Select
                value={destaque?.id ?? NENHUM}
                onValueChange={(valor) => void salvarConfiguracoes({ featuredProductId: valor === NENHUM ? null : valor }, "Destaque salvo.")}
              >
                <SelectTrigger className="h-11 w-56 bg-white md:h-9" aria-label="Produto em destaque">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NENHUM}>Nenhum</SelectItem>
                  {produtos
                    .filter((produto) => produto.ativo || produto.id === destaque?.id)
                    .map((produto) => (
                      <SelectItem key={produto.id} value={produto.id}>
                        {produto.nome}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Ajuste>
          </Secao>

          <Secao id="aparelho" titulo="Este aparelho">
            <Ajuste nome="Som de pedido novo" ajuda="Toca alto até alguém ver o pedido. Vale só neste celular ou computador, com o painel aberto.">
              <Switch aria-label="Som de pedido novo" checked={som} onCheckedChange={ligarSom} />
            </Ajuste>
          </Secao>
        </div>
      </div>
    </Pagina>
  );
}

function Secao({ id, titulo, descricao, children }: { id: string; titulo: string; descricao?: string; children: ReactNode }) {
  return (
    <section id={id}>
      <Bloco titulo={titulo} descricao={descricao}>
        <div className="divide-y">{children}</div>
      </Bloco>
    </section>
  );
}

function Ajuste({ nome, ajuda, children }: { nome: string; ajuda: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm font-semibold text-ink">{nome}</p>
        <p className="max-w-[60ch] text-sm text-muted-foreground">{ajuda}</p>
      </div>
      {children}
    </div>
  );
}

function Hora({ rotulo, valor, aoMudar }: { rotulo: string; valor: number; aoMudar: (hora: number) => void }) {
  return (
    <select
      aria-label={rotulo}
      value={valor}
      onChange={(event) => aoMudar(Number(event.target.value))}
      className="h-11 rounded-lg border border-input bg-white px-2 font-semibold text-ink tabular-nums md:h-9"
    >
      {Array.from({ length: 24 }, (_, hora) => (
        <option key={hora} value={hora}>
          {hora}h
        </option>
      ))}
    </select>
  );
}

function TelefoneMotoboy() {
  const { configuracoes, salvarConfiguracoes } = usePainel();
  const salvo = configuracoes.motorcycleCourierPhone ? formatarTelefone(configuracoes.motorcycleCourierPhone) : "";
  const [telefone, setTelefone] = useState(salvo);
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void salvarConfiguracoes({ motorcycleCourierPhone: telefone.trim() || null }, "Número do motoboy salvo.");
      }}
    >
      <Input
        type="tel"
        aria-label="WhatsApp do motoboy"
        placeholder="(83) 99999-9999"
        value={telefone}
        onChange={(event) => setTelefone(event.target.value)}
        className="h-11 w-44 bg-white md:h-9"
      />
      <Button type="submit" size="compact" variant="outline" disabled={telefone === salvo}>
        Salvar
      </Button>
    </form>
  );
}
