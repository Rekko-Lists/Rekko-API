-- Fechas de la lista de anime: sin ellas no se puede saber que vio alguien
-- en una temporada o en un ano (rekkaps). Las filas que ya existen se
-- quedan a NULL: no sabemos cuando ocurrieron y no hay que inventarlo.
ALTER TABLE "user_watch_anime"
    ADD COLUMN "created_at" TIMESTAMP(3),
    ADD COLUMN "updated_at" TIMESTAMP(3),
    ADD COLUMN "started_at" TIMESTAMP(3),
    ADD COLUMN "finished_at" TIMESTAMP(3),
    ADD COLUMN "dropped_at" TIMESTAMP(3);

-- Solo las filas nuevas llevan fecha de alta.
ALTER TABLE "user_watch_anime"
    ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "user_watch_anime_user_id_updated_at_idx"
    ON "user_watch_anime"("user_id", "updated_at");
