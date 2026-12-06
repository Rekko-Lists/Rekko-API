import { z } from 'zod';
import { communityAccess } from '../community/communityAccess';
import { prisma } from '../../infraestructure/database/prisma.client';
import {
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ValidationError
} from '../../exceptions/exceptions';
import {
    discordApi,
    discordConfig,
    discordUserOf,
    exchangeCode,
    isBotEnabled,
    siteUrl
} from '../../infraestructure/services/discord/discord.client';
import { planOf } from '../../config/communityPlans';
import { WatchService } from '../anime/watch.service';

export const codeSchema = z.object({ code: z.string().min(1).max(200) });
export const channelSchema = z.object({
    channelId: z.string().regex(/^\d{5,25}$/)
});
export const followSchema = z.object({
    malId: z.number().int().positive()
});
export const watchPartySchema = z.object({
    malId: z.number().int().positive(),
    startsAt: z.coerce.date(),
    episode: z.number().int().min(1).max(5000).optional(),
    note: z.string().trim().max(300).optional()
});

const PROVIDER = 'discord';
const REKKO_ORANGE = 0xff9e00;
// Un aviso se manda como mucho una hora despues de la emision.
const NOTICE_WINDOW_MS = 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday'
];

// Respuestas a una interaccion de Discord.
const PONG = { type: 1 };
const ephemeral = (content: string) => ({
    type: 4,
    data: { content, flags: 64 }
});

/**
 * La emision mas reciente (en UTC) de un horario semanal de Japon, o null
 * si el horario no esta claro.
 */
export function lastBroadcast(
    dayOfWeek: string,
    startTime: string,
    now = new Date()
): Date | null {
    const day = WEEKDAYS.indexOf(String(dayOfWeek).toLowerCase());
    const match = /^(\d{1,2}):(\d{2})/.exec(String(startTime));
    if (day < 0 || !match) return null;

    // Se trabaja en "hora de Japon" desplazando el reloj 9 horas.
    const jstNow = new Date(now.getTime() + JST_OFFSET_MS);
    const candidate = new Date(
        Date.UTC(
            jstNow.getUTCFullYear(),
            jstNow.getUTCMonth(),
            jstNow.getUTCDate(),
            Number(match[1]),
            Number(match[2])
        )
    );
    const back = (jstNow.getUTCDay() - day + 7) % 7;
    candidate.setUTCDate(candidate.getUTCDate() - back);
    if (candidate > jstNow) candidate.setUTCDate(candidate.getUTCDate() - 7);
    return new Date(candidate.getTime() - JST_OFFSET_MS);
}

function watchedButton(malId: number) {
    return {
        type: 1,
        components: [
            {
                type: 2,
                style: 1,
                label: 'I watched it',
                custom_id: `watched:${malId}`
            },
            ...(siteUrl()
                ? [
                      {
                          type: 2,
                          style: 5,
                          label: 'Open in Rekko',
                          url: `${siteUrl()}/animes/${malId}`
                      }
                  ]
                : [])
        ]
    };
}

/**
 * Todo lo de Discord: vincular la cuenta, el bot de cada comunidad, los
 * avisos de episodio, las watch parties y el boton "I watched it".
 */
export class DiscordService {
    constructor(
        private readonly watch: WatchService,
        private readonly db = prisma
    ) {}

    /* ── Cuenta de Discord del usuario ───────────────────────────────── */

    async accountStatus(userId: number) {
        const account = await this.db.oAuthAccount.findFirst({
            where: { userId, provider: PROVIDER },
            select: { oauthAccountId: true }
        });
        return { linked: Boolean(account) };
    }

