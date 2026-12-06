import {
    NewsItem,
    NewsRepository,
    NewsUpsertInput
} from '../../../../domain/repositories/news/News.repository';
import { prisma } from '../../../database/prisma.client';
import { handlePrismaError } from '../../../errors/prisma.errors';

export class NewsPrismaRepository implements NewsRepository {
    constructor(private readonly db = prisma) {}

    async upsertMany(items: NewsUpsertInput[]): Promise<number> {
        if (!items || items.length === 0) return 0;

        try {
            const existing = await this.db.news.findMany({
                where: {
                    malNewsId: { in: items.map((i) => i.malNewsId) }
                },
                select: { malNewsId: true }
            });
            const known = new Set<number>(
                existing.map(
                    (n: { malNewsId: number }) => n.malNewsId
                )
            );

            let created = 0;
            for (const item of items) {
                await this.db.news.upsert({
                    where: { malNewsId: item.malNewsId },
                    update: {
                        title: item.title,
                        url: item.url,
                        ...(item.excerpt
                            ? { excerpt: item.excerpt }
                            : {}),
                        ...(item.imageUrl
                            ? { imageUrl: item.imageUrl }
                            : {}),
                        ...(item.author
                            ? { author: item.author }
                            : {}),
                        ...(item.publishedAtExact
                            ? { publishedAt: item.publishedAt }
                            : {}),
                        ...(item.commentsCount !== null
                            ? { commentsCount: item.commentsCount }
                            : {}),
                        ...(item.tags !== null
                            ? { tags: item.tags }
                            : {}),
                        ...(item.relatedMalIds.length > 0
                            ? { relatedMalIds: item.relatedMalIds }
                            : {})
                    },
                    create: {
                        malNewsId: item.malNewsId,
                        title: item.title,
                        excerpt: item.excerpt,
                        url: item.url,
                        imageUrl: item.imageUrl,
                        author: item.author,
                        publishedAt: item.publishedAt,
                        commentsCount: item.commentsCount ?? 0,
                        tags: item.tags ?? [],
                        relatedMalIds: item.relatedMalIds
                    }
                });
                if (!known.has(item.malNewsId)) {
                    known.add(item.malNewsId);
                    created++;
                }
            }
            return created;
        } catch (error) {
            handlePrismaError(error);
        }
    }

    async findLatest(options: {
        page: number;
        limit: number;
    }): Promise<{ items: NewsItem[]; total: number }> {
        try {
            const [items, total] = await Promise.all([
                this.db.news.findMany({
                    orderBy: [
                        { publishedAt: 'desc' },
                        { malNewsId: 'desc' }
                    ],
                    skip: (options.page - 1) * options.limit,
                    take: options.limit
                }),
                this.db.news.count()
            ]);
            return { items, total };
        } catch (error) {
            handlePrismaError(error);
        }
    }
}
