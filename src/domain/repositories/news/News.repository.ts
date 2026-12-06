export interface NewsItem {
    id: number;
    malNewsId: number;
    title: string;
    excerpt: string;
    url: string;
    imageUrl: string | null;
    author: string | null;
    publishedAt: Date;
    commentsCount: number;
    tags: string[];
    relatedMalIds: number[];
    createdAt: Date;
    updatedAt: Date;
}

export interface NewsUpsertInput {
    malNewsId: number;
    title: string;
    excerpt: string;
    url: string;
    imageUrl: string | null;
    author: string | null;
    publishedAt: Date;
    /**
     * false = fecha aproximada ("4 hours ago"): sirve para crear la fila
     * pero no pisa la fecha ya guardada.
     */
    publishedAtExact: boolean;
    /** null = la fuente no lo trae; no se pisa lo guardado. */
    commentsCount: number | null;
    /** null = la fuente no lo trae; no se pisa lo guardado. */
    tags: string[] | null;
    relatedMalIds: number[];
}

export interface NewsRepository {
    /** Upsert por malNewsId. Devuelve cuantas filas eran nuevas. */
    upsertMany(items: NewsUpsertInput[]): Promise<number>;

    findLatest(options: {
        page: number;
        limit: number;
    }): Promise<{ items: NewsItem[]; total: number }>;
}
