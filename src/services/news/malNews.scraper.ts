import * as cheerio from 'cheerio';

/**
 * Scraper de las noticias de MyAnimeList.
 *
 * Fuente principal: el listado HTML (https://myanimelist.net/news, 20
 * articulos por pagina) porque trae autor, etiquetas y comentarios.
 * El feed RSS oficial se usa para dos cosas:
 *   - afinar la fecha: el HTML solo da "4 hours ago" o "Dec 3, 8:34 AM"
 *     (hora del Pacifico, sin anio); el RSS da el segundo exacto.
 *   - plan B si MAL bloquea o cambia el HTML.
 *
 * Es educado a proposito: como mucho 2 paginas de listado + el RSS por
 * ejecucion, con 1.5s entre peticiones.
 */

const NEWS_URL = 'https://myanimelist.net/news';
const RSS_URL = 'https://myanimelist.net/rss/news.xml';
const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15_000;
const DELAY_MS = 1_500;
const MAX_LIST_PAGES = 2;
// MAL muestra las horas en hora del Pacifico a quien no ha iniciado sesion.
const MAL_TIMEZONE = 'America/Los_Angeles';

export interface ScrapedNews {
    malNewsId: number;
    title: string;
    excerpt: string;
    url: string;
    imageUrl: string | null;
    author: string | null;
    publishedAt: Date;
    /** true si la fecha viene del RSS (exacta al segundo). */
    publishedAtExact: boolean;
    /** null cuando la fuente no lo trae (RSS). */
    commentsCount: number | null;
    /** null cuando la fuente no lo trae (RSS). */
    tags: string[] | null;
    /** El listado no enlaza animes; queda vacio salvo que la fuente lo de. */
    relatedMalIds: number[];
}

export interface MalNewsScrapeResult {
    items: ScrapedNews[];
    source: 'html' | 'rss';
    warnings: string[];
}

export class MalNewsBlockedError extends Error {
    constructor(
        message: string,
        public readonly status?: number
    ) {
        super(message);
        this.name = 'MalNewsBlockedError';
    }
}

const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

const clean = (value: string | undefined | null): string =>
    (value ?? '').replace(/\s+/g, ' ').trim();

async function fetchText(url: string): Promise<string> {
    const response = await fetch(url, {
        headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9'
        },
        signal: AbortSignal.timeout(TIMEOUT_MS)
    });

    if ([403, 429, 503].includes(response.status)) {
        throw new MalNewsBlockedError(
            `MAL blocked ${url} (HTTP ${response.status})`,
            response.status
        );
    }
    if (!response.ok) {
        throw new Error(`MAL ${url} -> HTTP ${response.status}`);
    }
    return response.text();
}

