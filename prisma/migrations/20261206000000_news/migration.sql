-- Noticias de MyAnimeList guardadas en nuestra base de datos. Las
-- refresca el worker una vez al dia; el front ya no depende de Jikan.
CREATE TABLE "news" (
    "id" SERIAL NOT NULL,
    "mal_news_id" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "image_url" TEXT,
    "author" TEXT,
    "published_at" TIMESTAMP(3) NOT NULL,
    "comments_count" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "related_mal_ids" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "news_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "news_mal_news_id_key" ON "news"("mal_news_id");
CREATE UNIQUE INDEX "news_url_key" ON "news"("url");
CREATE INDEX "news_published_at_idx" ON "news"("published_at" DESC);
