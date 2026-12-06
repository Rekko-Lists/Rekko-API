import { prisma } from '../../infraestructure/database/prisma.client';
import {
    NotFoundError,
    ValidationError
} from '../../exceptions/exceptions';

export const SEASONS = ['winter', 'spring', 'summer', 'fall'] as const;
export type Season = (typeof SEASONS)[number];

const SEASON_START_MONTH: Record<Season, number> = {
    winter: 0,
    spring: 3,
    summer: 6,
    fall: 9
};

// Un rekkap de la temporada en curso se recalcula como mucho cada 6 horas.
const FRESH_MS = 6 * 60 * 60 * 1000;
// Pasado este margen tras el final de la temporada, el rekkap queda fijo.
const CLOSE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
// Una serie que ya venia de antes no pudo emitir mas que esto en 13 semanas.
const MAX_EPISODES_CARRIED = 13;
// Mas que esto en un solo dia no es verlo: es apuntarlo.
const MAX_EPISODES_PER_DAY = 12;

export interface RekkapAnime {
    malId: number;
    name: string;
    img: string;
}

export interface YearSocial {
    posts: number;
    likesReceived: number;
    comments: number;
    topPost: { postId: number; title: string; likes: number } | null;
    topRecommendation:
        | (RekkapAnime & { postId: number; title: string; likes: number })
        | null;
    busiestSeason: { season: Season; count: number } | null;
}

export interface SeasonRekkap {
    version: 1;
    year: number;
    // 'year' en el recap anual.
    season: Season | 'year';
    social?: YearSocial;
    generatedAt: string;
    empty: boolean;
    totals: {
        animes: number;
        premieres: number;
        completed: number;
        watching: number;
        onHold: number;
        dropped: number;
        episodes: number;
        minutes: number;
    };
    animes: (RekkapAnime & { state: string })[];
    genres: { name: string; count: number }[];
    studios: { name: string; count: number }[];
    favorites: (RekkapAnime & { score: number })[];
    crowd: {
        mostPopular: (RekkapAnime & { members: number }) | null;
        rarest: (RekkapAnime & { members: number }) | null;
    };
    alsoWatched: (RekkapAnime & { sharedWith: number })[];
    graveyard: {
        count: number;
        commonGenre: string | null;
        items: (RekkapAnime & {
            episode: number;
            totalEpisodes: number;
        })[];
    };
}

export function seasonOf(date: Date): { year: number; season: Season } {
    const month = date.getUTCMonth();
    const season = SEASONS[Math.floor(month / 3)];
    return { year: date.getUTCFullYear(), season };
}

export function seasonRange(year: number, season: Season) {
    const from = new Date(Date.UTC(year, SEASON_START_MONTH[season], 1));
    const to = new Date(
        Date.UTC(year, SEASON_START_MONTH[season] + 3, 1)
    );
    return { from, to };
}

export function periodRange(year: number, period: Season | 'year') {
    if (period === 'year') {
        return {
            from: new Date(Date.UTC(year, 0, 1)),
            to: new Date(Date.UTC(year + 1, 0, 1))
        };
    }
    return seasonRange(year, period);
}

export function parseYear(year: unknown): number {
    const y = parseInt(String(year), 10);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
        throw new ValidationError('Invalid year', { year });
    }
    return y;
}

export function parseSeason(year: unknown, season: unknown) {
    const y = parseInt(String(year), 10);
    const s = String(season).toLowerCase() as Season;
    if (!Number.isInteger(y) || y < 2000 || y > 2100 || !SEASONS.includes(s)) {
        throw new ValidationError('Invalid season', { year, season });
    }
    return { year: y, season: s };
}

function topCounts(values: string[], limit: number) {
    const counts = new Map<string, number>();
    for (const value of values) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, limit);
}

const inRange = (date: Date | null, from: Date, to: Date) =>
    !!date && date >= from && date < to;

export class RekkapService {
    constructor(private readonly db = prisma) {}

    /**
     * Rekkap de temporada de un usuario. Devuelve el guardado si sigue
     * siendo valido; si no, lo calcula y lo guarda.
     */
    async getYear(username: string, year: number) {
        return this.getSeason(username, year, 'year');
    }

