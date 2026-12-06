-- Comunidades: espacios con sus miembros, tags, alias y posts propios.
CREATE TABLE "community" (
    "community_id" SERIAL NOT NULL,
    "slug" VARCHAR(40) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(500),
    "rules" VARCHAR(2000),
    "icon" TEXT,
    "icon_public_id" TEXT,
    "banner" TEXT,
    "banner_public_id" TEXT,
    "accent_color" VARCHAR(7),
    "plan" VARCHAR(16) NOT NULL DEFAULT 'FREE',
    "owner_id" INTEGER NOT NULL,
    "discord_webhook_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "community_pkey" PRIMARY KEY ("community_id")
);
CREATE UNIQUE INDEX "community_slug_key" ON "community"("slug");

CREATE TABLE "community_member" (
    "community_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "role" VARCHAR(16) NOT NULL DEFAULT 'MEMBER',
    "alias" VARCHAR(32),
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "community_member_pkey" PRIMARY KEY ("community_id","user_id")
);
CREATE INDEX "community_member_user_id_idx" ON "community_member"("user_id");

CREATE TABLE "community_tag" (
    "tag_id" SERIAL NOT NULL,
    "community_id" INTEGER NOT NULL,
    "name" VARCHAR(24) NOT NULL,
    "color" VARCHAR(7) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "community_tag_pkey" PRIMARY KEY ("tag_id")
);
CREATE UNIQUE INDEX "community_tag_community_id_name_key" ON "community_tag"("community_id", "name");

CREATE TABLE "community_member_tag" (
    "community_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "tag_id" INTEGER NOT NULL,
    CONSTRAINT "community_member_tag_pkey" PRIMARY KEY ("community_id","user_id","tag_id")
);
CREATE INDEX "community_member_tag_tag_id_idx" ON "community_member_tag"("tag_id");

ALTER TABLE "post" ADD COLUMN "community_id" INTEGER;
CREATE INDEX "post_community_id_created_at_idx" ON "post"("community_id", "created_at");

ALTER TABLE "community" ADD CONSTRAINT "community_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "user"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_member" ADD CONSTRAINT "community_member_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "community"("community_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_member" ADD CONSTRAINT "community_member_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_tag" ADD CONSTRAINT "community_tag_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "community"("community_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_member_tag" ADD CONSTRAINT "community_member_tag_community_id_user_id_fkey" FOREIGN KEY ("community_id", "user_id") REFERENCES "community_member"("community_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_member_tag" ADD CONSTRAINT "community_member_tag_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "community_tag"("tag_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "post" ADD CONSTRAINT "post_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "community"("community_id") ON DELETE CASCADE ON UPDATE CASCADE;
