import { Router } from 'express';
import {
    BucketHandler,
    isBucketEnabled,
    isValidMediaKey
} from '../../services/storage/bucket.service';

/**
 * GET /media/<key>: redirige a una URL firmada del bucket privado.
 *
 * El navegador cachea la redireccion algo menos de lo que dura la firma,
 * asi que cada imagen cuesta una peticion a la API por hora y visitante
 * como mucho; los bytes los sirve el bucket, no la API.
 */

const REDIRECT_MAX_AGE_SECONDS = 50 * 60;
const SIGNED_URL_REUSE_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 5000;

const router = Router();
const signedCache = new Map<
    string,
    { url: string; signedAt: number }
>();
let handler: BucketHandler | null = null;

router.get('/*key', async (req, res, next) => {
    try {
        if (!isBucketEnabled()) {
            res.status(404).end();
            return;
        }

        const raw = (req.params as { key: string[] | string }).key;
        const key = Array.isArray(raw) ? raw.join('/') : raw;
        if (!isValidMediaKey(key)) {
            res.status(404).end();
            return;
        }

        const cached = signedCache.get(key);
        let url = cached?.url;
        if (
            !cached ||
            Date.now() - cached.signedAt > SIGNED_URL_REUSE_MS
        ) {
            handler ??= new BucketHandler();
            url = await handler.signedUrl(key);
            if (signedCache.size >= CACHE_MAX_ENTRIES) {
                signedCache.clear();
            }
            signedCache.set(key, { url, signedAt: Date.now() });
        }

        res.set(
            'Cache-Control',
            `public, max-age=${REDIRECT_MAX_AGE_SECONDS}`
        );
        res.redirect(302, url!);
    } catch (error) {
        next(error);
    }
});

export default router;
