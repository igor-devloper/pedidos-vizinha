import type { CustomerOrder } from "./agent/customer-orders.js";
import { db } from "./db.js";

// DDD + 8 últimos dígitos: o site grava "(83) 98888-7777", o bot grava "558388887777" (com ou sem o 9).
const LOCAL_PHONE = (value: string) => `regexp_replace(regexp_replace(coalesce(${value}, ''), '\\D', '', 'g'), '^55(?=\\d{10,11}$)', '')`;

const SQL = `
  WITH pedidos AS (
    SELECT o.*, ${LOCAL_PHONE(`o."customerPhone"`)} AS digits FROM "Order" o
    WHERE o."status" <> 'CANCELLED'
      -- scheduledAt guarda o relógio da loja como se fosse UTC.
      AND o."scheduledAt" >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo')
      AND (o."status" <> 'PENDING' OR o."createdAt" AT TIME ZONE 'UTC' > now() - interval '24 hours')
  ), cliente AS (SELECT ${LOCAL_PHONE("$1::text")} AS digits)
  SELECT coalesce(p."code", upper(left(p."id", 10))) AS code, p."status"::text AS status,
         to_char(p."scheduledAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "scheduledAt",
         p."fulfillmentType", p."deliveryAddress", p."deliveryNeighborhood", p."totalAmount"::float8 AS total,
         p."paymentPercentage", (p."saldoPagoAt" IS NOT NULL) AS "saldoPago",
         (SELECT coalesce(json_agg(json_build_object('nome', i."productName", 'quantidade', i."quantity", 'sabores', i."selectedItems")), '[]'::json)
          FROM "OrderItem" i WHERE i."orderId" = p."id") AS itens
  FROM pedidos p, cliente c
  WHERE length(c.digits) IN (10, 11) AND length(p.digits) IN (10, 11)
    AND left(p.digits, 2) = left(c.digits, 2) AND right(p.digits, 8) = right(c.digits, 8)
  ORDER BY p."scheduledAt" LIMIT 5`;

/** Pedidos de hoje em diante deste telefone, feitos no site, no painel ou no WhatsApp. */
export async function listUpcomingOrders(phone: string | null | undefined): Promise<CustomerOrder[]> {
  if (!db || !phone) return [];
  const { rows } = await db.query<CustomerOrder>(SQL, [phone]);
  return rows;
}
