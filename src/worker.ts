import 'dotenv/config';
import { createServer } from 'http';
import { Job, Worker } from 'bullmq';
import { container } from './infraestructure/container/container';
import { prisma } from './infraestructure/database/prisma.client';
import {
    ANIME_DISCOVER_QUEUE,
    ANIME_REFRESH_QUEUE,
    AnimeRefreshJobData,
    MAIL_QUEUE,
    MailJobData,
    NEWS_QUEUE,
    REKKAP_QUEUE,
    DISCORD_QUEUE,
    getDiscordQueue,
    enqueueAnimeRefresh,
    getAnimeDiscoverQueue,
    getAnimeRefreshQueue,
    getNewsQueue,
    getRekkapQueue,
    getQueueConnection,
    isQueueEnabled
} from './infraestructure/queue/queues';
import { refreshStaleAnime } from './services/anime/refreshStaleAnimes.service';
import {
    seasonOf,
    seasonRange
} from './services/rekkap/rekkap.service';

/**
 * Proceso worker: consume las colas BullMQ fuera de la API.
 *
 *   - mail:           entrega de emails con reintentos.
 *   - anime-refresh:  refresco de un anime contra MyAnimeList, y un
 *                     barrido periodico que encola los caducados para
 *                     que el catalogo se actualice sin depender de visitas.
 *   - anime-discover: descubre animes nuevos (upcoming, en emision,
 *                     proximas temporadas). Cola propia para que una
 *                     importacion larga no bloquee los refrescos.
 *   - news:           noticias de MyAnimeList, una vez al dia.
 *   - rekkap:         la ultima semana de cada temporada, calcula el
 *                     rekkap de quien tiene lista.
 */

const SWEEP_JOB = 'sweep-stale';
const SWEEP_EVERY_MS = 10 * 60 * 1000;
// A ~1 anime/1.2s el worker drena 500 en 10 min; 200 deja margen.
const SWEEP_BATCH = 200;

const DISCOVER_JOB = 'discover-new';
const DISCOVER_EVERY_MS = 6 * 60 * 60 * 1000;

const NEWS_JOB = 'refresh-news';
// Todos los dias a las 02:00, hora de Madrid.
const NEWS_CRON = '0 2 * * *';
const NEWS_TZ = 'Europe/Madrid';

const REKKAP_JOB = 'season-rekkaps';
const DISCORD_JOB = 'episode-notices';
// Cada 10 minutos: un aviso sale como mucho 10 minutos tarde.
const DISCORD_EVERY_MS = 10 * 60 * 1000;
// Cada dia a las 04:00; solo trabaja la ultima semana de la temporada.
const REKKAP_CRON = '0 4 * * *';
const REKKAP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

async function sweepStaleAnimes(): Promise<number> {
    const stale = await prisma.anime.findMany({
        where: { nextUpdate: { lt: new Date() } },
        orderBy: { nextUpdate: 'asc' },
        take: SWEEP_BATCH,
        select: { malId: true }
    });

    await enqueueAnimeRefresh(
        stale.map((a: { malId: number }) => a.malId)
    );
    return stale.length;
}