    async linkAccount(userId: number, code: string) {
        const token = await exchangeCode(code);
        const discordUser = await discordUserOf(token.access_token);

        const existing = await this.db.oAuthAccount.findUnique({
            where: {
                provider_providerUserId: {
                    provider: PROVIDER,
                    providerUserId: discordUser.id
                }
            }
        });
        if (existing && existing.userId !== userId) {
            throw new ConflictError(
                'That Discord account is linked to another Rekko account'
            );
        }
        // Una cuenta de Discord por persona: la nueva sustituye a la vieja.
        await this.db.$transaction([
            this.db.oAuthAccount.deleteMany({
                where: {
                    userId,
                    provider: PROVIDER,
                    providerUserId: { not: discordUser.id }
                }
            }),
            this.db.oAuthAccount.upsert({
                where: {
                    provider_providerUserId: {
                        provider: PROVIDER,
                        providerUserId: discordUser.id
                    }
                },
                create: {
                    userId,
                    provider: PROVIDER,
                    providerUserId: discordUser.id
                },
                update: {}
            })
        ]);
        return { linked: true, discordUsername: discordUser.username };
    }

    async unlinkAccount(userId: number) {
        await this.db.oAuthAccount.deleteMany({
            where: { userId, provider: PROVIDER }
        });
    }

    /* ── Bot en una comunidad ────────────────────────────────────────── */

    /** La comunidad, si quien pregunta es su dueno (o un admin de Rekko). */
    private async owned(
        slug: string,
        userId: number,
        siteRole?: string,
        allowMods = false
    ) {
        const community = await this.db.community.findUnique({
            where: { slug: String(slug).toLowerCase() }
        });
        if (!community) throw new NotFoundError('Community');
        const access = await communityAccess(
            community.communityId,
            userId,
            siteRole,
            this.db
        );
        // "Mods" son ahora quienes llevan una tag con algun permiso.
        const ok =
            access.isOwner ||
            access.isStaff ||
            (allowMods && access.permissions.size > 0);
        if (!ok) {
            throw new ForbiddenError(
                'Only the community team can do this'
            );
        }
        return community;
    }

    private requireBot() {
        if (!isBotEnabled()) {
            throw new ConflictError(
                'The Rekko bot for Discord is not available yet'
            );
        }
    }

    private connected(community: {
        discordGuildId: string | null;
        discordChannelId: string | null;
    }) {
        if (!community.discordGuildId) {
            throw new ConflictError(
                'Add the Rekko bot to your Discord server first'
            );
        }
        if (!community.discordChannelId) {
            throw new ConflictError(
                'Choose a Discord channel for this community first'
            );
        }
        return {
            guildId: community.discordGuildId,
            channelId: community.discordChannelId
        };
    }

    /** Estado para la pantalla de ajustes de la comunidad. */
    async communityStatus(
        slug: string,
        userId: number,
        siteRole?: string
    ) {
        const community = await this.owned(slug, userId, siteRole, true);
        const animes = await this.db.communityAnime.findMany({
            where: { communityId: community.communityId },
            orderBy: { addedAt: 'asc' },
            select: {
                anime: {
                    select: {
                        malId: true,
                        name: true,
                        imgMedium: true,
                        status: true
                    }
                }
            }
        });
        return {
            botAvailable: isBotEnabled(),
            clientId: discordConfig().clientId,
            guildName: community.discordGuildName,
            connected: Boolean(community.discordGuildId),
            channelId: community.discordChannelId,
            webhook: Boolean(community.discordWebhookUrl),
            maxFollowedAnime: planOf(community.plan).maxFollowedAnime,
            animes: animes.map((row: any) => ({
                malId: row.anime.malId,
                name: row.anime.name,
                img: row.anime.imgMedium,
                airing: row.anime.status === 'currently_airing'
            }))
        };
    }

    /** Tras anadir el bot: Discord devuelve un codigo y el servidor. */
    async connectGuild(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        code: string
    ) {
        this.requireBot();
        const community = await this.owned(slug, userId, siteRole);
        const token = await exchangeCode(code);
        const guild = token.guild;
        if (!guild?.id) {
            throw new ValidationError(
                'Discord did not say which server the bot was added to'
            );
        }
        await this.db.community.update({
            where: { communityId: community.communityId },
            data: {
                discordGuildId: String(guild.id),
                discordGuildName: String(guild.name ?? 'Discord').slice(
                    0,
                    100
                ),
                discordChannelId: null
            }
        });
    }

