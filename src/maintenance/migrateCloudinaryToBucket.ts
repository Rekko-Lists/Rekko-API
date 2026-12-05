import 'dotenv/config';
import { writeFileSync } from 'fs';
import { prisma } from '../infraestructure/database/prisma.client';
import {
    BucketHandler,
    isBucketEnabled,
    isValidMediaKey,
    mediaUrl
} from '../infraestructure/services/storage/bucket.service';

/**
 * Copia al bucket todo lo que la base de datos referencia en Cloudinary
 * (imagenes de usuario, fotos de posts, ficheros de challenges) y
 * reescribe las URLs para que apunten a `/media/<key>`.
 *
 *   npm run media:migrate              -> simulacro, no cambia nada
 *   npm run media:migrate -- --apply   -> copia y reescribe
 *   ... --log=/ruta/mapa.json          -> guarda el mapa url vieja -> nueva
 *
 * Nunca borra nada de Cloudinary. La clave en el bucket es el mismo
 * public id de Cloudinary, asi que las columnas `*_public_id` no cambian.
 * Se puede relanzar: lo ya migrado se salta.
 */

const CLOUDINARY_PREFIX = 'https://res.cloudinary.com/';
const APPLY = process.argv.includes('--apply');
const LOG_PATH = process.argv
    .find((a) => a.startsWith('--log='))
    ?.slice('--log='.length);

const mapping: Record<string, string> = {};
const failures: { url: string; reason: string }[] = [];
let bucket: BucketHandler | null = null;

function isCloudinaryUrl(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.startsWith(CLOUDINARY_PREFIX)
    );
}

/** `.../upload/v123/posts/4/postImage/abc.webp` -> `posts/4/postImage/abc` */
function keyFromUrl(url: string): string | null {
    const match = /\/upload\/(?:v[0-9]+\/)?(.+)$/.exec(
        new URL(url).pathname
    );
    if (!match) return null;
    const key = decodeURIComponent(match[1]).replace(
        /\.[A-Za-z0-9]+$/,
        ''
    );
    return isValidMediaKey(key) ? key : null;
}

/** Copia una URL de Cloudinary al bucket y devuelve la URL nueva. */
async function migrateUrl(url: string): Promise<string | null> {
    if (mapping[url]) return mapping[url];

    const key = keyFromUrl(url);
    if (!key) {
        failures.push({ url, reason: 'unexpected url format' });
        return null;
    }

    if (APPLY) {
        try {
            const response = await fetch(url);
            if (!response.ok) {
                failures.push({
                    url,
                    reason: `download ${response.status}`
                });
                return null;
            }
            const body = Buffer.from(await response.arrayBuffer());
            bucket ??= new BucketHandler();
            await bucket.putObject(
                key,
                body,
                response.headers.get('content-type') ||
                    'application/octet-stream'
            );
        } catch (error) {
            failures.push({
                url,
                reason: (error as Error).message
            });
            return null;
        }
    }

    mapping[url] = mediaUrl(key);
    return mapping[url];
}

/** Reemplaza las URLs de Cloudinary dentro de un JSON arbitrario. */
async function migrateJson(
    value: unknown
): Promise<{ value: unknown; changed: boolean }> {
    if (isCloudinaryUrl(value)) {
        const next = await migrateUrl(value);
        return next
            ? { value: next, changed: true }
            : { value, changed: false };
    }
    if (Array.isArray(value)) {
        let changed = false;
        const out = [];
        for (const item of value) {
            const r = await migrateJson(item);
            changed ||= r.changed;
            out.push(r.value);
        }
        return { value: out, changed };
    }
    if (value && typeof value === 'object') {
        let changed = false;
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) {
            const r = await migrateJson(v);
            changed ||= r.changed;
            out[k] = r.value;
        }
        return { value: out, changed };
    }
    return { value, changed: false };
}

async function main(): Promise<void> {
    if (!isBucketEnabled()) {
        throw new Error('MEDIA_BUCKET* / MEDIA_PUBLIC_URL are not set');
    }
    console.log(
        `[media-migrate] ${APPLY ? 'APPLY' : 'dry run'} -> ${mediaUrl('')}`
    );
    const counts = { users: 0, posts: 0, challenges: 0 };

    const imageFields = [
        'profileImage',
        'bannerImage',
        'backgroundImage'
    ] as const;
    const users = await prisma.user.findMany({
        where: {
            OR: imageFields.map((f) => ({
                [f]: { startsWith: CLOUDINARY_PREFIX }
            }))
        },
        select: {
            userId: true,
            profileImage: true,
            bannerImage: true,
            backgroundImage: true
        }
    });
    for (const user of users) {
        const data: Record<string, string> = {};
        for (const field of imageFields) {
            const current = user[field];
            if (!isCloudinaryUrl(current)) continue;
            const next = await migrateUrl(current);
            if (next) {
                data[field] = next;
                counts.users++;
            }
        }
        if (APPLY && Object.keys(data).length > 0) {
            await prisma.user.update({
                where: { userId: user.userId },
                data
            });
        }
    }

    const posts = await prisma.post.findMany({
        where: { photo: { startsWith: CLOUDINARY_PREFIX } },
        select: { postId: true, photo: true }
    });
    for (const post of posts) {
        const next = await migrateUrl(post.photo!);
        if (!next) continue;
        counts.posts++;
        if (APPLY) {
            await prisma.post.update({
                where: { postId: post.postId },
                data: { photo: next }
            });
        }
    }

    const challenges = await prisma.challenge.findMany({
        select: { challengeId: true, data: true }
    });
    for (const challenge of challenges) {
        const result = await migrateJson(challenge.data);
        if (!result.changed) continue;
        counts.challenges++;
        if (APPLY) {
            await prisma.challenge.update({
                where: { challengeId: challenge.challengeId },
                data: { data: result.value as any }
            });
        }
    }

    console.log(
        `[media-migrate] files: ${Object.keys(mapping).length} | user images: ${counts.users} | posts: ${counts.posts} | challenges: ${counts.challenges} | failed: ${failures.length}`
    );
    for (const failure of failures) {
        console.log(`  failed: ${failure.url} (${failure.reason})`);
    }
    if (LOG_PATH) {
        writeFileSync(
            LOG_PATH,
            JSON.stringify({ mapping, failures }, null, 2)
        );
        console.log(`[media-migrate] map written to ${LOG_PATH}`);
    }
}

main()
    .catch((error) => {
        console.error('[media-migrate] fatal:', error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