    async getSeason(
        username: string,
        year: number,
        season: Season | 'year'
    ): Promise<{
        user: { username: string; profileImage: string };
        rekkap: SeasonRekkap;
    }> {
        const user = await this.db.user.findFirst({
            where: {
                username: { equals: username, mode: 'insensitive' }
            },
            select: { userId: true, username: true, profileImage: true }
        });
        if (!user) throw new NotFoundError('User', username);

        const { from, to } = periodRange(year, season);
        if (from > new Date()) {
            throw new ValidationError(
                'That period has not started yet.'
            );
        }

        const stored = await this.db.rekkap.findUnique({
            where: {
                userId_year_period: {
                    userId: user.userId,
                    year,
                    period: season
                }
            }
        });

        const publicUser = {
            username: user.username,
            profileImage: user.profileImage
        };

        if (stored) {
            const generated = stored.generatedAt.getTime();
            const closed = generated > to.getTime() + CLOSE_AFTER_MS;
            const fresh = Date.now() - generated < FRESH_MS;
            if (closed || fresh) {
                return {
                    user: publicUser,
                    rekkap: stored.data as unknown as SeasonRekkap
                };
            }
        }

        const rekkap = await this.computeSeason(
            user.userId,
            year,
            season
        );
        await this.store(user.userId, year, season, rekkap);
        return { user: publicUser, rekkap };
    }

    /** Recalcula y guarda; lo usa el worker al final de la temporada. */
    async refreshSeason(
        userId: number,
        year: number,
        season: Season | 'year'
    ): Promise<void> {
        const rekkap = await this.computeSeason(userId, year, season);
        await this.store(userId, year, season, rekkap);
    }

    /** Usuarios con algo en su lista: los unicos con rekkap que calcular. */
    async usersWithList(): Promise<number[]> {
        const rows = await this.db.userWatchAnime.findMany({
            distinct: ['userId'],
            select: { userId: true }
        });
        return rows.map((r: { userId: number }) => r.userId);
    }

    private async store(
        userId: number,
        year: number,
        season: Season | 'year',
        rekkap: SeasonRekkap
    ): Promise<void> {
        const data = rekkap as any;
        await this.db.rekkap.upsert({
            where: {
                userId_year_period: { userId, year, period: season }
            },
            update: { data, generatedAt: new Date() },
            create: { userId, year, period: season, data }
        });
    }

