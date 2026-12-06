-- Moderacion de comunidades: reportes y comunidades inhabilitadas por el equipo.
ALTER TABLE "community" ADD COLUMN "disabled_at" TIMESTAMP(3);
ALTER TABLE "community" ADD COLUMN "disabled_reason" VARCHAR(280);
ALTER TABLE "community" ADD COLUMN "disabled_by_id" INTEGER;

ALTER TABLE "community" ADD CONSTRAINT "community_disabled_by_id_fkey"
    FOREIGN KEY ("disabled_by_id") REFERENCES "user"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "community_report" (
    "report_id" SERIAL NOT NULL,
    "community_id" INTEGER NOT NULL,
    "reporter_id" INTEGER NOT NULL,
    "reason" VARCHAR(24) NOT NULL,
    "note" VARCHAR(280),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "community_report_pkey" PRIMARY KEY ("report_id")
);

CREATE UNIQUE INDEX "community_report_community_id_reporter_id_key" ON "community_report"("community_id", "reporter_id");
CREATE INDEX "community_report_reporter_id_created_at_idx" ON "community_report"("reporter_id", "created_at");

ALTER TABLE "community_report" ADD CONSTRAINT "community_report_community_id_fkey"
    FOREIGN KEY ("community_id") REFERENCES "community"("community_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_report" ADD CONSTRAINT "community_report_reporter_id_fkey"
    FOREIGN KEY ("reporter_id") REFERENCES "user"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
