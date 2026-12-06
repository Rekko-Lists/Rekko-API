ALTER TABLE "community" ADD COLUMN "chat_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "community" ADD COLUMN "chat_slowmode" INTEGER NOT NULL DEFAULT 10;

CREATE TABLE "community_chat_message" (
    "message_id" SERIAL NOT NULL,
    "community_id" INTEGER NOT NULL,
    "user_id" INTEGER,
    "body" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_chat_message_pkey" PRIMARY KEY ("message_id")
);

CREATE INDEX "community_chat_message_community_id_message_id_idx" ON "community_chat_message"("community_id", "message_id");
CREATE INDEX "community_chat_message_community_id_user_id_message_id_idx" ON "community_chat_message"("community_id", "user_id", "message_id");

ALTER TABLE "community_chat_message" ADD CONSTRAINT "community_chat_message_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "community"("community_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_chat_message" ADD CONSTRAINT "community_chat_message_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;
