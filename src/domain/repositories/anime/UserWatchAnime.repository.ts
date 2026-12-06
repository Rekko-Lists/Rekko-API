import { UserWatchAnime } from '../../entities/UserWatchAnime';
import {
    FindOptions,
    FindRepository
} from '../../schemas/find.schemas';
import { UserWatchListItem } from '../../schemas/anime/watch.schemas';

/**
 * Fechas que trae una importacion (MyAnimeList, AniList). Con este objeto
 * presente el cambio no cuenta como actividad de hoy: solo se guardan las
 * fechas que la fuente conoce.
 */
export interface ImportedWatchDates {
    startedAt?: Date | null;
    finishedAt?: Date | null;
    droppedAt?: Date | null;
}

export interface UserWatchAnimeRepository {
    create(
        entity: UserWatchAnime
    ): Promise<UserWatchAnime | null>;

    delete(id: number): Promise<boolean>;

    findByUserAndAnime(
        userId: number,
        animeId: number
    ): Promise<UserWatchAnime | null>;

    findByUserId(
        userId: number,
        findOptions: FindOptions
    ): Promise<FindRepository<UserWatchListItem>>;

    findWatchByUserAndAnimeIds(
        animeIds: number[],
        userId: number
    ): Promise<Map<number, { state: string; numEpisodes: number }>>;

    updateProgress(
        userId: number,
        animeId: number,
        numEpisodes: number,
        state: string,
        imported?: ImportedWatchDates
    ): Promise<UserWatchAnime>;
}
