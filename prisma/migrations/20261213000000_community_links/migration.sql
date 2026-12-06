-- Enlaces de la comunidad (su web, redes, lo que quiera fijar).
CREATE TABLE "community_link" (
    "link_id" SERIAL NOT NULL,
    "community_id" INTEGER NOT NULL,
    "label" VARCHAR(32) NOT NULL,
    "url" VARCHAR(300) NOT NULL,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "community_link_pkey" PRIMARY KEY ("link_id")
);

CREATE INDEX "community_link_community_id_idx" ON "community_link"("community_id");

ALTER TABLE "community_link" ADD CONSTRAINT "community_link_community_id_fkey"
    FOREIGN KEY ("community_id") REFERENCES "community"("community_id") ON DELETE CASCADE ON UPDATE CASCADE;
