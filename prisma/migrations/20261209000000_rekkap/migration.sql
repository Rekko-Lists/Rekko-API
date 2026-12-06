-- Rekkaps: el resumen ya calculado de un usuario para una temporada (o un
-- ano, con season NULL... se guarda como 'year'). Una fila pequena por
-- usuario y periodo.
CREATE TABLE "rekkap" (
    "rekkap_id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "period" VARCHAR(8) NOT NULL,
    "data" JSONB NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rekkap_pkey" PRIMARY KEY ("rekkap_id")
);
CREATE UNIQUE INDEX "rekkap_user_id_year_period_key" ON "rekkap"("user_id", "year", "period");
ALTER TABLE "rekkap" ADD CONSTRAINT "rekkap_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
