import { Anime } from '../../../../domain/entities/Anime';
import {
    AnimeRepository,
    WeeklyAiringEntry
} from '../../../../domain/repositories/anime/Anime.repository';
import { FindOptions } from '../../../../domain/schemas/find.schemas';
import { FindRepository } from '../../../../domain/schemas/find.schemas';
import { prisma } from '../../../database/prisma.client';
import { handlePrismaError } from '../../../errors/prisma.errors';
import {
    buildFilterWhere,
    buildPrismaPageQueryArray
} from '../../../../utils/prisma/prismaHelper';
import { Broadcast } from '../../../../domain/entities/Broadcast';
import { normalizeTitle } from '../../../../utils/search/normalize';

// Rekko no muestra contenido para adultos: fuera lo que MAL clasifica
// como Rx o etiqueta con el genero Hentai. `rating` puede ser null, y
// un NOT directo descartaria tambien esas filas.
const NOT_ADULT = {
    OR: [{ rating: null }, { rating: { not: 'rx' } }],
    animeGenres: { none: { genre: { name: 'Hentai' } } }
};
const withoutAdult = (where: any = {}): any => ({
    AND: [where, NOT_ADULT]
});

const GENRE_INCLUDE = {
    animeGenres: { include: { genre: true } }
} as const;

export class AnimePrismaRepository implements AnimeRepository {
    constructor(private readonly db = prisma) {}

    // Extrae nombres de género desde la relación incluida
    private withGenres(record: any): any {
        return {
            ...record,
            genres:
                record.animeGenres?.map(
                    (ag: any) => ag.genre.name
                ) ?? []
        };
    }

    // Construye los nested writes de Prisma para géneros
    private genreConnectOrCreate(genres: string[]) {
        if (!genres || genres.length === 0) return undefined;
        return {
            create: genres.map((name) => ({
                genre: {
                    connectOrCreate: {
                        where: { name },
                        create: { name }
                    }
                }
            }))
        };
    }

