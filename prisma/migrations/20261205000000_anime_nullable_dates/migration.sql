-- MyAnimeList no publica fecha de inicio/fin para muchos animes
-- anunciados o en emision. Hasta ahora se guardaba la fecha de
-- importacion; ahora se guarda NULL.
ALTER TABLE "anime" ALTER COLUMN "start_date" DROP NOT NULL;
ALTER TABLE "anime" ALTER COLUMN "end_date" DROP NOT NULL;

-- Limpia las fechas inventadas: las reales de MAL son siempre a
-- medianoche UTC; las de importacion llevan hora del dia.
UPDATE "anime" SET "start_date" = NULL
WHERE "start_date"::time <> '00:00:00';
UPDATE "anime" SET "end_date" = NULL
WHERE "end_date"::time <> '00:00:00';
