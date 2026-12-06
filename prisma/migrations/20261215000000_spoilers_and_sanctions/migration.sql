ALTER TABLE "post" ADD COLUMN "spoiler" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "user_sanction" (
    "sanction_id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "issuer_id" INTEGER,
    "kind" VARCHAR(12) NOT NULL,
    "reason" VARCHAR(24) NOT NULL,
    "note" VARCHAR(280),
    "post_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "lifted_at" TIMESTAMP(3),
    "acknowledged_at" TIMESTAMP(3),

    CONSTRAINT "user_sanction_pkey" PRIMARY KEY ("sanction_id")
);

CREATE INDEX "user_sanction_user_id_created_at_idx" ON "user_sanction"("user_id", "created_at");

ALTER TABLE "user_sanction" ADD CONSTRAINT "user_sanction_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_sanction" ADD CONSTRAINT "user_sanction_issuer_id_fkey" FOREIGN KEY ("issuer_id") REFERENCES "user"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "user_sanction" ADD CONSTRAINT "user_sanction_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "post"("post_id") ON DELETE SET NULL ON UPDATE CASCADE;
