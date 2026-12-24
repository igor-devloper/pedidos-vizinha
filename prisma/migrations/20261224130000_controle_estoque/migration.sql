-- Controle de estoque: quanto tem de cada salgado e até que dia as encomendas saem dele.
CREATE TABLE IF NOT EXISTS "ControleEstoque" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "porEstoque" BOOLEAN NOT NULL DEFAULT false,
    "ate" TEXT NOT NULL,
    "desde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ControleEstoque_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "EstoqueSabor" (
    "nome" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "contadoEm" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EstoqueSabor_pkey" PRIMARY KEY ("nome")
);
