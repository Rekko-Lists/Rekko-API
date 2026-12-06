import { z } from 'zod';
import { prisma } from '../../infraestructure/database/prisma.client';
import {
    AppError,
    ConflictError,
    ForbiddenError,
    NotFoundError
} from '../../exceptions/exceptions';
import { communityAccess } from './communityAccess';

export const CHAT_MESSAGE_MAX = 500;
export const CHAT_SLOWMODE_CHOICES = [0, 5, 10, 30, 60, 300] as const;
// Retencion: lo justo para que el chat tenga contexto sin llenar la BD.
export const CHAT_KEEP_PER_COMMUNITY = 500;
export const CHAT_KEEP_DAYS = 30;

const PAGE = 50;
const CACHE_MS = 30_000;
const MEMBER_CACHE_MS = 60_000;

export const chatMessageSchema = z.object({
    body: z.string().trim().min(1).max(CHAT_MESSAGE_MAX)
});

/** 429 con los segundos que faltan, para que el cliente cuente atras. */
export class SlowModeError extends AppError {
    constructor(waitSeconds: number) {
        super(
            `Slow mode is on. Wait ${waitSeconds} second${waitSeconds === 1 ? '' : 's'}.`,
            429,
            'CHAT_SLOW_MODE',
            true,
            { type: 'RATE_LIMIT', waitSeconds }
        );
        Object.setPrototypeOf(this, SlowModeError.prototype);
    }
}

interface Room {
    communityId: number;
    enabled: boolean;
    slowmode: number;
    disabled: boolean;
    at: number;
}

interface Removed {
    id: number;
    at: number;
}

/**
 * Chat general de cada comunidad. Los clientes preguntan cada pocos
 * segundos "que hay despues del mensaje N": casi siempre la respuesta es
 * "nada", asi que el ultimo id de cada sala, la sala y quien es miembro
 * se guardan en memoria y esa pregunta no toca la base de datos.
 * (Vale mientras la API sea un solo proceso, como hoy.)
 */
export class CommunityChatService {
    private rooms = new Map<string, Room>();
    private latest = new Map<number, number>();
    private members = new Map<string, number>();
    private removed = new Map<number, Removed[]>();

    constructor(private readonly db = prisma) {}

    /** Tras cambiar los ajustes del chat o inhabilitar la comunidad. */
    forget(slug: string) {
        this.rooms.delete(String(slug).toLowerCase());
    }

    private async room(slug: string): Promise<Room> {
        const key = String(slug).toLowerCase();
        const cached = this.rooms.get(key);
        if (cached && Date.now() - cached.at < CACHE_MS) return cached;
        const community = await this.db.community.findUnique({
            where: { slug: key },
            select: {
                communityId: true,
                chatEnabled: true,
                chatSlowmode: true,
                disabledAt: true
            }
        });
        if (!community) throw new NotFoundError('Community');
        const room = {
            communityId: community.communityId,
            enabled: community.chatEnabled,
            slowmode: community.chatSlowmode,
            disabled: Boolean(community.disabledAt),
            at: Date.now()
        };
        this.rooms.set(key, room);
        return room;
    }

    private async open(slug: string): Promise<Room> {
        const room = await this.room(slug);
        if (room.disabled) {
            throw new ConflictError(
                'This community has been disabled by the Rekko team'
            );
        }
        if (!room.enabled) {
            throw new ConflictError('Chat is turned off in this community');
        }
        return room;
    }

    /** El chat es de los miembros: para leerlo y para escribir. */
    private async requireMember(room: Room, userId: number) {
        const key = `${room.communityId}:${userId}`;
        const seen = this.members.get(key);
        if (seen && Date.now() - seen < MEMBER_CACHE_MS) return;
        const member = await this.db.communityMember.findUnique({
            where: {
                communityId_userId: {
                    communityId: room.communityId,
                    userId
                }
            },
            select: { userId: true }
        });
        if (!member) {
            this.members.delete(key);
            throw new ForbiddenError('Join the community to use its chat');
        }
        this.members.set(key, Date.now());
    }

    private async latestId(communityId: number): Promise<number> {
        const known = this.latest.get(communityId);
        if (known !== undefined) return known;
        const last = await this.db.communityChatMessage.findFirst({
            where: { communityId },
            orderBy: { messageId: 'desc' },
            select: { messageId: true }
        });
        const id = last?.messageId ?? 0;
        this.latest.set(communityId, id);
        return id;
    }

    private async present(communityId: number, rows: any[]) {
        const userIds = [
            ...new Set(
                rows
                    .map((row) => row.userId)
                    .filter((id): id is number => id !== null)
            )
        ];
        const cards = userIds.length
            ? await this.db.communityMember.findMany({
                  where: { communityId, userId: { in: userIds } },
                  select: {
                      userId: true,
                      role: true,
                      alias: true,
                      tags: { select: { tagId: true } }
                  }
              })
            : [];
        const cardOf = new Map<number, any>(
            cards.map((card: any) => [card.userId, card])
        );
        return rows.map((row) => {
            const card = row.userId !== null ? cardOf.get(row.userId) : null;
            return {
                id: row.messageId,
                body: row.body,
                createdAt: row.createdAt,
                user: row.user
                    ? {
                          username: row.user.username,
                          profileImage: row.user.profileImage
                      }
                    : null,
                member: card
                    ? {
                          role: card.role,
                          alias: card.alias,
                          tagIds: card.tags.map((t: any) => t.tagId)
                      }
                    : null
            };
        });
    }

