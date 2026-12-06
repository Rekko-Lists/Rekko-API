-- Bot de Discord por comunidad, animes seguidos y pulsaciones de "I watched it".
ALTER TABLE "community" ADD COLUMN "discord_guild_id" TEXT;
ALTER TABLE "community" ADD COLUMN "discord_guild_name" VARCHAR(100);
ALTER TABLE "community" ADD COLUMN "discord_channel_id" TEXT;

CREATE TABLE "community_anime" (
    "community_id" INTEGER NOT NULL,
    "anime_id" INTEGER NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_notice_at" TIMESTAMP(3),
    CONSTRAINT "community_anime_pkey" PRIMARY KEY ("community_id","anime_id")
);

CREATE TABLE "discord_watch_click" (
    "message_id" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "discord_watch_click_pkey" PRIMARY KEY ("message_id","user_id")
);

ALTER TABLE "community_anime" ADD CONSTRAINT "community_anime_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "community"("community_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_anime" ADD CONSTRAINT "community_anime_anime_id_fkey" FOREIGN KEY ("anime_id") REFERENCES "anime"("anime_id") ON DELETE CASCADE ON UPDATE CASCADE;
