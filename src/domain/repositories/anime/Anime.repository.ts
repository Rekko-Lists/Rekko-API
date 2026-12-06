import { Anime } from '../../entities/Anime';
import { Broadcast } from '../../entities/Broadcast';
import {
    FindOptions,
    FindRepository
} from '../../schemas/find.schemas';

/**
 * Anime en emision colocado en un dia de la semana (JST).
 * `approximate` = el dia se dedujo de la fecha de estreno porque MAL no
 * da franja de emision (ONA, etc.); en ese caso `time` es null.
 */
export interface WeeklyAiringEntry {
    anime: Anime;
    day: string;
    time: string | null;
    approximate: boolean;
    mediaType: string;
}

export interface AnimeRepository {
    create(entity: Anime, tx?: any): Promise<Anime | null>;

    createBroadcast(
        broadcast: {
            dayOfWeek: string;
            startTime: string;
        },
        tx?: any
    ): Promise<Broadcast>;

    createTransactionErrorHandling(
        animesData: Array<any>
    ): Promise<number[]>;

    updateAnime(
        malId: number,
        animeData: any,
        tx?: any
    ): Promise<Anime | null>;

    bumpNextUpdate(malId: number, deltaMs: number): Promise<void>;

    searchByName(query: string, limit: number): Promise<Anime[]>;

    find(
        findOptions: FindOptions
    ): Promise<FindRepository<Anime>>;

    findByMalId(malId: number): Promise<Anime | null>;

    findBySeason(year: number, season: string): Promise<Anime[]>;

    findTopSeasonal(
        year: number,
        season: string,
        limit: number
    ): Promise<Anime[]>;

    findPopularWeekly(limit: number, status?: string): Promise<Anime[]>;

    findAiringTodayJst(dayOfWeek: string, limit: number): Promise<Anime[]>;

    updateMalMembers(
        entries: { malId: number; malMembers: number }[]
    ): Promise<void>;
    findWeeklyAiring(limit: number): Promise<WeeklyAiringEntry[]>;

    findTopByStatus(status: string, limit: number): Promise<Anime[]>;

    findExistingMalIds(malIds: number[]): Promise<number[]>;

    findAllGenres(): Promise<string[]>;

    updateMean(animeId: number, mean: number): Promise<Anime | null>;
}
