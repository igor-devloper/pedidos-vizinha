-- Bairros de entrega com a taxa de cada um, editados no painel. Vazio = lista padrão do código (lib/delivery.ts).
ALTER TABLE "StoreSettings" ADD COLUMN IF NOT EXISTS "deliveryAreas" JSONB;
