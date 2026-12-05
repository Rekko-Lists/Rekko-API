-- Popularidad en MyAnimeList (num_list_users). "members" es el contador
-- propio de Rekko y no sirve para ordenar por popularidad.
ALTER TABLE "anime" ADD COLUMN "mal_members" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "anime_mal_members_idx" ON "anime"("mal_members");