    private async computeSeason(
        userId: number,
        year: number,
        season: Season | 'year'
    ): Promise<SeasonRekkap> {
        const { from, to } = periodRange(year, season);
        // Una serie que venia de antes: 13 episodios por temporada.
        const carriedCap =
            season === 'year'
                ? MAX_EPISODES_CARRIED * 4
                : MAX_EPISODES_CARRIED;

        // Todo lo que no es "plan to watch". Una lista grande son unos
        // pocos miles de filas: se filtra en memoria con las dos reglas.
        const rows = await this.db.userWatchAnime.findMany({
            where: { userId, state: { not: 'PLAN_TO_WATCH' } },
            select: {
                numEpisodes: true,
                state: true,
                updatedAt: true,
                startedAt: true,
                finishedAt: true,
                droppedAt: true,
                anime: {
                    select: {
                        animeId: true,
                        malId: true,
                        name: true,
                        imgMedium: true,
                        imgLarge: true,
                        startDate: true,
                        endDate: true,
                        status: true,
                        numEpisodes: true,
                        duration: true,
                        studios: true,
                        rating: true,
                        malMembers: true,
                        animeGenres: {
                            select: { genre: { select: { name: true } } }
                        }
                    }
                }
            }
        });

        const entries = rows.filter((row: any) => {
            const a = row.anime;
            if (a.rating === 'rx') return false;

            // Apuntar de golpe una serie vieja ya vista (empezada y
            // cerrada el mismo dia, con mas episodios de los que caben en
            // un dia) es rellenar la lista, no verla esta temporada.
            const closedAt = row.finishedAt ?? row.droppedAt;
            const sameDay =
                !!row.startedAt &&
                !!closedAt &&
                row.startedAt.toISOString().slice(0, 10) ===
                    closedAt.toISOString().slice(0, 10);
            const premieredNow = !!a.startDate && a.startDate >= from;
            if (
                sameDay &&
                !premieredNow &&
                row.numEpisodes > MAX_EPISODES_PER_DAY
            ) {
                return false;
            }

            // Regla 1: hay una fecha nuestra dentro de la temporada.
            const dated =
                inRange(row.startedAt, from, to) ||
                inRange(row.finishedAt, from, to) ||
                inRange(row.droppedAt, from, to) ||
                inRange(row.updatedAt, from, to);
            if (dated) return true;

            // Si sabemos que lo cerro antes de la temporada, no cuenta.
            const closedBefore =
                (row.finishedAt && row.finishedAt < from) ||
                (row.droppedAt && row.droppedAt < from);
            if (closedBefore) return false;
            // Y si lo toco por ultima vez despues, tampoco es de esta.
            if (row.startedAt && row.startedAt >= to) return false;

            // Regla 2: sin fechas, vale si el anime se emitio entonces.
            if (!a.startDate || a.startDate >= to) return false;
            if (a.status === 'not_yet_aired') return false;
            const stillAiring =
                a.endDate === null && a.status === 'currently_airing';
            return stillAiring || (a.endDate !== null && a.endDate >= from);
        });

        const toAnime = (a: any): RekkapAnime => ({
            malId: a.malId,
            name: a.name,
            img: a.imgLarge || a.imgMedium || ''
        });

        let episodes = 0;
        let minutes = 0;
        for (const row of entries as any[]) {
            const a = row.anime;
            const premiered = a.startDate && a.startDate >= from;
            const startedNow = inRange(row.startedAt, from, to);
            const counted =
                premiered || startedNow
                    ? row.numEpisodes
                    : Math.min(row.numEpisodes, carriedCap);
            episodes += counted;
            minutes += counted * (a.duration ?? 24);
        }

        const count = (state: string) =>
            entries.filter((r: any) => r.state === state).length;

        const animeIds = entries.map((r: any) => r.anime.animeId);

        const social =
            season === 'year'
                ? await this.yearSocial(userId, from, to, entries)
                : undefined;

        const [ratings, alsoWatched] = await Promise.all([
            animeIds.length
                ? this.db.userRateAnime.findMany({
                      where: { userId, animeId: { in: animeIds } },
                      select: { animeId: true, rate: true }
                  })
                : [],
            this.alsoWatched(userId, animeIds, from, to)
        ]);

        const rateByAnime = new Map<number, number>(
            ratings.map((r: any) => [r.animeId, r.rate])
        );

        const favorites = (entries as any[])
            .filter((r) => rateByAnime.has(r.anime.animeId))
            .map((r) => ({
                ...toAnime(r.anime),
                score: rateByAnime.get(r.anime.animeId)!
            }))
            .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
            .slice(0, 3);

        const byPopularity = (entries as any[])
            .filter((r) => r.anime.malMembers > 0)
            .sort((a, b) => b.anime.malMembers - a.anime.malMembers);
        const most = byPopularity[0];
        const rare = byPopularity[byPopularity.length - 1];

        const dropped = (entries as any[]).filter(
            (r) => r.state === 'DROPPED'
        );
        const droppedGenres = topCounts(
            dropped.flatMap((r) =>
                r.anime.animeGenres.map((g: any) => g.genre.name)
            ),
            1
        );

        // Orden de la portada: lo terminado y lo que sigue viendo primero.
        const order = ['COMPLETED', 'WATCHING', 'ON_HOLD', 'DROPPED'];
        const collage = [...(entries as any[])].sort(
            (a, b) =>
                order.indexOf(a.state) - order.indexOf(b.state) ||
                b.anime.malMembers - a.anime.malMembers
        );

        return {
            version: 1,
            year,
            season,
            generatedAt: new Date().toISOString(),
            ...(social ? { social } : {}),
            empty: entries.length === 0,
            totals: {
                animes: entries.length,
                premieres: (entries as any[]).filter(
                    (r) => r.anime.startDate && r.anime.startDate >= from
                ).length,
                completed: count('COMPLETED'),
                watching: count('WATCHING'),
                onHold: count('ON_HOLD'),
                dropped: dropped.length,
                episodes,
                minutes
            },
            animes: collage.slice(0, 12).map((r) => ({
                ...toAnime(r.anime),
                state: String(r.state).toLowerCase()
            })),
            genres: topCounts(
                (entries as any[]).flatMap((r) =>
                    r.anime.animeGenres.map((g: any) => g.genre.name)
                ),
                5
            ),
            studios: topCounts(
                (entries as any[]).flatMap((r) => r.anime.studios),
                3
            ),
            favorites,
            crowd: {
                mostPopular: most
                    ? {
                          ...toAnime(most.anime),
                          members: most.anime.malMembers
                      }
                    : null,
                rarest:
                    rare && rare !== most
                        ? {
                              ...toAnime(rare.anime),
                              members: rare.anime.malMembers
                          }
                        : null
            },
            alsoWatched,
            graveyard: {
                count: dropped.length,
                // Solo es "lo que tienen en comun" si se repite.
                commonGenre:
                    dropped.length > 1 && droppedGenres[0]?.count > 1
                        ? droppedGenres[0].name
                        : null,
                items: dropped.slice(0, 8).map((r) => ({
                    ...toAnime(r.anime),
                    episode: r.numEpisodes,
                    totalEpisodes: r.anime.numEpisodes
                }))
            }
        };
    }

