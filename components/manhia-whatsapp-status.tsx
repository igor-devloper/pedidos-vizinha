"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { MessageCircle } from "lucide-react";

import { cn } from "@/lib/utils";

type Instance = { id: string; name: string; status: string };

const STATUS_UI: Record<string, { label: string; hint: string; className: string }> = {
  connected: { label: "WhatsApp conectado", hint: "O bot está atendendo.", className: "bg-open-soft text-open" },
  connecting: { label: "WhatsApp conectando…", hint: "Aguarde um instante.", className: "bg-sky-50 text-sky-950" },
  reconnecting: { label: "WhatsApp reconectando…", hint: "A conexão caiu e está voltando sozinha.", className: "bg-sky-50 text-sky-950" },
  standby: { label: "WhatsApp em espera", hint: "Outra cópia do bot está ativa (normal durante um deploy).", className: "bg-sky-50 text-sky-950" },
  qr: { label: "WhatsApp precisa ler o QR", hint: "Abra o painel do bot e leia o QR com o celular.", className: "bg-notice/40 text-notice-ink" },
  disconnected: { label: "WhatsApp desconectado", hint: "Abra o painel do bot para conectar de novo.", className: "bg-closed-soft text-closed" },
  idle: { label: "WhatsApp parado", hint: "O bot está desligado. Abra o painel do bot para iniciar.", className: "bg-brand-soft text-ink" },
  error: { label: "WhatsApp com erro", hint: "Abra o painel do bot para ver o que houve.", className: "bg-closed-soft text-closed" },
};

/** Resumo do WhatsApp no início do painel, com atalho para controlar o bot e as conversas. */
export function ManhiaWhatsappStatus() {
  const [instances, setInstances] = useState<Instance[] | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/manhia/bot/instances", { cache: "no-store" });
      const data = (await response.json().catch(() => null)) as Instance[] | { error?: string } | null;
      if (!response.ok || !Array.isArray(data)) throw new Error("falha");
      setInstances(data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void refresh(), 0);
    const interval = window.setInterval(() => void refresh(), 15000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [refresh]);

  const main = instances?.find((item) => item.status === "connected") ?? instances?.[0];
  const ui = failed
    ? { label: "Não consegui ver o WhatsApp", hint: "Confira se o serviço do bot está no ar.", className: "bg-closed-soft text-closed" }
    : main
      ? (STATUS_UI[main.status] ?? { label: `WhatsApp: ${main.status}`, hint: "", className: "bg-brand-soft text-ink" })
      : instances
        ? { label: "Nenhum WhatsApp cadastrado", hint: "Cadastre um número no painel do bot.", className: "bg-brand-soft text-ink" }
        : { label: "Verificando o WhatsApp…", hint: "", className: "bg-brand-soft text-ink" };

  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-6 gap-y-1 rounded-xl px-4 py-2", ui.className)}>
      <div className="flex items-center gap-3">
        <MessageCircle className="size-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-bold">{ui.label}</p>
          {ui.hint ? <p className="text-sm">{ui.hint}</p> : null}
        </div>
      </div>
      <Link
        href="/manhia/bot"
        className="inline-flex min-h-11 items-center text-sm font-bold underline-offset-4 hover:underline md:min-h-9"
      >
        Abrir conversas
      </Link>
    </div>
  );
}
