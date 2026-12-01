CREATE TABLE "post_image_cleanup" (
    "id" SERIAL NOT NULL,
    "post_id" INTEGER NOT NULL,
    "user_id" INTEGER,
    "photo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lock_token" TEXT,
    "locked_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "post_image_cleanup_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "post_image_cleanup_post_id_key" ON "post_image_cleanup"("post_id");
CREATE INDEX "post_image_cleanup_status_next_attempt_at_idx" ON "post_image_cleanup"("status", "next_attempt_at");