    /** Lo social del ano: posts, likes recibidos y lo que mas gusto. */
    private async yearSocial(
        userId: number,
        from: Date,
        to: Date,
        entries: any[]
    ): Promise<YearSocial> {
        const inYear = { gte: from, lt: to };
        const [agg, comments, top, topRec] = await Promise.all([
            this.db.post.aggregate({
                where: { userId, createdAt: inYear },
                _count: { _all: true },
                _sum: { likes: true }
            }),
            // Los comentarios no guardan fecha: cuentan los recibidos en
            // las publicaciones del ano.
            this.db.comment.count({
                where: { post: { userId, createdAt: inYear } }
            }),
            this.db.post.findFirst({
                where: { userId, createdAt: inYear, likes: { gt: 0 } },
                orderBy: [{ likes: 'desc' }, { createdAt: 'desc' }],
                select: { postId: true, title: true, likes: true }
            }),
            this.db.post.findFirst({
                where: {
                    userId,
                    createdAt: inYear,
                    type: 'RECOMMENDATION',
                    likes: { gt: 0 }
                },
                orderBy: [{ likes: 'desc' }, { createdAt: 'desc' }],
                select: {
                    postId: true,
                    title: true,
                    likes: true,
                    animes: {
                        orderBy: { animePostId: 'asc' },
                        take: 1,
                        select: {
                            anime: {
                                select: {
                                    malId: true,
                                    name: true,
                                    imgLarge: true,
                                    imgMedium: true
                                }
                            }
                        }
                    }
                }
            })
        ]);

        // Temporada del ano con mas anime en la lista, por estreno.
        const perSeason = new Map<Season, number>();
        for (const row of entries) {
            const start: Date | null = row.anime.startDate;
            if (!start || start < from || start >= to) continue;
            const key = SEASONS[Math.floor(start.getUTCMonth() / 3)];
            perSeason.set(key, (perSeason.get(key) ?? 0) + 1);
        }
        const busiest = [...perSeason.entries()].sort(
            (a, b) => b[1] - a[1]
        )[0];

        const recAnime = (topRec as any)?.animes?.[0]?.anime;

        return {
            posts: agg._count._all,
            likesReceived: agg._sum.likes ?? 0,
            comments,
            topPost: top,
            topRecommendation:
                topRec && recAnime
                    ? {
                          postId: topRec.postId,
                          title: topRec.title,
                          likes: topRec.likes,
                          malId: recAnime.malId,
                          name: recAnime.name,
                          img:
                              recAnime.imgLarge ||
                              recAnime.imgMedium ||
                              ''
                      }
                    : null,
            busiestSeason: busiest
                ? { season: busiest[0], count: busiest[1] }
                : null
        };
    }

    /**
     * Lo que ve la gente que coincide contigo: animes emitidos esta
     * temporada que tu no tienes, ordenados por cuantos de esos usuarios
     * los tienen. Una sola consulta.
     */
    private async alsoWatched(
        userId: number,
        animeIds: number[],
        from: Date,
        to: Date
    ): Promise<SeasonRekkap['alsoWatched']> {
        if (animeIds.length === 0) return [];

        const rows = await this.db.$queryRaw<
            {
                malId: number;
                name: string;
                img: string;
                sharedWith: number;
            }[]
        >`
            WITH peers AS (
                SELECT DISTINCT user_id
                FROM user_watch_anime
                WHERE anime_id = ANY(${animeIds})
                  AND user_id <> ${userId}
                  AND state <> 'PLAN_TO_WATCH'
            )
            SELECT a.mal_id AS "malId",
                   a.name,
                   COALESCE(NULLIF(a.img_large, ''), a.img_medium) AS img,
                   COUNT(*)::int AS "sharedWith"
            FROM user_watch_anime w
            JOIN peers p ON p.user_id = w.user_id
            JOIN anime a ON a.anime_id = w.anime_id
            WHERE w.state <> 'PLAN_TO_WATCH'
              AND a.start_date < ${to}
              AND (a.end_date >= ${from}
                   OR (a.end_date IS NULL AND a.status = 'currently_airing'))
              AND (a.rating IS NULL OR a.rating <> 'rx')
              AND w.anime_id NOT IN (
                  SELECT anime_id FROM user_watch_anime
                  WHERE user_id = ${userId}
              )
            GROUP BY a.anime_id
            ORDER BY "sharedWith" DESC, a.mal_members DESC
            LIMIT 5
        `;
        return rows;
    }
}