    private readonly include = {
        user: { select: { username: true, profileImage: true } }
    } as const;

    /**
     * Sin `after` ni `before`: los ultimos mensajes. Con `after`: lo
     * nuevo desde ese id (y lo borrado mientras tanto). Con `before`:
     * una pagina mas antigua.
     */
    async read(
        slug: string,
        userId: number,
        cursor: { after?: number; before?: number }
    ) {
        const room = await this.open(slug);
        await this.requireMember(room, userId);
        const { communityId } = room;
        const meta = { slowmode: room.slowmode };

        if (cursor.after !== undefined) {
            const removed = (this.removed.get(communityId) ?? [])
                .filter((item) => Date.now() - item.at < 120_000)
                .map((item) => item.id);
            if ((await this.latestId(communityId)) <= cursor.after) {
                return { messages: [], removed, ...meta };
            }
            const rows = await this.db.communityChatMessage.findMany({
                where: { communityId, messageId: { gt: cursor.after } },
                orderBy: { messageId: 'asc' },
                take: PAGE,
                include: this.include
            });
            return {
                messages: await this.present(communityId, rows),
                removed,
                ...meta
            };
        }

        const rows = await this.db.communityChatMessage.findMany({
            where: {
                communityId,
                ...(cursor.before !== undefined && {
                    messageId: { lt: cursor.before }
                })
            },
            orderBy: { messageId: 'desc' },
            take: PAGE,
            include: this.include
        });
        return {
            messages: await this.present(communityId, rows.reverse()),
            removed: [],
            hasEarlier: rows.length === PAGE,
            ...meta
        };
    }

    async send(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        body: string
    ) {
        const room = await this.open(slug);
        await this.requireMember(room, userId);
        const { communityId } = room;

        if (room.slowmode > 0) {
            const access = await communityAccess(
                communityId,
                userId,
                siteRole,
                this.db
            );
            // Quien modera no espera.
            if (!access.permissions.has('CONTENT')) {
                const last = await this.db.communityChatMessage.findFirst({
                    where: { communityId, userId },
                    orderBy: { messageId: 'desc' },
                    select: { createdAt: true }
                });
                if (last) {
                    const waited =
                        (Date.now() - last.createdAt.getTime()) / 1000;
                    if (waited < room.slowmode) {
                        throw new SlowModeError(
                            Math.ceil(room.slowmode - waited)
                        );
                    }
                }
            }
        }

        const row = await this.db.communityChatMessage.create({
            data: { communityId, userId, body },
            include: this.include
        });
        this.latest.set(communityId, row.messageId);
        const [message] = await this.present(communityId, [row]);
        return { message, slowmode: room.slowmode };
    }

    /** El autor borra los suyos; con "Moderate content", cualquiera. */
    async remove(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        messageId: number
    ) {
        const room = await this.room(slug);
        const message = await this.db.communityChatMessage.findFirst({
            where: { messageId, communityId: room.communityId },
            select: { userId: true }
        });
        if (!message) throw new NotFoundError('Message', messageId);
        if (message.userId !== userId) {
            const access = await communityAccess(
                room.communityId,
                userId,
                siteRole,
                this.db
            );
            if (!access.permissions.has('CONTENT')) {
                throw new ForbiddenError(
                    'Only the author or a moderator can remove it'
                );
            }
        }
        await this.db.communityChatMessage.delete({ where: { messageId } });
        const list = (this.removed.get(room.communityId) ?? []).filter(
            (item) => Date.now() - item.at < 120_000
        );
        list.push({ id: messageId, at: Date.now() });
        this.removed.set(room.communityId, list);
    }

    /** Limpieza diaria (worker): mensajes viejos y el exceso por sala. */
    async cleanup(now = new Date()): Promise<number> {
        const old = await this.db.communityChatMessage.deleteMany({
            where: {
                createdAt: {
                    lt: new Date(
                        now.getTime() - CHAT_KEEP_DAYS * 24 * 60 * 60 * 1000
                    )
                }
            }
        });
        const excess = await this.db.$executeRaw`
            DELETE FROM community_chat_message m
            USING (
                SELECT message_id,
                       ROW_NUMBER() OVER (
                           PARTITION BY community_id
                           ORDER BY message_id DESC
                       ) AS n
                FROM community_chat_message
            ) ranked
            WHERE ranked.message_id = m.message_id
              AND ranked.n > ${CHAT_KEEP_PER_COMMUNITY}
        `;
        return old.count + Number(excess);
    }
}