    async channels(slug: string, userId: number, siteRole?: string) {
        this.requireBot();
        const community = await this.owned(slug, userId, siteRole);
        if (!community.discordGuildId) return [];
        const channels = await discordApi<any[]>(
            'GET',
            `/guilds/${community.discordGuildId}/channels`
        );
        // 0 = texto, 5 = anuncios.
        return channels
            .filter((channel) => channel.type === 0 || channel.type === 5)
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
            .map((channel) => ({
                id: String(channel.id),
                name: String(channel.name)
            }));
    }

    async setChannel(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        channelId: string
    ) {
        const available = await this.channels(slug, userId, siteRole);
        if (!available.some((channel) => channel.id === channelId)) {
            throw new ValidationError(
                'That channel is not in your Discord server'
            );
        }
        await this.db.community.update({
            where: { slug: String(slug).toLowerCase() },
            data: { discordChannelId: channelId }
        });
    }

    async disconnect(slug: string, userId: number, siteRole?: string) {
        const community = await this.owned(slug, userId, siteRole);
        await this.db.community.update({
            where: { communityId: community.communityId },
            data: {
                discordGuildId: null,
                discordGuildName: null,
                discordChannelId: null
            }
        });
    }

    async followAnime(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        malId: number
    ) {
        const community = await this.owned(slug, userId, siteRole, true);
        const anime = await this.db.anime.findUnique({
            where: { malId },
            select: { animeId: true }
        });
        if (!anime) throw new NotFoundError('Anime', malId);
        const count = await this.db.communityAnime.count({
            where: { communityId: community.communityId }
        });
        const max = planOf(community.plan).maxFollowedAnime;
        if (count >= max) {
            throw new ConflictError(
                `This community can follow up to ${max} anime`
            );
        }
        await this.db.communityAnime.upsert({
            where: {
                communityId_animeId: {
                    communityId: community.communityId,
                    animeId: anime.animeId
                }
            },
            create: {
                communityId: community.communityId,
                animeId: anime.animeId,
                // Sin esto avisaria de la emision de esta misma hora.
                lastNoticeAt: new Date()
            },
            update: {}
        });
    }

    async unfollowAnime(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        malId: number
    ) {
        const community = await this.owned(slug, userId, siteRole, true);
        await this.db.communityAnime.deleteMany({
            where: {
                communityId: community.communityId,
                anime: { malId }
            }
        });
    }

    /* ── Mensajes del bot ────────────────────────────────────────────── */

