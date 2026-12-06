import { UserWatchAnime } from '../../../../domain/entities/UserWatchAnime';
import {
    ImportedWatchDates,
    UserWatchAnimeRepository
} from '../../../../domain/repositories/anime/UserWatchAnime.repository';
import {
    FindOptions,
    FindRepository
} from '../../../../domain/schemas/find.schemas';
import { UserWatchListItem } from '../../../../domain/schemas/anime/watch.schemas';
import { buildPrismaPageQueryArray } from '../../../../utils/prisma/prismaHelper';
import { prisma } from '../../../database/prisma.client';
import { handlePrismaError } from '../../../errors/prisma.errors';

export class UserWatchAnimePrismaRepository implements UserWatchAnimeRepository {
    constructor(private readonly db = prisma) {}

    private toWatchListItem(record: any): UserWatchListItem {
        return {
            userWatchAnimeId: record.userWatchAnimeId,
            userId: record.userId,
            animeId: record.animeId,
            numEpisodes: record.numEpisodes,
            state: String(record.state).toLowerCase(),
            startedAt: record.startedAt ?? null,
            finishedAt: record.finishedAt ?? null,
            droppedAt: record.droppedAt ?? null,
            anime: {
                malId: record.anime.malId,
                name: record.anime.name,
                imgMedium: record.anime.imgMedium,
                imgLarge: record.anime.imgLarge,
                malMean: record.anime.malMean,
                malRank: record.anime.malRank,
                mean: record.anime.mean,
                numEpisodes: record.anime.numEpisodes,
                status: record.anime.status,
                mediaType: record.anime.mediaType,
                likes: record.anime.likes,
                broadcast: {
                    dayOfWeek: record.anime.broadcast.dayOfWeek,
                    startTime: record.anime.broadcast.startTime
                }
            }
        };
    }

