"use client";

import { Check, CircleOff, Search, Undo2, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  buildFlavorGrid,
  comboMissingFlavors,
  flavorKey,
  isFlavorUnavailable,
} from "@/lib/flavor-availability";
import { getScheduleForDate, getDateOverride, type OperationSchedule } from "@/lib/site-config";
import { cn } from "@/lib/utils";

import { describeDateKey, HourSelect, todayDateKey, weekdayOfDateKey } from "./hours";
import { describeOverride } from "./special-dates";

type PanelProduct = {
  nome: string;
  categoria: string;
  ativo: boolean;
  precisaSelecaoDeTipos: boolean;
  saboresSugeridos: string[];
  comboItens: Array<{ nome: string; quantidade: number }>;
};

export function HojePanel({
  produtos,
  initialUnavailable,
  isOpen,
  schedule,
  savingSettings,
  onToggleStore,
  onSaveSchedule,
  onOpenOperation,
}: {
  produtos: PanelProduct[];
  initialUnavailable: string[];
  isOpen: boolean;
  schedule: OperationSchedule;
  savingSettings: boolean;
  onToggleStore: () => void;
  onSaveSchedule: (next: OperationSchedule) => void | Promise<void>;
  onOpenOperation: () => void;
}) {
  const [unavailable, setUnavailable] = useState(initialUnavailable);
  const [query, setQuery] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const queue = useRef<Promise<void>>(Promise.resolve());

  const activeProducts = useMemo(() => produtos.filter((produto) => produto.ativo), [produtos]);
  const grid = useMemo(() => buildFlavorGrid(activeProducts), [activeProducts]);
  const soldOutCount = grid.filter((name) => isFlavorUnavailable(name, unavailable)).length;
  const blockedCombos = activeProducts.filter((produto) => comboMissingFlavors(produto, unavailable).length > 0);
  const visible = query.trim()
    ? grid.filter((name) => flavorKey(name).includes(flavorKey(query)))
    : grid;

  // Um toque = uma gravação. As gravações saem em fila para chegarem ao servidor na ordem dos toques.
  const send = (body: Record<string, unknown>, rollback: () => void) => {
    queue.current = queue.current.then(async () => {
      try {
        const response = await fetch("/api/manhia/sabores", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error();
      } catch {
        rollback();
        toast.error("Não consegui salvar. Confira a internet e toque de novo.");
      }
    });
  };

  const setAvailable = (name: string, available: boolean) => {
    setUnavailable((current) => {
      const rest = current.filter((entry) => flavorKey(entry) !== flavorKey(name));
      return available ? rest : [...rest, name];
    });
    setAnnouncement(`${name}: ${available ? "tem hoje" : "acabou"}`);
    send({ nome: name, disponivel: available }, () =>
      setUnavailable((current) => {
        const rest = current.filter((entry) => flavorKey(entry) !== flavorKey(name));
        return available ? [...rest, name] : rest;
      }),
    );
  };

  const resetAll = () => {
    const previous = unavailable;
    setUnavailable([]);
    setAnnouncement("Todos os sabores estão disponíveis");
    send({ todos: "disponiveis" }, () => setUnavailable(previous));
    toast.success("Tudo marcado como disponível.", {
      duration: 6000,
      action: {
        label: "Desfazer",
        onClick: () => {
          setUnavailable(previous);
          send({ esgotados: previous }, () => setUnavailable([]));
        },
      },
    });
  };

  const today = todayDateKey();
  const todayHours = getScheduleForDate(schedule, today, weekdayOfDateKey(today));
  const todayOverride = getDateOverride(schedule, today);
  const [editingHours, setEditingHours] = useState(false);
  const [openHour, setOpenHour] = useState(todayHours?.openHour ?? 10);
  const [closeHour, setCloseHour] = useState(todayHours?.closeHour ?? 17);

  const withOverride = (entry: { isOpen: boolean; openHour: number; closeHour: number; note?: string } | null) => {
    const { overrides, ...weekdays } = schedule;
    const rest = { ...(overrides ?? {}) };
    if (entry) rest[today] = entry;
    else delete rest[today];
    return Object.keys(rest).length ? { ...weekdays, overrides: rest } : weekdays;
  };

  const upcoming = Object.entries(schedule.overrides ?? {})
    .filter(([dateKey]) => dateKey > today)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 3);

  return (
    <section className="space-y-5" aria-labelledby="hoje-titulo">
      <div className="rounded-2xl border border-border bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="hoje-titulo" className="text-2xl font-extrabold text-ink">
              Hoje, {describeDateKey(today, "long")}
            </h2>
            <p className="mt-1 text-base text-ink-muted">
              {todayHours
                ? `Atendemos das ${todayHours.openHour}h às ${todayHours.closeHour}h${todayOverride ? " (horário só de hoje)" : ""}.`
                : "Hoje a loja está fechada."}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={isOpen}
            disabled={savingSettings}
            onClick={onToggleStore}
            className={cn(
              "flex min-h-14 w-full items-center justify-between gap-4 rounded-2xl border-2 px-5 py-3 text-left sm:w-auto transition-colors duration-150 active:scale-[0.98] disabled:opacity-60",
              isOpen ? "border-open bg-open-soft text-open" : "border-closed bg-closed-soft text-closed",
            )}
          >
            <span className="min-w-0">
              <span className="block text-lg font-extrabold">{isOpen ? "Recebendo pedidos" : "Pedidos de hoje pausados"}</span>
              <span className="block text-sm font-semibold">{isOpen ? "Toque para pausar hoje" : "Toque para voltar a receber"}</span>
            </span>
            <span
              aria-hidden="true"
              className={cn("relative h-8 w-14 shrink-0 rounded-full transition-colors duration-150", isOpen ? "bg-open" : "bg-closed/70")}
            >
              <span
                className={cn(
                  "absolute top-1 size-6 rounded-full bg-white shadow-sm transition-[left] duration-150 ease-out",
                  isOpen ? "left-7" : "left-1",
                )}
              />
            </span>
          </button>
        </div>

        <div className="mt-4 border-t border-border pt-4">
          {editingHours ? (
            <div className="flex flex-wrap items-end gap-3">
              <HourSelect id="today-open" label="Abre às" value={openHour} onChange={setOpenHour} />
              <HourSelect id="today-close" label="Fecha às" value={closeHour} onChange={setCloseHour} />
              <Button
                type="button"
                disabled={savingSettings || closeHour < openHour}
                onClick={async () => {
                  await onSaveSchedule(withOverride({ isOpen: true, openHour, closeHour }));
                  setEditingHours(false);
                }}
                className="h-12 rounded-full bg-brand px-6 text-base font-bold text-white hover:bg-brand-dark"
              >
                Salvar só para hoje
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditingHours(false)} className="h-12 rounded-full px-4 text-base font-bold text-ink-muted">
                Cancelar
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={savingSettings}
                onClick={() => {
                  setOpenHour(todayHours?.openHour ?? 10);
                  setCloseHour(todayHours?.closeHour ?? 17);
                  setEditingHours(true);
                }}
                className="h-12 rounded-full border-brand-line px-5 text-base font-bold text-brand hover:bg-brand-soft"
              >
                Mudar o horário de hoje
              </Button>
              {todayHours ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={savingSettings}
                  onClick={() => void onSaveSchedule(withOverride({ isOpen: false, openHour: 10, closeHour: 17 }))}
                  className="h-12 rounded-full border-brand-line px-5 text-base font-bold text-brand hover:bg-brand-soft"
                >
                  Fechada hoje
                </Button>
              ) : null}
              {todayOverride ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={savingSettings}
                  onClick={() => void onSaveSchedule(withOverride(null))}
                  className="h-12 rounded-full px-4 text-base font-bold text-ink-muted"
                >
                  <Undo2 className="mr-2 size-4" aria-hidden="true" />
                  Voltar ao horário normal ({describeOverride(todayOverride)})
                </Button>
              ) : null}
            </div>
          )}

          {upcoming.length > 0 ? (
            <p className="mt-3 text-base text-ink-muted">
              Próximas datas especiais:{" "}
              {upcoming.map(([dateKey, entry]) => `${describeDateKey(dateKey)} (${describeOverride(entry).toLowerCase()})`).join(" · ")}.{" "}
              <button type="button" onClick={onOpenOperation} className="font-bold text-brand underline underline-offset-4">
                Ver todas
              </button>
            </p>
          ) : (
            <p className="mt-3 text-base text-ink-muted">
              Feriado ou folga num dia só?{" "}
              <button type="button" onClick={onOpenOperation} className="font-bold text-brand underline underline-offset-4">
                Cadastrar data especial
              </button>
            </p>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-2xl font-extrabold text-ink">O que tem hoje</h2>
            <p className="mt-1 text-base text-ink-muted">
              Toque no sabor que acabou. Ele some do site e o bot avisa o cliente. Toque de novo quando voltar.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 sm:shrink-0">
            <span
              className={cn(
                "whitespace-nowrap rounded-full px-4 py-2 text-base font-bold",
                soldOutCount === 0 ? "bg-open-soft text-open" : "bg-closed-soft text-closed",
              )}
            >
              {soldOutCount === 0 ? "Tudo disponível" : `${soldOutCount} ${soldOutCount === 1 ? "sabor acabou" : "sabores acabaram"}`}
            </span>
            {soldOutCount > 0 ? (
              <Button
                type="button"
                variant="outline"
                onClick={resetAll}
                className="h-12 rounded-full border-brand-line px-5 text-base font-bold text-brand hover:bg-brand-soft"
              >
                Tudo disponível
              </Button>
            ) : null}
          </div>
        </div>

        {grid.length > 12 ? (
          <div className="relative mt-4 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar sabor"
              aria-label="Buscar sabor"
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              className="h-12 w-full rounded-xl border border-brand-line bg-white pl-10 pr-3 text-base text-ink placeholder:text-ink-muted"
            />
          </div>
        ) : null}

        {grid.length === 0 ? (
          <p className="mt-5 rounded-xl bg-cream p-5 text-base text-ink-muted">
            Ainda não há sabores. Cadastre os sabores de cada produto na aba Produtos e eles aparecem aqui.
          </p>
        ) : visible.length === 0 ? (
          <p className="mt-5 rounded-xl bg-cream p-5 text-base text-ink-muted">Nenhum sabor com esse nome.</p>
        ) : (
          <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {visible.map((name) => {
              const out = isFlavorUnavailable(name, unavailable);
              return (
                <li key={name} className="[overflow-wrap:break-word]">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!out}
                    aria-label={name}
                    onClick={() => setAvailable(name, out)}
                    className={cn(
                      "flex min-h-20 w-full flex-col justify-between gap-2 rounded-2xl border-2 px-3 py-3 text-left transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.97]",
                      out
                        ? "border-closed/40 bg-closed-soft"
                        : "border-brand-line/50 bg-white hover:bg-brand-soft",
                    )}
                  >
                    <span className={cn("text-base font-bold leading-snug text-ink sm:text-lg", out && "text-ink-muted line-through decoration-2")}>{name}</span>
                    <span className={cn("inline-flex items-center gap-1.5 text-base font-extrabold", out ? "text-closed" : "text-open")}>
                      {out ? <X className="size-5" aria-hidden="true" /> : <Check className="size-5" aria-hidden="true" />}
                      {out ? "Acabou" : "Tem"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {blockedCombos.length > 0 ? (
          <p className="mt-5 flex items-start gap-2 rounded-xl bg-notice p-4 text-base font-semibold text-notice-ink">
            <CircleOff className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <span>
              Fora do ar hoje por falta de sabor: {blockedCombos.map((produto) => produto.nome).join(", ")}.
            </span>
          </p>
        ) : null}

        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
    </section>
  );
}