    /**
     * Anuncia un post de la comunidad en Discord: por el bot si esta
     * conectado, y si no por el webhook. No espera ni falla.
     */
    announcePost(
        community: {
            name: string;
            discordChannelId: string | null;
            discordWebhookUrl: string | null;
        },
        postId: number
    ): void {
        const viaBot = isBotEnabled() && community.discordChannelId;
        const webhook = community.discordWebhookUrl;
        if (!viaBot && !webhook) return;

        this.db.post
            .findUnique({
                where: { postId },
                select: {
                    title: true,
                    description: true,
                    photo: true,
                    user: { select: { username: true } }
                }
            })
            .then((post: any) => {
                if (!post) return;
                const embed = {
                    title: post.title.slice(0, 256),
                    ...(siteUrl() && {
                        url: `${siteUrl()}/post/${postId}`
                    }),
                    description: (post.description ?? '').slice(0, 500),
                    color: REKKO_ORANGE,
                    author: {
                        name: `@${post.user?.username ?? 'rekko'}`
                    },
                    footer: { text: `${community.name} on Rekko` },
                    ...(post.photo &&
                        /^https:\/\//.test(post.photo) && {
                            image: { url: post.photo }
                        })
                };
                const body = {
                    allowed_mentions: { parse: [] },
                    embeds: [embed]
                };
                if (viaBot) {
                    return discordApi(
                        'POST',
                        `/channels/${community.discordChannelId}/messages`,
                        body
                    );
                }
                return fetch(webhook!, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: AbortSignal.timeout(5000),
                    body: JSON.stringify({ username: 'Rekko', ...body })
                });
            })
            .catch(() => undefined);
    }

    /** Crea el evento programado en Discord y lo anuncia en el canal. */
    async createWatchParty(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        input: z.infer<typeof watchPartySchema>
    ) {
        this.requireBot();
        const community = await this.owned(slug, userId, siteRole, true);
        const { guildId, channelId } = this.connected(community);
        if (input.startsAt.getTime() < Date.now() + 5 * 60 * 1000) {
            throw new ValidationError(
                'Pick a time at least five minutes from now'
            );
        }
        const anime = await this.db.anime.findUnique({
            where: { malId: input.malId },
            select: { name: true, duration: true, imgLarge: true }
        });
        if (!anime) throw new NotFoundError('Anime', input.malId);

        const title =
            `Watch party: ${anime.name}` +
            (input.episode ? `, episode ${input.episode}` : '');
        const minutes = Math.max(anime.duration ?? 24, 10) + 10;
        const event = await discordApi<{ id: string }>(
            'POST',
            `/guilds/${guildId}/scheduled-events`,
            {
                name: title.slice(0, 100),
                description: [
                    input.note,
                    `Organised from ${community.name} on Rekko.`
                ]
                    .filter(Boolean)
                    .join('\n\n')
                    .slice(0, 1000),
                privacy_level: 2,
                // 3 = fuera de Discord: cada cual lo ve donde quiera.
                entity_type: 3,
                entity_metadata: {
                    location: (
                        siteUrl()
                            ? `${siteUrl()}/c/${community.slug}`
                            : community.name
                    ).slice(0, 100)
                },
                scheduled_start_time: input.startsAt.toISOString(),
                scheduled_end_time: new Date(
                    input.startsAt.getTime() + minutes * 60 * 1000
                ).toISOString()
            }
        );
        const url = `https://discord.com/events/${guildId}/${event.id}`;
        const unix = Math.floor(input.startsAt.getTime() / 1000);

        await discordApi('POST', `/channels/${channelId}/messages`, {
            allowed_mentions: { parse: [] },
            content: url,
            embeds: [
                {
                    title: title.slice(0, 256),
                    // Discord pinta la hora en la zona de cada persona.
                    description:
                        `<t:${unix}:F> (<t:${unix}:R>)` +
                        (input.note ? `\n\n${input.note}` : '') +
                        '\n\nWhen you have seen it, press the button and Rekko adds the episode to your list.',
                    color: REKKO_ORANGE,
                    ...(anime.imgLarge && {
                        thumbnail: { url: anime.imgLarge }
                    })
                }
            ],
            components: [watchedButton(input.malId)]
        });
        return { url };
    }

    /**
     * Pasada del worker: avisa en cada comunidad de los episodios de sus
     * animes seguidos que se acaban de emitir en Japon.
     */
    async sendEpisodeNotices(now = new Date()): Promise<number> {
        if (!isBotEnabled()) return 0;
        const rows = await this.db.communityAnime.findMany({
            where: {
                community: {
                    discordChannelId: { not: null },
                    disabledAt: null
                },
                anime: { status: 'currently_airing' }
            },
            include: {
                community: {
                    select: { name: true, discordChannelId: true }
                },
                anime: {
                    select: {
                        malId: true,
                        name: true,
                        imgLarge: true,
                        endDate: true,
                        broadcast: true
                    }
                }
            }
        });

        let sent = 0;
        for (const row of rows as any[]) {
            const aired = lastBroadcast(
                row.anime.broadcast.dayOfWeek,
                row.anime.broadcast.startTime,
                now
            );
            if (!aired) continue;
            if (now.getTime() - aired.getTime() > NOTICE_WINDOW_MS) continue;
            if (row.lastNoticeAt && row.lastNoticeAt >= aired) continue;
            // Ya termino de emitirse aunque el estado no se haya refrescado.
            if (
                row.anime.endDate &&
                aired.getTime() > row.anime.endDate.getTime() + DAY_MS
            ) {
                continue;
            }

            try {
                await discordApi(
                    'POST',
                    `/channels/${row.community.discordChannelId}/messages`,
                    {
                        allowed_mentions: { parse: [] },
                        embeds: [
                            {
                                title: `${row.anime.name}: new episode`,
                                description:
                                    `It aired in Japan <t:${Math.floor(aired.getTime() / 1000)}:R>.` +
                                    '\n\nWatched it? Press the button and Rekko adds the episode to your list.',
                                color: REKKO_ORANGE,
                                footer: {
                                    text: `${row.community.name} on Rekko`
                                },
                                ...(row.anime.imgLarge && {
                                    thumbnail: { url: row.anime.imgLarge }
                                })
                            }
                        ],
                        components: [watchedButton(row.anime.malId)]
                    }
                );
                sent++;
            } catch (error) {
                console.error(
                    `[discord] episode notice for ${row.anime.malId} failed:`,
                    error instanceof Error ? error.message : error
                );
            }
            // Se marca aunque falle: no reintenta en bucle un canal roto.
            await this.db.communityAnime.update({
                where: {
                    communityId_animeId: {
                        communityId: row.communityId,
                        animeId: row.animeId
                    }
                },
                data: { lastNoticeAt: aired }
            });
        }
        return sent;
    }

    /* ── Interacciones (botones) ─────────────────────────────────────── */

    /** Respuesta a una interaccion ya verificada. */
    async handleInteraction(interaction: any): Promise<object> {
        if (interaction?.type === 1) return PONG;
        if (interaction?.type !== 3) {
            return ephemeral('Rekko does not know that one.');
        }

        const match = /^watched:(\d+)$/.exec(
            String(interaction.data?.custom_id ?? '')
        );
        const discordId =
            interaction.member?.user?.id ?? interaction.user?.id;
        const messageId = interaction.message?.id;
        if (!match || !discordId || !messageId) {
            return ephemeral('Rekko does not know that one.');
        }
        const malId = Number(match[1]);

        const account = await this.db.oAuthAccount.findUnique({
            where: {
                provider_providerUserId: {
                    provider: PROVIDER,
                    providerUserId: String(discordId)
                }
            }
        });
        if (!account) {
            return ephemeral(
                'Your Discord account is not linked to Rekko yet. Link it here and press the button again: ' +
                    `${siteUrl()}/settings`
            );
        }

        const anime = await this.db.anime.findUnique({
            where: { malId },
            select: { animeId: true, name: true, numEpisodes: true }
        });
        if (!anime) return ephemeral('Rekko cannot find that anime.');

        try {
            await this.db.discordWatchClick.create({
                data: {
                    messageId: String(messageId),
                    userId: account.userId
                }
            });
        } catch {
            return ephemeral(
                'You already told Rekko about this one. Your list is up to date.'
            );
        }

        const current = await this.db.userWatchAnime.findFirst({
            where: { userId: account.userId, animeId: anime.animeId },
            select: { numEpisodes: true, state: true }
        });
        const total = anime.numEpisodes;
        const seen = current?.numEpisodes ?? 0;
        if (total > 0 && seen >= total) {
            return ephemeral(
                `You already have all ${total} episodes of ${anime.name} in your list.`
            );
        }
        const next = seen + 1;
        const done = total > 0 && next >= total;
        await this.watch.updateProgress(
            account.userId,
            malId,
            next,
            done ? 'COMPLETED' : 'WATCHING'
        );
        return ephemeral(
            done
                ? `Episode ${next} of ${anime.name} added. That was the last one: marked as completed in Rekko.`
                : `Episode ${next} of ${anime.name} added to your Rekko list.`
        );
    }
}