    async create(
        entity: UserWatchAnime
    ): Promise<UserWatchAnime | null> {
        try {
            const record = await this.db.userWatchAnime.create({
                data: {
                    userId: entity.getUserId(),
                    animeId: entity.getAnimeId(),
                    numEpisodes: entity.getNumEpisodes(),
                    state: entity.getState()
                }
            });
            return UserWatchAnime.fromPersistence(record);
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async delete(id: number): Promise<boolean> {
        try {
            return await this.db.$transaction(
                async (tx: typeof this.db) => {
                    const existing =
                        await tx.userWatchAnime.findUnique({
                            where: { userWatchAnimeId: id },
                            select: { animeId: true }
                        });
                    if (!existing) return false;
                    await tx.userWatchAnime.delete({
                        where: { userWatchAnimeId: id }
                    });
                    await tx.anime.update({
                        where: { animeId: existing.animeId },
                        data: { members: { decrement: 1 } }
                    });
                    return true;
                }
            );
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findByUserAndAnime(
        userId: number,
        animeId: number
    ): Promise<UserWatchAnime | null> {
        try {
            const record =
                await this.db.userWatchAnime.findFirst({
                    where: { userId, animeId }
                });
            return record
                ? UserWatchAnime.fromPersistence(record)
                : null;
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findByUserId(
        userId: number,
        findOptions: FindOptions
    ): Promise<FindRepository<UserWatchListItem>> {
        try {
            const { skip, take, orderBy } =
                buildPrismaPageQueryArray(
                    findOptions,
                    'userWatchAnimeId'
                );

            const [records, total] = await Promise.all([
                this.db.userWatchAnime.findMany({
                    where: { userId },
                    skip,
                    take,
                    orderBy,
                    include: {
                        anime: {
                            include: {
                                broadcast: true,
                                animeGenres: {
                                    include: { genre: true }
                                }
                            }
                        }
                    }
                }),
                this.db.userWatchAnime.count({
                    where: { userId }
                })
            ]);

            return {
                data: records.map((record: any) =>
                    this.toWatchListItem(record)
                ),
                total
            };
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findWatchByUserAndAnimeIds(
        animeIds: number[],
        userId: number
    ): Promise<Map<number, { state: string; numEpisodes: number }>> {
        if (animeIds.length === 0) return new Map();
        try {
            const records = await this.db.userWatchAnime.findMany({
                where: { userId, animeId: { in: animeIds } },
                select: {
                    animeId: true,
                    state: true,
                    numEpisodes: true
                }
            });
            return new Map(
                records.map((r: any) => [
                    r.animeId,
                    {
                        state: String(r.state).toLowerCase(),
                        numEpisodes: r.numEpisodes
                    }
                ])
            );
        } catch (error) {
            const err = error as any;
            // Pool exhaustion (EMAXCONNSESSION) or schema mismatch returns an
            // unknown error code — degrade gracefully so the page still renders.
            if (!err?.code?.startsWith('P2')) {
                console.error(
                    '[UserWatchAnime] findWatchByUserAndAnimeIds degraded:',
                    err?.message ?? err
                );
                return new Map();
            }
            handlePrismaError(error);
        }
    }

    /**
     * Fechas de un cambio hecho a mano: cuentan desde ahora. `previous` es
     * la fila que habia (null si es nueva).
     */
    private manualDates(
        state: string,
        previous: {
            state: string;
            startedAt: Date | null;
            finishedAt: Date | null;
            droppedAt: Date | null;
        } | null
    ) {
        const now = new Date();
        const stateChanged = !previous || previous.state !== state;
        return {
            updatedAt: now,
            startedAt:
                previous?.startedAt ??
                (state !== 'PLAN_TO_WATCH' ? now : null),
            finishedAt: stateChanged
                ? state === 'COMPLETED'
                    ? now
                    : null
                : (previous?.finishedAt ?? null),
            droppedAt: stateChanged
                ? state === 'DROPPED'
                    ? now
                    : null
                : (previous?.droppedAt ?? null)
        };
    }

    /**
     * Fechas de una importacion: solo las que trae la fuente y sin pisar
     * las que ya teniamos. No toca `updatedAt`: importar no es actividad.
     */
    private importedDates(
        state: string,
        imported: ImportedWatchDates,
        previous: {
            startedAt: Date | null;
            finishedAt: Date | null;
            droppedAt: Date | null;
        } | null
    ) {
        return {
            startedAt:
                previous?.startedAt ?? imported.startedAt ?? null,
            finishedAt:
                state === 'COMPLETED'
                    ? (previous?.finishedAt ??
                      imported.finishedAt ??
                      null)
                    : null,
            droppedAt:
                state === 'DROPPED'
                    ? (previous?.droppedAt ??
                      imported.droppedAt ??
                      null)
                    : null
        };
    }

    async updateProgress(
        userId: number,
        animeId: number,
        numEpisodes: number,
        state: string,
        imported?: ImportedWatchDates
    ): Promise<UserWatchAnime> {
        try {
            const existing =
                await this.db.userWatchAnime.findFirst({
                    where: { userId, animeId }
                });
            const dates = imported
                ? this.importedDates(state, imported, existing)
                : this.manualDates(state, existing);

            if (!existing) {
                const [record] = await this.db.$transaction([
                    this.db.userWatchAnime.create({
                        data: {
                            userId,
                            animeId,
                            numEpisodes,
                            state,
                            ...dates
                        }
                    }),
                    this.db.anime.update({
                        where: { animeId },
                        data: { members: { increment: 1 } }
                    })
                ]);
                return UserWatchAnime.fromPersistence(record);
            }

            const record = await this.db.userWatchAnime.update({
                where: {
                    userWatchAnimeId: existing.userWatchAnimeId
                },
                data: {
                    numEpisodes,
                    state,
                    ...dates
                }
            });
            return UserWatchAnime.fromPersistence(record);
        } catch (error) {
            handlePrismaError(error);
        }
    }
}
