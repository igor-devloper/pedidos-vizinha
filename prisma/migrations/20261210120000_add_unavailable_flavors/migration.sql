-- Grade de sabores do painel: lista dos sabores que acabaram (vazio = tudo disponível).
ALTER TABLE "StoreSettings" ADD COLUMN IF NOT EXISTS "unavailableFlavors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