    async create(entity: Anime, tx?: any): Promise<Anime | null> {
        const client = tx ?? this.db;
        try {
            const animeData = entity as any;
            const {
                broadcast,
                genres,
                relatedAnime: _relatedAnime,
                ...animeWithoutRelations
            } = animeData;

            const createdBroadcast =
                await this.createBroadcast(broadcast, client);

            const created = await client.anime.create({
                data: {
                    ...animeWithoutRelations,
                    broadcast: {
                        connect: {
                            broadcastId:
                                createdBroadcast.getBroadcastId()
                        }
                    },
                    animeGenres:
                        this.genreConnectOrCreate(genres)
                },
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            return Anime.fromPersistence(
                this.withGenres(created)
            );
        } catch (error: any) {
            if (
                error?.code === 'P2002' &&
                error?.meta?.target?.includes('mal_id')
            ) {
                return null;
            }
            handlePrismaError(error);
        }
    }

    async createBroadcast(
        broadcast: {
            dayOfWeek: string;
            startTime: string;
        },
        tx?: any
    ): Promise<Broadcast> {
        const client = tx ?? this.db;
        try {
            const bro = await client.broadcast.create({
                data: {
                    dayOfWeek: broadcast?.dayOfWeek || 'unknown',
                    startTime: broadcast?.startTime || '00:00'
                }
            });
            return Broadcast.fromPersistence(bro);
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async createTransactionErrorHandling(
        animesData: Array<any>
    ): Promise<number[]> {
        const createdMalIds: number[] = [];
        try {
            for (const animeData of animesData) {
                try {
                    const {
                        broadcast,
                        genres,
                        relatedAnime: _relatedAnime,
                        ...animeDataWithoutRelations
                    } = animeData;

                    const createdBroadcast =
                        await this.createBroadcast(broadcast);

                    await this.db.anime.create({
                        data: {
                            ...animeDataWithoutRelations,
                            broadcast: {
                                connect: {
                                    broadcastId:
                                        createdBroadcast.getBroadcastId()
                                }
                            },
                            animeGenres:
                                this.genreConnectOrCreate(genres)
                        }
                    });

                    createdMalIds.push(animeDataWithoutRelations.malId);
                } catch (error: any) {
                    // Skip any unique-constraint violation — the anime
                    // already exists (by malId, name, or another unique field).
                    if (error?.code === 'P2002') {
                        continue;
                    }
                    throw error;
                }
            }
        } catch (error) {
            handlePrismaError(error);
        }
        return createdMalIds;
    }

    async updateAnime(
        malId: number,
        animeData: any,
        tx?: any
    ): Promise<Anime | null> {
        const client = tx ?? this.db;
        try {
            const {
                broadcast,
                genres,
                relatedAnime: _relatedAnime,
                likes: _likes,
                mean: _mean,
                members: _members,
                ...anime
            } = animeData;

            const updated = await client.anime.update({
                where: { malId },
                data: {
                    ...anime,
                    broadcast: broadcast
                        ? {
                              update: {
                                  dayOfWeek:
                                      broadcast.dayOfWeek ||
                                      'Unknown',
                                  startTime:
                                      broadcast.startTime ||
                                      '00:00'
                              }
                          }
                        : undefined,
                    // Al actualizar, borramos las relaciones existentes y recreamos
                    animeGenres: genres
                        ? {
                              deleteMany: {},
                              ...this.genreConnectOrCreate(
                                  genres
                              )
                          }
                        : undefined
                },
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            return Anime.fromPersistence(
                this.withGenres(updated)
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async searchByName(
        query: string,
        limit: number
    ): Promise<Anime[]> {
        try {
            const normalized = normalizeTitle(query);

            // Match the normalized search field (tolerant to spacing/aliases)
            // and keep a case-insensitive `name` fallback so rows that have not
            // been backfilled yet, or partial raw matches, still resolve.
            const where: any = query.trim()
                ? {
                      OR: [
                          ...(normalized
                              ? [{ searchText: { contains: normalized } }]
                              : []),
                          {
                              name: {
                                  contains: query,
                                  mode: 'insensitive'
                              }
                          }
                      ]
                  }
                : {};

            const animes = await this.db.anime.findMany({
                where: withoutAdult(where),
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                },
                take: limit,
                orderBy: { malRank: 'asc' }
            });

            return animes.map((anime: any) =>
                Anime.fromPersistence(this.withGenres(anime))
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async find(
        findOptions: FindOptions
    ): Promise<FindRepository<Anime>> {
        try {
            const { filters } = findOptions;

            // Extraer el filtro de géneros antes de buildFilterWhere
            // porque necesita una query de relación, no un operador escalar
            const {
                genres: genreFilter,
                search: searchFilter,
                ...otherFilters
            } = (filters || {}) as Record<string, any>;

            const where: any =
                Object.keys(otherFilters).length > 0
                    ? buildFilterWhere(otherFilters)
                    : {};

            if (genreFilter?.eq) {
                const genreNames = String(genreFilter.eq)
                    .split(',')
                    .map((g: string) => g.trim())
                    .filter(Boolean);
                where.animeGenres = {
                    some: { genre: { name: { in: genreNames } } }
                };
            }

            // genres[all]=A,B → the anime must have every listed genre
            if (genreFilter?.all) {
                const allGenres = String(genreFilter.all)
                    .split(',')
                    .map((g: string) => g.trim())
                    .filter(Boolean);
                where.AND = [
                    ...(where.AND ?? []),
                    ...allGenres.map((name: string) => ({
                        animeGenres: { some: { genre: { name } } }
                    }))
                ];
            }

            // search[eq]=text → title search (same matching as search())
            if (
                searchFilter?.eq !== undefined &&
                String(searchFilter.eq).trim()
            ) {
                const text = String(searchFilter.eq).trim();
                const normalizedText = normalizeTitle(text);
                where.AND = [
                    ...(where.AND ?? []),
                    {
                        OR: [
                            ...(normalizedText
                                ? [
                                      {
                                          searchText: {
                                              contains: normalizedText
                                          }
                                      }
                                  ]
                                : []),
                            {
                                name: {
                                    contains: text,
                                    mode: 'insensitive'
                                }
                            }
                        ]
                    }
                ];
            }

            const page = buildPrismaPageQueryArray(
                findOptions,
                'animeId'
            );
            const { skip, take } = page;
            // Las fechas pueden ser null (MAL aun no las publica): al
            // ordenar por ellas, esos animes van siempre al final.
            const orderBy = page.orderBy.map((entry) => {
                const [field, order] = Object.entries(entry)[0];
                return field === 'startDate' || field === 'endDate'
                    ? { [field]: { sort: order, nulls: 'last' } }
                    : entry;
            });

            const [animes, total] = await Promise.all([
                this.db.anime.findMany({
                    where: withoutAdult(where),
                    skip,
                    take,
                    orderBy,
                    include: GENRE_INCLUDE
                }),
                this.db.anime.count({ where: withoutAdult(where) })
            ]);

            const formattedAnimes = animes.map((anime: any) =>
                Anime.fromPersistence(this.withGenres(anime))
            );

            return { data: formattedAnimes as any, total };
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findByMalId(malId: number): Promise<Anime | null> {
        try {
            const anime = await this.db.anime.findUnique({
                where: { malId },
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            return anime
                ? Anime.fromPersistence(this.withGenres(anime))
                : null;
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findExistingMalIds(
        malIds: number[]
    ): Promise<number[]> {
        if (malIds.length === 0) return [];

        try {
            const animes = await this.db.anime.findMany({
                where: { malId: { in: malIds } },
                select: { malId: true }
            });

            return animes.map(
                (anime: { malId: number }) => anime.malId
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findBySeason(
        year: number,
        season: string
    ): Promise<Anime[]> {
        try {
            const monthRanges: Record<string, number[]> = {
                winter: [1, 2, 3],
                spring: [4, 5, 6],
                summer: [7, 8, 9],
                fall: [10, 11, 12]
            };

            const months = monthRanges[season.toLowerCase()];

            const where = {
                AND: [
                    {
                        startDate: {
                            gte: new Date(year, months[0] - 1, 1)
                        }
                    },
                    {
                        startDate: {
                            lt: new Date(year, months[2] + 1, 1)
                        }
                    }
                ]
            };

            const animes = await this.db.anime.findMany({
                where: withoutAdult(where),
                orderBy: { malRank: 'asc' },
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            return animes.map((anime: any) =>
                Anime.fromPersistence(this.withGenres(anime))
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findTopSeasonal(
        year: number,
        season: string,
        limit: number
    ): Promise<Anime[]> {
        try {
            const monthRanges: Record<string, number[]> = {
                winter: [1, 2, 3],
                spring: [4, 5, 6],
                summer: [7, 8, 9],
                fall: [10, 11, 12]
            };
            const months = monthRanges[season.toLowerCase()];

            const animes = await this.db.anime.findMany({
                where: withoutAdult({
                    startDate: {
                        gte: new Date(Date.UTC(year, months[0] - 1, 1)),
                        lt: new Date(Date.UTC(year, months[2], 1))
                    }
                }),
                orderBy: [{ malMean: 'desc' }, { malRank: 'asc' }],
                take: limit,
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            return animes.map((anime: any) =>
                Anime.fromPersistence(this.withGenres(anime))
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findPopularWeekly(
        limit: number,
        status?: string
    ): Promise<Anime[]> {
        try {
            const weekStart = new Date();
            weekStart.setUTCHours(0, 0, 0, 0);
            const day = weekStart.getUTCDay();
            weekStart.setUTCDate(
                weekStart.getUTCDate() + (day === 0 ? -6 : 1 - day)
            );

            const records = await this.db.animeWeeklyActivity.findMany({
                where: {
                    weekStart,
                    anime: withoutAdult(status ? { status } : {})
                },
                orderBy: [{ score: 'desc' }, { animeId: 'asc' }],
                take: limit,
                include: {
                    anime: {
                        include: {
                            broadcast: true,
                            ...GENRE_INCLUDE
                        }
                    }
                }
            });

            return records.map((record: any) =>
                Anime.fromPersistence(
                    this.withGenres(record.anime)
                )
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findAiringTodayJst(
        dayOfWeek: string,
        limit: number
    ): Promise<Anime[]> {
        try {
            const animes = await this.db.anime.findMany({
                where: withoutAdult({
                    status: 'currently_airing',
                    broadcast: {
                        dayOfWeek: {
                            equals: dayOfWeek,
                            mode: 'insensitive'
                        }
                    }
                }),
                orderBy: [{ broadcast: { startTime: 'asc' } }, { malRank: 'asc' }],
                take: limit,
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            return animes.map((anime: any) =>
                Anime.fromPersistence(this.withGenres(anime))
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async updateMalMembers(
        entries: { malId: number; malMembers: number }[]
    ): Promise<void> {
        try {
            const BATCH = 500;
            for (let i = 0; i < entries.length; i += BATCH) {
                const batch = entries.slice(i, i + BATCH);
                const malIds = batch.map((e) => Math.trunc(e.malId));
                const members = batch.map((e) =>
                    Math.max(0, Math.trunc(e.malMembers))
                );
                await this.db.$executeRaw`
                    UPDATE "anime" AS a
                    SET "mal_members" = v.members
                    FROM unnest(${malIds}::int[], ${members}::int[])
                        AS v(mal_id, members)
                    WHERE a."mal_id" = v.mal_id
                      AND a."mal_members" <> v.members`;
            }
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findWeeklyAiring(limit: number): Promise<WeeklyAiringEntry[]> {
        try {
            const days = [
                'sunday',
                'monday',
                'tuesday',
                'wednesday',
                'thursday',
                'friday',
                'saturday'
            ];

            // Todos los que estan en emision, los mas populares primero.
            // Sin tope por dia: el calendario necesita la lista completa.
            const animes = await this.db.anime.findMany({
                // Trailers, anuncios y videoclips no son episodios.
                where: withoutAdult({
                    status: 'currently_airing',
                    mediaType: { notIn: ['pv', 'cm', 'music'] }
                }),
                orderBy: [{ malMembers: 'desc' }, { malRank: 'asc' }],
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            const entries: WeeklyAiringEntry[] = [];
            for (const anime of animes as any[]) {
                if (entries.length >= limit) break;

                const rawDay = String(
                    anime.broadcast?.dayOfWeek ?? ''
                ).toLowerCase();
                const rawTime = String(
                    anime.broadcast?.startTime ?? ''
                ).trim();

                let day: string;
                let time: string | null;
                let approximate: boolean;

                if (days.includes(rawDay)) {
                    day = rawDay;
                    time = /^\d{1,2}:\d{2}/.test(rawTime)
                        ? rawTime.slice(0, 5)
                        : null;
                    approximate = false;
                } else if (anime.startDate) {
                    // MAL no da franja a las ONA y similares (dia
                    // "Unknown"). Los estrenos semanales suelen mantener
                    // el dia del estreno, asi que se deduce de startDate
                    // (se guarda como fecha a medianoche UTC) y sin hora.
                    day = days[new Date(anime.startDate).getUTCDay()];
                    time = null;
                    approximate = true;
                } else {
                    continue;
                }

                entries.push({
                    anime: Anime.fromPersistence(this.withGenres(anime)),
                    day,
                    time,
                    approximate,
                    mediaType: anime.mediaType ?? 'tv'
                });
            }

            return entries;
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findTopByStatus(
        status: string,
        limit: number
    ): Promise<Anime[]> {
        try {
            const animes = await this.db.anime.findMany({
                where: withoutAdult({ status }),
                orderBy: [
                    { malMean: 'desc' },
                    { malRank: 'asc' },
                    { members: 'desc' }
                ],
                take: limit,
                include: {
                    broadcast: true,
                    ...GENRE_INCLUDE
                }
            });

            return animes.map((anime: any) =>
                Anime.fromPersistence(this.withGenres(anime))
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findAllGenres(): Promise<string[]> {
        try {
            const genres = await this.db.genre.findMany({
                where: { name: { not: 'Hentai' } },
                orderBy: { name: 'asc' }
            });
            return genres.map((g: { name: string }) => g.name);
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async bumpNextUpdate(
        malId: number,
        deltaMs: number
    ): Promise<void> {
        try {
            await this.db.anime.update({
                where: { malId },
                data: { nextUpdate: new Date(Date.now() + deltaMs) }
            });
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async updateMean(animeId: number, mean: number): Promise<Anime | null> {
        try {
            const updated = await this.db.anime.update({
                where: { animeId },
                data: { mean },
                include: {
                    broadcast: true,
                    animeGenres: { include: { genre: true } }
                }
            });
            return Anime.fromPersistence(this.withGenres(updated));
        } catch (error) {
            handlePrismaError(error);
        }
    }
}
