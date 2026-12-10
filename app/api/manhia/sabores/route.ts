import { NextResponse } from "next/server";

import { isManhiaRequestAuthenticated } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { DEFAULT_OPERATION_SCHEDULE } from "@/lib/site-config";
import { flavorKey, normalizeUnavailableFlavors } from "@/lib/flavor-availability";

// Grade de sabores do painel: um toque marca que o sabor acabou (ou voltou).
// O site esconde o sabor, o checkout recusa e o bot avisa que acabou.

async function readList() {
  const row = await prisma.storeSettings.findUnique({
    where: { id: "singleton" },
    select: { unavailableFlavors: true },
  });
  return normalizeUnavailableFlavors(row?.unavailableFlavors);
}

async function writeList(unavailableFlavors: string[]) {
  const settings = await prisma.storeSettings.upsert({
    where: { id: "singleton" },
    update: { unavailableFlavors },
    create: {
      id: "singleton",
      isOpen: true,
      minimumLeadHours: 2,
      allowMultipleOrdersPerSlot: false,
      operationSchedule: DEFAULT_OPERATION_SCHEDULE,
      siteTheme: "PADRAO",
      unavailableFlavors,
    },
    select: { unavailableFlavors: true },
  });
  return normalizeUnavailableFlavors(settings.unavailableFlavors);
}

export async function PATCH(req: Request) {
  if (!isManhiaRequestAuthenticated(req)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      nome?: string;
      disponivel?: boolean;
      /** "disponiveis": volta tudo ao normal (começo do dia). Lista: marca só esses como esgotados. */
      todos?: "disponiveis";
      esgotados?: string[];
    } | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Payload inválido." }, { status: 400 });
    }

    if (body.todos === "disponiveis") {
      return NextResponse.json({ unavailableFlavors: await writeList([]) });
    }

    if (Array.isArray(body.esgotados)) {
      return NextResponse.json({ unavailableFlavors: await writeList(normalizeUnavailableFlavors(body.esgotados)) });
    }

    const nome = typeof body.nome === "string" ? body.nome.trim() : "";
    if (!nome || typeof body.disponivel !== "boolean") {
      return NextResponse.json({ error: "Informe o sabor e se ele está disponível." }, { status: 400 });
    }

    const current = await readList();
    const key = flavorKey(nome);
    const rest = current.filter((entry) => flavorKey(entry) !== key);
    const next = body.disponivel ? rest : [...rest, nome];

    return NextResponse.json({ unavailableFlavors: await writeList(next) });
  } catch (error) {
    console.error("PATCH /api/manhia/sabores error", error);
    return NextResponse.json({ error: "Não foi possível salvar o sabor." }, { status: 500 });
  }
}
