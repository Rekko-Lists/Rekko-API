-- Reportes de posts: uno por usuario y post, borrados al resolverse.
CREATE TABLE "post_report" (
    "report_id" SERIAL NOT NULL,
    "post_id" INTEGER NOT NULL,
    "reporter_id" INTEGER NOT NULL,
    "reason" VARCHAR(24) NOT NULL,
    "note" VARCHAR(280),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_report_pkey" PRIMARY KEY ("report_id")
);

CREATE UNIQUE INDEX "post_report_post_id_reporter_id_key" ON "post_report"("post_id", "reporter_id");
CREATE INDEX "post_report_reporter_id_created_at_idx" ON "post_report"("reporter_id", "created_at");

ALTER TABLE "post_report" ADD CONSTRAINT "post_report_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "post"("post_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "post_report" ADD CONSTRAINT "post_report_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "user"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
