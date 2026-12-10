"use client";

import { cn } from "@/lib/utils";

/** Chave "AAAA-MM-DD" de hoje no fuso da loja (mesma regra do servidor). */
export function todayDateKey(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function weekdayOfDateKey(dateKey: string) {
  return new Date(`${dateKey}T12:00:00`).getDay();
}

const WEEKDAY_LONG = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export function describeDateKey(dateKey: string, style: "long" | "short" = "short") {
  const [, month, day] = dateKey.split("-");
  const weekday = weekdayOfDateKey(dateKey);
  const name = style === "long" ? WEEKDAY_LONG[weekday] : WEEKDAY_SHORT[weekday];
  return `${name}, ${day}/${month}`;
}

/** Hora cheia em seletor nativo (no celular abre a roda do sistema, que é o jeito mais fácil de escolher). */
export function HourSelect({
  id,
  label,
  value,
  onChange,
  disabled,
  className,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (hour: number) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label htmlFor={id} className="text-sm font-semibold text-ink-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-12 min-w-24 rounded-lg border border-brand-line bg-white px-3 text-base font-bold text-ink disabled:opacity-50"
      >
        {Array.from({ length: 24 }, (_, hour) => (
          <option key={hour} value={hour}>
            {hour}h
          </option>
        ))}
      </select>
    </div>
  );
}
