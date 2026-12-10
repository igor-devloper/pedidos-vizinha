"use client";

import { CalendarPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { expandDateRange, groupOverrideRanges, MAX_OVERRIDE_RANGE_DAYS, type DateOverride, type OperationSchedule } from "@/lib/site-config";
import { cn } from "@/lib/utils";

import { describeDateKey, HourSelect, todayDateKey } from "./hours";

export function describeOverride(entry: DateOverride) {
  return entry.isOpen ? `Aberto das ${entry.openHour}h às ${entry.closeHour}h` : "Fechado";
}

/**
 * Datas especiais: feriado, dia extra, folga ou horário diferente em uma data só.
 * Vale no lugar do horário da semana, no site e no bot, e some sozinha depois que a data passa.
 */
export function SpecialDatesEditor({
  schedule,
  saving,
  onSave,
}: {
  schedule: OperationSchedule;
  saving: boolean;
  onSave: (next: OperationSchedule) => void | Promise<void>;
}) {
  const today = todayDateKey();
  const groups = groupOverrideRanges(
    Object.entries(schedule.overrides ?? {}).filter(([dateKey]) => dateKey >= today),
  );

  const [date, setDate] = useState("");
  const [isRange, setIsRange] = useState(false);
  const [endDate, setEndDate] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [openHour, setOpenHour] = useState(10);
  const [closeHour, setCloseHour] = useState(17);
  const [note, setNote] = useState("");

  const write = (nextOverrides: Record<string, DateOverride>) => {
    const { overrides: _previous, ...weekdays } = schedule;
    void _previous;
    return onSave(Object.keys(nextOverrides).length ? { ...weekdays, overrides: nextOverrides } : weekdays);
  };

  const add = async () => {
    if (!date) {
      toast.error("Escolha a data.");
      return;
    }
    if (date < today) {
      toast.error("Essa data já passou.");
      return;
    }
    const days = isRange ? expandDateRange(date, endDate) : [date];
    if (isRange && !endDate) {
      toast.error("Escolha até que dia vale.");
      return;
    }
    if (days.length === 0) {
      toast.error(
        endDate < date
          ? "O último dia precisa ser depois do primeiro."
          : `O intervalo pode ter no máximo ${MAX_OVERRIDE_RANGE_DAYS} dias.`,
      );
      return;
    }
    if (isOpen && closeHour < openHour) {
      toast.error("O horário de fechar precisa ser depois do de abrir.");
      return;
    }
    const entry: DateOverride = { isOpen, openHour, closeHour, ...(note.trim() ? { note: note.trim() } : {}) };
    const next = { ...(schedule.overrides ?? {}) };
    for (const day of days) next[day] = entry;
    await write(next);
    setDate("");
    setEndDate("");
    setNote("");
  };

  const remove = (dateKeys: string[]) => {
    const rest = { ...(schedule.overrides ?? {}) };
    for (const key of dateKeys) delete rest[key];
    return write(rest);
  };

  return (
    <div className="space-y-5">
      {groups.length === 0 ? (
        <p className="rounded-xl bg-cream p-4 text-base text-ink-muted">
          Nenhuma data especial. Use quando abrir num dia que costuma ser fechado, fechar num feriado ou mudar o horário de um dia só.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-white">
          {groups.map(({ from, to, entry, dateKeys }) => (
            <li key={from} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="font-bold text-ink first-letter:uppercase">
                  {from === to
                    ? describeDateKey(from, "long")
                    : `De ${describeDateKey(from)} a ${describeDateKey(to)} (${dateKeys.length} dias)`}
                </p>
                <p className={cn("text-base", entry.isOpen ? "text-open" : "text-closed")}>
                  {describeOverride(entry)}
                  {entry.note ? <span className="text-ink-muted"> · {entry.note}</span> : null}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={saving}
                onClick={() => void remove(dateKeys)}
                aria-label={
                  from === to
                    ? `Remover a data especial de ${describeDateKey(from, "long")}`
                    : `Remover as datas especiais de ${describeDateKey(from)} a ${describeDateKey(to)}`
                }
                className="size-12 shrink-0 rounded-full border-border text-ink-muted hover:bg-brand-soft"
              >
                <Trash2 className="size-5" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <fieldset className="space-y-4 rounded-xl border border-border bg-cream p-4">
        <legend className="px-1 text-base font-bold text-ink">Nova data especial</legend>

        <div role="radiogroup" aria-label="Quantos dias" className="grid max-w-md grid-cols-2 gap-2">
          {[
            { value: false, label: "Um dia só" },
            { value: true, label: "Vários dias" },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              role="radio"
              aria-checked={isRange === option.value}
              onClick={() => setIsRange(option.value)}
              className={cn(
                "h-12 rounded-xl border-2 text-base font-bold transition-colors duration-150 active:scale-[0.97]",
                isRange === option.value
                  ? "border-brand bg-brand text-white"
                  : "border-border bg-white text-ink hover:bg-brand-soft",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="special-date" className="text-sm font-semibold text-ink-muted">
              {isRange ? "Do dia" : "Data"}
            </label>
            <Input
              id="special-date"
              type="date"
              min={today}
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                if (endDate && event.target.value > endDate) setEndDate("");
              }}
              className="h-12 max-w-56 border-brand-line bg-white font-bold text-ink"
            />
          </div>
          {isRange ? (
            <div className="flex flex-col gap-1">
              <label htmlFor="special-end-date" className="text-sm font-semibold text-ink-muted">
                Até o dia
              </label>
              <Input
                id="special-end-date"
                type="date"
                min={date || today}
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="h-12 max-w-56 border-brand-line bg-white font-bold text-ink"
              />
            </div>
          ) : null}
        </div>

        <div role="radiogroup" aria-label="Nessa data a loja" className="grid max-w-md grid-cols-2 gap-2">
          {[
            { value: false, label: "Fechada" },
            { value: true, label: "Aberta" },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              role="radio"
              aria-checked={isOpen === option.value}
              onClick={() => setIsOpen(option.value)}
              className={cn(
                "h-12 rounded-xl border-2 text-base font-bold transition-colors duration-150 active:scale-[0.97]",
                isOpen === option.value
                  ? "border-brand bg-brand text-white"
                  : "border-border bg-white text-ink hover:bg-brand-soft",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        {isOpen ? (
          <div className="flex flex-wrap gap-3">
            <HourSelect id="special-open" label="Abre às" value={openHour} onChange={setOpenHour} />
            <HourSelect id="special-close" label="Fecha às" value={closeHour} onChange={setCloseHour} />
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <label htmlFor="special-note" className="text-sm font-semibold text-ink-muted">
            Motivo (opcional, o bot repete para o cliente)
          </label>
          <Input
            id="special-note"
            value={note}
            maxLength={80}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Ex.: Véspera de Natal"
            className="h-12 border-brand-line bg-white"
          />
        </div>

        <Button
          type="button"
          disabled={saving || !date || (isRange && !endDate)}
          onClick={() => void add()}
          className="h-12 rounded-full bg-brand px-6 text-base font-bold text-white hover:bg-brand-dark"
        >
          <CalendarPlus className="mr-2 size-5" aria-hidden="true" />
          {isRange ? "Adicionar dias" : "Adicionar data"}
        </Button>
      </fieldset>
    </div>
  );
}
