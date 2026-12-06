import { Request, Response } from 'express';
import { catchAsync } from '../../utils/http/catchAsync';
import { ok } from '../../utils/http/response';

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;

function toPositiveInt(value: unknown, fallback: number): number {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) && parsed >= 1
        ? parsed
        : fallback;
}

export const getNews = catchAsync(
    async (req: Request, res: Response) => {
        const page = toPositiveInt(req.query.page, 1);
        const limit = Math.min(
            toPositiveInt(req.query.limit, DEFAULT_LIMIT),
            MAX_LIMIT
        );

        const { services } = req.container!;
        const result = await services.news.getLatest(page, limit);

        ok(res, 'News found', {
            news: result.news.map((item) => ({
                id: item.id,
                malNewsId: item.malNewsId,
                title: item.title,
                excerpt: item.excerpt,
                url: item.url,
                imageUrl: item.imageUrl,
                author: item.author,
                publishedAt: item.publishedAt.toISOString(),
                commentsCount: item.commentsCount,
                tags: item.tags,
                relatedMalIds: item.relatedMalIds
            })),
            pagination: result.pagination
        });
    }
);
