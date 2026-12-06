-- Tipo de publicacion: POST (suelta) o RECOMMENDATION (recomienda animes).
ALTER TABLE "post" ADD COLUMN "type" TEXT NOT NULL DEFAULT 'POST';

-- Hasta ahora todo post con animes relacionados era, en la practica, una
-- recomendacion.
UPDATE "post" SET "type" = 'RECOMMENDATION'
WHERE EXISTS (SELECT 1 FROM "anime_post" ap WHERE ap."post_id" = "post"."post_id");

CREATE INDEX "post_type_created_at_idx" ON "post"("type", "created_at");
