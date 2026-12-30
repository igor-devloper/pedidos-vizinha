-- Quanto da provisão de cada pedido já saiu. Antes havia só uma data, que era apagada quando a segunda metade caía,
-- e a primeira metade voltava a contar.
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "provisionTransferred" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "Pedido" ADD COLUMN IF NOT EXISTS "provisionTransferred" DECIMAL(10,2) NOT NULL DEFAULT 0;
UPDATE "Order" SET "provisionTransferred" = "provisionAmount" WHERE "provisionTransferredAt" IS NOT NULL AND "provisionTransferred" = 0;
UPDATE "Pedido" SET "provisionTransferred" = "provisionAmount" WHERE "provisionTransferredAt" IS NOT NULL AND "provisionTransferred" = 0;
-- Pedidos em que a segunda metade caiu depois de uma transferência: a parte da primeira já tinha saído.
UPDATE "Order" o SET "provisionTransferred" = ROUND(o."provisionAmount" - o."saldoTotalCobrado" * 0.1, 2)
WHERE o."provisionTransferredAt" IS NULL AND o."provisionTransferred" = 0 AND o."saldoPagoAt" IS NOT NULL AND o."saldoTotalCobrado" IS NOT NULL
  AND o."provisionAmount" > ROUND(o."saldoTotalCobrado" * 0.1, 2) + 0.01
  AND EXISTS (
    SELECT 1 FROM "Order" lote WHERE lote."provisionTransferredAt" < o."saldoPagoAt"
      AND lote."provisionTransferredAt" > (SELECT MIN(e."createdAt") FROM "OrderEvent" e WHERE e."orderId" = o."id" AND e."event" = 'PAYMENT_APPROVED')
  );
UPDATE "Pedido" o SET "provisionTransferred" = ROUND(o."provisionAmount" - o."saldoTotalCobrado" * 0.1, 2)
WHERE o."provisionTransferredAt" IS NULL AND o."provisionTransferred" = 0 AND o."saldoPagoAt" IS NOT NULL AND o."saldoTotalCobrado" IS NOT NULL
  AND o."provisionAmount" > ROUND(o."saldoTotalCobrado" * 0.1, 2) + 0.01
  AND EXISTS (
    SELECT 1 FROM "Pedido" lote WHERE lote."provisionTransferredAt" < o."saldoPagoAt"
      AND lote."provisionTransferredAt" > (SELECT MIN(e."createdAt") FROM "OrderEvent" e WHERE e."orderId" = o."id" AND e."event" = 'PAYMENT_APPROVED')
  );

CREATE TABLE IF NOT EXISTS "ProvisaoConfig" (
  "id" TEXT NOT NULL DEFAULT 'singleton',
  "ativo" BOOLEAN NOT NULL DEFAULT false,
  "tipoChave" TEXT,
  "chave" TEXT,
  "horario" TEXT NOT NULL DEFAULT '22:00',
  "limite" DECIMAL(10,2) NOT NULL DEFAULT 500,
  "senhaErros" INTEGER NOT NULL DEFAULT 0,
  "senhaBloqueadaAte" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProvisaoConfig_pkey" PRIMARY KEY ("id")
);

INSERT INTO "ProvisaoConfig" ("id") VALUES ('singleton') ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "ProvisaoEnvio" (
  "id" TEXT NOT NULL,
  "origem" TEXT NOT NULL,
  "dia" TEXT,
  "valor" DECIMAL(10,2) NOT NULL,
  "tipoChave" TEXT,
  "chave" TEXT,
  "status" TEXT NOT NULL,
  "itens" JSONB NOT NULL DEFAULT '[]',
  "corpo" TEXT,
  "payoutId" TEXT,
  "transacaoId" TEXT,
  "tentativas" INTEGER NOT NULL DEFAULT 0,
  "motivo" TEXT,
  "avisadoEm" TIMESTAMP(3),
  "concluidoEm" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProvisaoEnvio_pkey" PRIMARY KEY ("id")
);

-- Um envio automático por dia.
CREATE UNIQUE INDEX IF NOT EXISTS "ProvisaoEnvio_dia_key" ON "ProvisaoEnvio"("dia");
CREATE INDEX IF NOT EXISTS "ProvisaoEnvio_createdAt_idx" ON "ProvisaoEnvio"("createdAt");
-- Nunca dois envios em aberto ao mesmo tempo: o banco recusa o segundo.
CREATE UNIQUE INDEX IF NOT EXISTS "ProvisaoEnvio_um_em_aberto" ON "ProvisaoEnvio"((true)) WHERE "status" IN ('ENVIANDO', 'PROCESSANDO', 'VERIFICAR');
