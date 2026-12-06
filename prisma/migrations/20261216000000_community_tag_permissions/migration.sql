ALTER TABLE "community_tag" ADD COLUMN "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "community_tag" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- El rol MOD pasa a ser una tag "Moderator" con todos los permisos, puesta
-- la primera. Las demas tags bajan un puesto para dejarle sitio.
UPDATE "community_tag" SET "position" = "position" + 1
WHERE "community_id" IN (SELECT DISTINCT "community_id" FROM "community_member" WHERE "role" = 'MOD');

INSERT INTO "community_tag" ("community_id", "name", "color", "position", "permissions")
SELECT DISTINCT m."community_id", 'Moderator', '#7CB518', 0, ARRAY['MEMBERS', 'CONTENT', 'CUSTOMIZE', 'TAGS']
FROM "community_member" m
WHERE m."role" = 'MOD'
ON CONFLICT ("community_id", "name") DO UPDATE
SET "permissions" = EXCLUDED."permissions", "position" = 0;

INSERT INTO "community_member_tag" ("community_id", "user_id", "tag_id")
SELECT m."community_id", m."user_id", t."tag_id"
FROM "community_member" m
JOIN "community_tag" t ON t."community_id" = m."community_id" AND t."name" = 'Moderator'
WHERE m."role" = 'MOD'
ON CONFLICT DO NOTHING;

UPDATE "community_member" SET "role" = 'MEMBER' WHERE "role" = 'MOD';