async function main(): Promise<void> {
    if (!isQueueEnabled()) {
        console.error(
            '[worker] REDIS_URL is not set; nothing to do.'
        );
        process.exit(1);
    }

    const connection = getQueueConnection();
    const { repositories, services, externalServices } =
        container;

    const mailWorker = new Worker<MailJobData>(
        MAIL_QUEUE,
        async (job) => {
            await externalServices.emailHandler.deliver(
                job.data
            );
        },
        { connection, concurrency: 2 }
    );

    const animeWorker = new Worker<AnimeRefreshJobData>(
        ANIME_REFRESH_QUEUE,
        async (job: Job<AnimeRefreshJobData>) => {
            if (job.name === SWEEP_JOB) {
                const count = await sweepStaleAnimes();
                if (count > 0) {
                    console.log(
                        `[worker] sweep enqueued ${count} stale animes`
                    );
                }
                return;
            }

            // Restos de cuando el descubrimiento vivia en esta cola.
            if (typeof job.data?.malId !== 'number') return;

            await refreshStaleAnime(
                job.data.malId,
                services.mal,
                repositories.anime,
                repositories.animeRelation
            );
        },
        {
            connection,
            // Un refresh a la vez y como mucho uno cada 1.2s: respeta el
            // rate limit de MAL y el pool pequeno de Postgres.
            concurrency: 1,
            limiter: { max: 1, duration: 1200 }
        }
    );

    const discoverWorker = new Worker(
        ANIME_DISCOVER_QUEUE,
        async () => {
            const result =
                await services.anime.discoverNewAnimesFromMal();
            console.log(
                `[worker] discover: ${result.saved} new of ${result.seen} seen (${result.failedSources} sources failed)`
            );
        },
        // Puede tardar decenas de minutos la primera vez.
        {
            connection,
            concurrency: 1,
            lockDuration: 5 * 60 * 1000
        }
    );

    const newsWorker = new Worker(
        NEWS_QUEUE,
        async () => {
            // Aprovecha la pasada diaria: caduca avisos, sanciones y
            // reportes viejos y borra las cuentas baneadas hace un mes.
            try {
                const cleaned = await services.sanction.cleanup();
                console.log(
                    `[worker] moderation cleanup: ${JSON.stringify(cleaned)}`
                );
                const chat = await services.communityChat.cleanup();
                if (chat > 0) {
                    console.log(`[worker] chat cleanup: ${chat} messages`);
                }
            } catch (err) {
                console.error(
                    '[worker] moderation cleanup failed:',
                    (err as Error).message
                );
            }
            const result = await services.news.refreshFromMal();
            console.log(
                `[worker] news: ${result.saved} new of ${result.seen} seen`
            );
        },
        { connection, concurrency: 1 }
    );

    const rekkapWorker = new Worker(
        REKKAP_QUEUE,
        async () => {
            const now = new Date();
            const { year, season } = seasonOf(now);
            const { to } = seasonRange(year, season);
            if (to.getTime() - now.getTime() > REKKAP_WINDOW_MS) return;
            // La ultima semana de otono es tambien la del recap anual.
            const withYear = season === 'fall';

            const userIds = await services.rekkap.usersWithList();
            let done = 0;
            // De uno en uno: son consultas pequenas y no hay prisa.
            for (const userId of userIds) {
                try {
                    await services.rekkap.refreshSeason(
                        userId,
                        year,
                        season
                    );
                    if (withYear) {
                        await services.rekkap.refreshSeason(
                            userId,
                            year,
                            'year'
                        );
                    }
                    done++;
                } catch (err) {
                    console.error(
                        `[worker] rekkap for user ${userId} failed:`,
                        (err as Error).message
                    );
                }
            }
            console.log(
                `[worker] rekkap ${season} ${year}: ${done} of ${userIds.length} users`
            );
        },
        { connection, concurrency: 1, lockDuration: 5 * 60 * 1000 }
    );

    const discordWorker = new Worker(
        DISCORD_QUEUE,
        async () => {
            const sent = await services.discord.sendEpisodeNotices();
            if (sent > 0) {
                console.log(`[worker] discord: ${sent} episode notices`);
            }
        },
        { connection, concurrency: 1 }
    );

    for (const worker of [
        discordWorker,
        mailWorker,
        animeWorker,
        discoverWorker,
        newsWorker,
        rekkapWorker
    ]) {
        worker.on('failed', (job, err) => {
            console.error(
                `[worker] ${worker.name} job ${job?.id} failed: ${err.message}`
            );
        });
        worker.on('error', (err) => {
            console.error(
                `[worker] ${worker.name} error:`,
                err.message
            );
        });
    }

    await getAnimeRefreshQueue().upsertJobScheduler(
        SWEEP_JOB,
        { every: SWEEP_EVERY_MS },
        { name: SWEEP_JOB }
    );

    // Limpia el scheduler de cuando el descubrimiento vivia en la cola
    // de refrescos.
    await getAnimeRefreshQueue().removeJobScheduler(
        DISCOVER_JOB
    );

    await getAnimeDiscoverQueue().upsertJobScheduler(
        DISCOVER_JOB,
        { every: DISCOVER_EVERY_MS },
        { name: DISCOVER_JOB }
    );

    // El scheduler espera al primer intervalo; lanzamos uno al arrancar.
    await getAnimeDiscoverQueue().add(
        DISCOVER_JOB,
        {},
        { jobId: 'discover-on-boot' }
    );

    await getNewsQueue().upsertJobScheduler(
        NEWS_JOB,
        { pattern: NEWS_CRON, tz: NEWS_TZ },
        { name: NEWS_JOB }
    );

    // Una pasada al arrancar: una base de datos nueva tiene noticias
    // sin esperar a las 02:00. Si la pasada del arranque anterior fallo,
    // sigue guardada con el mismo jobId y bloquearia esta: se quita antes
    // (no hace nada si esta en curso).
    await getNewsQueue().remove('news-on-boot');
    await getNewsQueue().add(
        NEWS_JOB,
        {},
        { jobId: 'news-on-boot' }
    );

    await getRekkapQueue().upsertJobScheduler(
        REKKAP_JOB,
        { pattern: REKKAP_CRON, tz: NEWS_TZ },
        { name: REKKAP_JOB }
    );

    await getDiscordQueue().upsertJobScheduler(
        DISCORD_JOB,
        { every: DISCORD_EVERY_MS },
        { name: DISCORD_JOB }
    );

    console.log(
        `[worker] ready: ${MAIL_QUEUE}, ${ANIME_REFRESH_QUEUE}, ${ANIME_DISCOVER_QUEUE}, ${NEWS_QUEUE} (sweep every ${SWEEP_EVERY_MS / 60000} min)`
    );

    // Los hosts que exigen healthcheck HTTP (Railway) inyectan PORT.
    if (process.env.PORT) {
        createServer((_req, res) => {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('worker ok');
        }).listen(Number(process.env.PORT), '0.0.0.0');
    }

    const shutdown = async (): Promise<void> => {
        console.log('[worker] shutting down');
        await Promise.all([
            mailWorker.close(),
            animeWorker.close(),
            discoverWorker.close(),
            newsWorker.close(),
            rekkapWorker.close(),
            discordWorker.close()
        ]);
        await prisma.$disconnect();
        process.exit(0);
    };
    process.on('SIGTERM', () => void shutdown());
    process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
    console.error('[worker] fatal:', err);
    process.exit(1);
});
