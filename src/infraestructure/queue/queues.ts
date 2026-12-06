import { ConnectionOptions, Queue } from 'bullmq';

/**
 * Colas BullMQ para el trabajo pesado o lento (emails, lecturas de
 * MyAnimeList). Las consume el proceso `src/worker.ts`, no la API.
 *
 * Todo es opcional: sin `REDIS_URL` las colas quedan desactivadas y la
 * API hace el trabajo en su propio proceso, como antes.
 */

export const MAIL_QUEUE = 'mail';
export const ANIME_REFRESH_QUEUE = 'anime-refresh';
// Cola aparte: una importacion larga no debe bloquear los refrescos.
export const ANIME_DISCOVER_QUEUE = 'anime-discover';
// Noticias de MyAnimeList: un scrape al dia.
export const NEWS_QUEUE = 'news';
// Rekkaps: se precalculan los ultimos dias de cada temporada.
export const REKKAP_QUEUE = 'rekkap';
// Avisos de episodio del bot de Discord.
export const DISCORD_QUEUE = 'discord';

export interface MailJobData {
    from: string;
    to: string;
    subject: string;
    html: string;
}

export interface AnimeRefreshJobData {
    malId: number;
}

export function isQueueEnabled(): boolean {
    return Boolean(process.env.REDIS_URL?.trim());
}

export function getQueueConnection(): ConnectionOptions {
    return {
        url: process.env.REDIS_URL!.trim(),
        // BullMQ lo exige para los comandos bloqueantes del worker.
        maxRetriesPerRequest: null
    };
}

let mailQueue: Queue<MailJobData> | null = null;
let animeRefreshQueue: Queue<AnimeRefreshJobData> | null = null;

export function getMailQueue(): Queue<MailJobData> {
    mailQueue ??= new Queue<MailJobData>(MAIL_QUEUE, {
        connection: getQueueConnection(),
        defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 30_000 },
            removeOnComplete: { age: 24 * 3600, count: 1000 },
            removeOnFail: { age: 7 * 24 * 3600 }
        }
    });
    return mailQueue;
}

export function getAnimeRefreshQueue(): Queue<AnimeRefreshJobData> {
    animeRefreshQueue ??= new Queue<AnimeRefreshJobData>(
        ANIME_REFRESH_QUEUE,
        {
            connection: getQueueConnection(),
            defaultJobOptions: {
                // Si MAL falla, refreshStaleAnime ya retrasa nextUpdate
                // 30 min; el barrido periodico lo volvera a encolar.
                attempts: 1,
                removeOnComplete: true,
                removeOnFail: { age: 24 * 3600, count: 500 }
            }
        }
    );
    return animeRefreshQueue;
}

let animeDiscoverQueue: Queue | null = null;

export function getAnimeDiscoverQueue(): Queue {
    animeDiscoverQueue ??= new Queue(ANIME_DISCOVER_QUEUE, {
        connection: getQueueConnection(),
        defaultJobOptions: {
            attempts: 1,
            removeOnComplete: true,
            removeOnFail: { age: 24 * 3600, count: 50 }
        }
    });
    return animeDiscoverQueue;
}

let newsQueue: Queue | null = null;

let rekkapQueue: Queue | undefined;

export function getRekkapQueue(): Queue {
    rekkapQueue ??= new Queue(REKKAP_QUEUE, {
        connection: getQueueConnection(),
        defaultJobOptions: {
            attempts: 1,
            removeOnComplete: true,
            removeOnFail: { age: 24 * 3600, count: 50 }
        }
    });
    return rekkapQueue;
}

let discordQueue: Queue | undefined;

export function getDiscordQueue(): Queue {
    discordQueue ??= new Queue(DISCORD_QUEUE, {
        connection: getQueueConnection(),
        defaultJobOptions: {
            attempts: 1,
            removeOnComplete: true,
            removeOnFail: { age: 24 * 3600, count: 50 }
        }
    });
    return discordQueue;
}

export function getNewsQueue(): Queue {
    newsQueue ??= new Queue(NEWS_QUEUE, {
        connection: getQueueConnection(),
        defaultJobOptions: {
            // Si MAL falla hoy, el cron de manana lo reintenta.
            attempts: 1,
            removeOnComplete: true,
            removeOnFail: { age: 24 * 3600, count: 50 }
        }
    });
    return newsQueue;
}

/**
 * Encola un refresh por anime. El jobId deduplica: mientras un anime
 * este esperando o en curso, volver a encolarlo no hace nada.
 */
export async function enqueueAnimeRefresh(
    malIds: number[]
): Promise<void> {
    if (malIds.length === 0) return;

    await getAnimeRefreshQueue().addBulk(
        malIds.map((malId) => ({
            name: 'refresh',
            data: { malId },
            opts: { jobId: `anime-${malId}` }
        }))
    );
}