export function extractNewsId(url: string): number | null {
    const match = /\/news\/(\d+)/.exec(url);
    if (!match) return null;
    const id = Number(match[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Las miniaturas del listado son `/r/100x156/s/...jpeg?s=<firma>`.
 * Quitando el prefijo de redimension y la firma queda el original, que
 * es la misma URL que publica el propio RSS en <media:thumbnail>.
 */
export function upgradeImageUrl(
    raw: string | undefined | null
): string | null {
    const url = clean(raw);
    if (!/^https?:\/\//i.test(url)) return null;
    if (!/\/r\/\d+x\d+\//.test(url)) return url;
    return url.replace(/\/r\/\d+x\d+\//, '/').replace(/\?.*$/, '');
}

/** Minutos que `timeZone` va por delante de UTC en ese instante. */
function zoneOffsetMinutes(at: Date, timeZone: string): number {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric'
    }).formatToParts(at);
    const get = (type: string): number =>
        Number(parts.find((p) => p.type === type)?.value);
    const asUtc = Date.UTC(
        get('year'),
        get('month') - 1,
        get('day'),
        get('hour'),
        get('minute'),
        get('second')
    );
    return Math.round((asUtc - at.getTime()) / 60_000);
}

function zonedToUtc(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    timeZone: string
): Date {
    const guess = Date.UTC(year, month, day, hour, minute);
    const offset = zoneOffsetMinutes(new Date(guess), timeZone);
    return new Date(guess - offset * 60_000);
}

function zonedYmd(
    at: Date,
    timeZone: string
): { year: number; month: number; day: number } {
    const shifted = new Date(
        at.getTime() + zoneOffsetMinutes(at, timeZone) * 60_000
    );
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth(),
        day: shifted.getUTCDate()
    };
}

const MONTHS = [
    'jan',
    'feb',
    'mar',
    'apr',
    'may',
    'jun',
    'jul',
    'aug',
    'sep',
    'oct',
    'nov',
    'dec'
];

function to24h(hour: number, meridiem: string): number {
    const h = hour % 12;
    return meridiem.toUpperCase() === 'PM' ? h + 12 : h;
}

/**
 * Formatos vistos en el listado: "4 hours ago", "35 minutes ago",
 * "Today, 1:45 AM", "Yesterday, 3:16 AM", "Dec 3, 8:34 AM" y, para
 * otros anios, "Dec 3, 2025 8:34 AM".
 */
export function parseMalDate(
    raw: string,
    now: Date = new Date()
): Date | null {
    const text = clean(raw);
    if (!text) return null;

    const relative =
        /^(\d+)\s+(second|minute|hour|day)s?\s+ago$/i.exec(text);
    if (relative) {
        const unit = {
            second: 1_000,
            minute: 60_000,
            hour: 3_600_000,
            day: 86_400_000
        }[relative[2].toLowerCase()]!;
        return new Date(now.getTime() - Number(relative[1]) * unit);
    }

    const dayWord =
        /^(today|yesterday),?\s+(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(
            text
        );
    if (dayWord) {
        const base =
            dayWord[1].toLowerCase() === 'today'
                ? now
                : new Date(now.getTime() - 86_400_000);
        const { year, month, day } = zonedYmd(base, MAL_TIMEZONE);
        return zonedToUtc(
            year,
            month,
            day,
            to24h(Number(dayWord[2]), dayWord[4]),
            Number(dayWord[3]),
            MAL_TIMEZONE
        );
    }

    const absolute =
        /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?(?:\s+(\d{4}),?)?\s+(\d{1,2}):(\d{2})\s*([AP]M)$/.exec(
            text
        );
    if (absolute) {
        const month = MONTHS.indexOf(absolute[1].toLowerCase());
        if (month < 0) return null;
        const day = Number(absolute[2]);
        const hour = to24h(Number(absolute[4]), absolute[6]);
        const minute = Number(absolute[5]);

        if (absolute[3]) {
            return zonedToUtc(
                Number(absolute[3]),
                month,
                day,
                hour,
                minute,
                MAL_TIMEZONE
            );
        }

        // Sin anio: el actual, o el anterior si eso cae en el futuro
        // (p. ej. "Dec 30" leido en enero).
        const currentYear = zonedYmd(now, MAL_TIMEZONE).year;
        const candidate = zonedToUtc(
            currentYear,
            month,
            day,
            hour,
            minute,
            MAL_TIMEZONE
        );
        if (candidate.getTime() > now.getTime() + 86_400_000) {
            return zonedToUtc(
                currentYear - 1,
                month,
                day,
                hour,
                minute,
                MAL_TIMEZONE
            );
        }
        return candidate;
    }

    return null;
}

export function parseNewsListHtml(
    html: string,
    now: Date = new Date()
): ScrapedNews[] {
    const $ = cheerio.load(html);
    const items: ScrapedNews[] = [];

    $('.news-unit').each((_index, element) => {
        try {
            const unit = $(element);
            const link = unit.find('p.title a').first();
            const href = clean(link.attr('href'));
            const title = clean(link.text());
            // Los bloques de publicidad tambien son `.news-unit`.
            if (!href || !title) return;

            const malNewsId = extractNewsId(href);
            if (malNewsId === null) return;

            const info = unit.find('.information .info').first();
            // "4 hours ago by <a>autor</a> <a class=comment>3 Comments</a>"
            const infoText = clean(
                info.clone().children().remove().end().text()
            );
            const publishedAt = parseMalDate(
                infoText.replace(/\s*by\s*$/i, ''),
                now
            );
            if (!publishedAt) return;

            const author = clean(
                info.find('a[href*="/profile/"]').first().text()
            );
            const commentsMatch = /(\d[\d,]*)/.exec(
                clean(info.find('a.comment').first().text())
            );

            const tags: string[] = [];
            unit.find('.tags a.tag').each((_i, tag) => {
                const name = clean($(tag).text());
                if (name && !tags.includes(name)) tags.push(name);
            });

            const img = unit.find('a.image-link img').first();

            items.push({
                malNewsId,
                title,
                excerpt: clean(unit.find('.text').first().text()),
                url: `${NEWS_URL}/${malNewsId}`,
                imageUrl: upgradeImageUrl(
                    img.attr('data-src') ?? img.attr('src')
                ),
                author: author || null,
                publishedAt,
                publishedAtExact: false,
                commentsCount: commentsMatch
                    ? Number(commentsMatch[1].replace(/,/g, ''))
                    : 0,
                tags,
                relatedMalIds: []
            });
        } catch {
            // Un articulo roto no tumba el resto.
        }
    });

    return items;
}

export function parseNewsRss(xml: string): ScrapedNews[] {
    const $ = cheerio.load(xml, { xmlMode: true });
    const items: ScrapedNews[] = [];

    $('item').each((_index, element) => {
        try {
            const item = $(element);
            const link =
                clean(item.children('link').first().text()) ||
                clean(item.children('guid').first().text());
            const malNewsId = extractNewsId(link);
            const title = clean(
                item.children('title').first().text()
            );
            const publishedAt = new Date(
                clean(item.children('pubDate').first().text())
            );
            if (
                malNewsId === null ||
                !title ||
                Number.isNaN(publishedAt.getTime())
            ) {
                return;
            }

            // La descripcion viene doblemente escapada (&amp;eacute;).
            const excerpt = clean(
                cheerio
                    .load(
                        item.children('description').first().text()
                    )
                    .text()
            );

            items.push({
                malNewsId,
                title,
                excerpt,
                url: `${NEWS_URL}/${malNewsId}`,
                imageUrl: upgradeImageUrl(
                    item
                        .children('media\\:thumbnail')
                        .first()
                        .text()
                ),
                author: null,
                publishedAt,
                publishedAtExact: true,
                commentsCount: null,
                tags: null,
                relatedMalIds: []
            });
        } catch {
            // Un articulo roto no tumba el resto.
        }
    });

    return items;
}

function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export class MalNewsScraper {
    constructor(
        private readonly maxPages: number = MAX_LIST_PAGES
    ) {}

    async scrape(): Promise<MalNewsScrapeResult> {
        const warnings: string[] = [];
        const byId = new Map<number, ScrapedNews>();
        const pages = Math.min(this.maxPages, MAX_LIST_PAGES);
        let requests = 0;

        const politeFetch = async (url: string): Promise<string> => {
            if (requests++ > 0) await sleep(DELAY_MS);
            return fetchText(url);
        };

        for (let page = 1; page <= pages; page++) {
            const url =
                page === 1 ? NEWS_URL : `${NEWS_URL}?p=${page}`;
            try {
                const parsed = parseNewsListHtml(
                    await politeFetch(url)
                );
                if (parsed.length === 0) {
                    warnings.push(
                        `html page ${page}: 0 articles parsed (blocked, captcha or markup changed)`
                    );
                    break;
                }
                for (const item of parsed) {
                    if (!byId.has(item.malNewsId)) {
                        byId.set(item.malNewsId, item);
                    }
                }
            } catch (error) {
                warnings.push(
                    `html page ${page}: ${describe(error)}`
                );
                // Bloqueados o caidos: no insistimos con mas paginas.
                break;
            }
        }

        const source: 'html' | 'rss' =
            byId.size > 0 ? 'html' : 'rss';

        try {
            const rssItems = parseNewsRss(
                await politeFetch(RSS_URL)
            );
            for (const rssItem of rssItems) {
                const existing = byId.get(rssItem.malNewsId);
                if (existing) {
                    existing.publishedAt = rssItem.publishedAt;
                    existing.publishedAtExact = true;
                    existing.imageUrl ??= rssItem.imageUrl;
                } else {
                    byId.set(rssItem.malNewsId, rssItem);
                }
            }
        } catch (error) {
            warnings.push(`rss: ${describe(error)}`);
        }

        if (byId.size === 0) {
            throw new MalNewsBlockedError(
                `MAL news unavailable: ${warnings.join('; ')}`
            );
        }

        const items = [...byId.values()].sort(
            (a, b) =>
                b.publishedAt.getTime() - a.publishedAt.getTime()
        );
        return { items, source, warnings };
    }
}
