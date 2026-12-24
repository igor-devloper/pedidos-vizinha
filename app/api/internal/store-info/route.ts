import { NextResponse } from "next/server";

import { getFullStoreStatus } from "@/lib/business-hours";
import { DELIVERY_AREA_DESCRIPTION, DELIVERY_CITY, DELIVERY_FEES } from "@/lib/delivery";
import { getDisponibilidade } from "@/lib/estoque-service";
import { hasValidInternalAuthorization } from "@/lib/internal-auth";
import { buildStoreInfo, describeWeeklyHours } from "@/lib/whatsapp-schedule";

// Horários e regras de funcionamento da loja: fonte única para o bot do WhatsApp.
export async function GET(request: Request) {
  if (!hasValidInternalAuthorization(request)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const [settings, disponibilidade] = await Promise.all([getFullStoreStatus(), getDisponibilidade()]);
  return NextResponse.json({
    ...buildStoreInfo({
      operationSchedule: settings.operationSchedule,
      minimumLeadHours: settings.minimumLeadHours,
      storeOpenManually: !settings.closedByOwner,
    }),
    // Com o estoque ligado, o bot só oferece e anota até o que está livre.
    estoque: disponibilidade.limites ? { esgotados: disponibilidade.unavailableFlavors, livres: disponibilidade.limites } : null,
    allowMultipleOrdersPerSlot: settings.allowMultipleOrdersPerSlot,
    weekly: describeWeeklyHours(settings.operationSchedule),
    deliveryArea: `Entregamos apenas ${DELIVERY_AREA_DESCRIPTION} (${DELIVERY_CITY}). Fora dessa área, só retirada.`,
    deliveryFees: DELIVERY_FEES.map(({ label, fee, neighborhoods }) => ({ area: label, fee, neighborhoods })),
  });
}
