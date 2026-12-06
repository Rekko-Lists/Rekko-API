import {
    NewsItem,
    NewsRepository
} from '../../domain/repositories/news/News.repository';
import { MalNewsScraper } from './malNews.scraper';

export interface NewsPage {
    news: NewsItem[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        pages: number;
    };
}

export class NewsService {
    constructor(
        private readonly newsRepository: NewsRepository,
        private readonly scraper: MalNewsScraper = new MalNewsScraper()
    ) {}

    /**
     * Lee las ultimas noticias de MyAnimeList y las guarda.
     * `seen` = articulos leidos; `saved` = los que no teniamos.
     */
    async refreshFromMal(): Promise<{
        seen: number;
        saved: number;
    }> {
        const { items, source, warnings } =
            await this.scraper.scrape();

        for (const warning of warnings) {
            console.warn(`[news] ${warning}`);
        }
        if (source === 'rss') {
            console.warn(
                '[news] HTML list unavailable; used the RSS feed (no author, tags or comments)'
            );
        }

        const saved = await this.newsRepository.upsertMany(items);
        return { seen: items.length, saved };
    }

    async getLatest(page: number, limit: number): Promise<NewsPage> {
        const { items, total } =
            await this.newsRepository.findLatest({ page, limit });

        return {
            news: items,
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        };
    }
}
