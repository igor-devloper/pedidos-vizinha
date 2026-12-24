"use client";

import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { diaDeHoje, formatarDia, nomeDoDia, somarDias } from "@/lib/painel/formato";
import { STATUS_LABEL, type StatusPainel } from "@/lib/painel/tipos";
import { cn } from "@/lib/utils";

export function Pagina({
  titulo,
  descricao,
  acoes,
  children,
  className,
}: {
  titulo: string;
  descricao?: ReactNode;
  acoes?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mx-auto flex w-full max-w-[100rem] flex-col gap-5 p-4 md:p-6", className)}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-extrabold text-ink">{titulo}</h1>
          {descricao ? <p className="mt-0.5 max-w-[70ch] text-sm text-muted-foreground">{descricao}</p> : null}
        </div>
        {acoes ? <div className="flex flex-wrap items-center gap-2">{acoes}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** Bloco branco com título. É o único tipo de moldura do painel; não colocar um dentro do outro. */
export function Bloco({
  titulo,
  descricao,
  acoes,
  children,
  className,
}: {
  titulo?: ReactNode;
  descricao?: ReactNode;
  acoes?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border bg-card p-4 md:p-5", className)}>
      {titulo ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-ink">{titulo}</h2>
            {descricao ? <p className="max-w-[65ch] text-sm text-muted-foreground">{descricao}</p> : null}
          </div>
          {acoes}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const STATUS_COR: Record<StatusPainel, string> = {
  PENDENTE: "bg-[#fff0c2] text-[#5c3d00]",
  PAGO: "bg-brand-soft text-brand-dark",
  PRONTO: "bg-open-soft text-open",
  ENTREGUE: "bg-[#e6eef8] text-[#1c3f6e]",
  CANCELADO: "bg-closed-soft text-closed",
};

export const STATUS_PONTO: Record<StatusPainel, string> = {
  PENDENTE: "bg-[#d99a00]",
  PAGO: "bg-brand",
  PRONTO: "bg-[#12894b]",
  ENTREGUE: "bg-[#3f74b5]",
  CANCELADO: "bg-closed",
};

export function Etiqueta({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-ink [&_svg]:size-3.5",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusEtiqueta({ status }: { status: StatusPainel }) {
  return <Etiqueta className={STATUS_COR[status]}>{STATUS_LABEL[status]}</Etiqueta>;
}

export function Vazio({ icone: Icone, titulo, children }: { icone: LucideIcon; titulo: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Icone className="size-8 text-brand-line" aria-hidden="true" />
      <p className="font-bold text-ink">{titulo}</p>
      {children ? <div className="max-w-[45ch] text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export function Campo({
  rotulo,
  ajuda,
  htmlFor,
  children,
  className,
}: {
  rotulo: string;
  ajuda?: ReactNode;
  htmlFor: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-sm font-semibold text-ink">
        {rotulo}
      </Label>
      {children}
      {ajuda ? <p className="text-xs text-muted-foreground">{ajuda}</p> : null}
    </div>
  );
}

/** Escolha entre poucas opções, todas à vista. */
export function Opcoes<T extends string>({
  rotulo,
  valor,
  opcoes,
  aoMudar,
  className,
}: {
  rotulo: string;
  valor: T;
  opcoes: readonly { valor: T; texto: ReactNode }[];
  aoMudar: (valor: T) => void;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={rotulo}
      className={cn("inline-flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-muted p-0.5", className)}
    >
      {opcoes.map((opcao) => (
        <button
          key={opcao.valor}
          type="button"
          role="radio"
          aria-checked={valor === opcao.valor}
          onClick={() => aoMudar(opcao.valor)}
          className="h-10 rounded-md px-3 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-ink aria-checked:bg-white aria-checked:text-brand-dark aria-checked:shadow-xs md:h-8"
        >
          {opcao.texto}
        </button>
      ))}
    </div>
  );
}

/** Escolhe um dia: setas, calendário e atalho para os dias que têm pedido. */
export function EscolherDia({
  dia,
  aoMudar,
  diasComPedido,
}: {
  dia: string;
  aoMudar: (dia: string) => void;
  diasComPedido: readonly { dia: string; quantidade: number }[];
}) {
  const hoje = diaDeHoje();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-compact" aria-label="Dia anterior" onClick={() => aoMudar(somarDias(dia, -1))}>
          <ChevronLeft />
        </Button>
        <Input
          type="date"
          aria-label="Dia"
          value={dia}
          onChange={(event) => event.target.value && aoMudar(event.target.value)}
          className="h-11 w-40 bg-white font-semibold md:h-9"
        />
        <Button variant="outline" size="icon-compact" aria-label="Próximo dia" onClick={() => aoMudar(somarDias(dia, 1))}>
          <ChevronRight />
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {diasComPedido.map((opcao) => (
          <Atalho key={opcao.dia} ativo={opcao.dia === dia} onClick={() => aoMudar(opcao.dia)} quantidade={opcao.quantidade}>
            {opcao.dia === hoje || opcao.dia === somarDias(hoje, 1) ? nomeDoDia(opcao.dia, hoje) : formatarDia(opcao.dia, true)}
          </Atalho>
        ))}
      </div>
    </div>
  );
}

export function Atalho({
  ativo,
  quantidade,
  children,
  ...props
}: { ativo: boolean; quantidade?: number; children: ReactNode } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-pressed={ativo}
      className="inline-flex h-10 items-center gap-1.5 rounded-lg border bg-white px-3 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-accent aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-white md:h-8"
      {...props}
    >
      {children}
      {quantidade === undefined ? null : <span className="font-medium tabular-nums opacity-75">{quantidade}</span>}
    </button>
  );
}
