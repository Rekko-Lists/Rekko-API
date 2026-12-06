import { z } from 'zod';
import { prisma } from '../../infraestructure/database/prisma.client';
import {
    AppError,
    NotFoundError,
    ValidationError
} from '../../exceptions/exceptions';
import { UserRole } from '../../domain/schemas/user/user.schemas';
import { REPORT_REASONS } from './moderation.service';

export const SANCTION_KINDS = ['WARNING', 'SUSPENSION', 'BAN'] as const;
export type SanctionKind = (typeof SANCTION_KINDS)[number];

// Lo que promete la pagina de normas: suspension de 3 a 30 dias.
export const SUSPENSION_MIN_DAYS = 3;
export const SUSPENSION_MAX_DAYS = 30;

export const createSanctionSchema = z
    .object({
        kind: z.enum(SANCTION_KINDS),
        reason: z.enum(REPORT_REASONS),
        note: z.string().trim().max(280).optional(),
        days: z
            .number()
            .int()
            .min(SUSPENSION_MIN_DAYS)
            .max(SUSPENSION_MAX_DAYS)
            .optional(),
        postId: z.number().int().positive().optional()
    })
    .refine((s) => s.kind !== 'SUSPENSION' || s.days !== undefined, {
        message: `A suspension lasts ${SUSPENSION_MIN_DAYS} to ${SUSPENSION_MAX_DAYS} days`,
        path: ['days']
    });

export type CreateSanctionInput = z.infer<typeof createSanctionSchema>;

// Retencion: lo justo para detectar reincidentes sin acumular filas.
const DAY_MS = 24 * 60 * 60 * 1000;
export const WARNING_KEEP_DAYS = 90;
export const ENDED_SANCTION_KEEP_DAYS = 180;
export const STALE_REPORT_DAYS = 90;
export const BANNED_ACCOUNT_KEEP_DAYS = 30;

const REASON_LABEL: Record<string, string> = {
    spam: 'spam',
    spoilers: 'unmarked spoilers',
    harassment: 'harassment',
    nsfw: 'inappropriate content',
    off_topic: 'off-topic posting',
    other: 'breaking the site rules'
};

const STAFF: UserRole[] = ['ADMIN', 'MODERATOR'];

/** 403 con un mensaje que el cliente puede enseñar tal cual. */
export class AccountSuspendedError extends AppError {
    constructor(until: Date | null, reason: string) {
        const why = REASON_LABEL[reason] ?? REASON_LABEL.other;
        super(
            until
                ? `Your account is suspended until ${until.toISOString().slice(0, 10)} for ${why}.`
                : `Your account has been permanently banned for ${why}.`,
            403,
            'AUTH_ACCOUNT_SUSPENDED',
            true,
            { type: 'AUTHORIZATION', until, reason }
        );
        Object.setPrototypeOf(this, AccountSuspendedError.prototype);
    }
}

interface ActiveBan {
    until: Date | null;
    reason: string;
}

// El access token dura 15 minutos y no se consulta la BD en cada
// peticion: esta tabla en memoria corta al usuario en el acto. Se
// rellena al arrancar y al sancionar; si el proceso se reinicia sin
// ella, el refresh (que si mira la BD) lo para igualmente.
const bannedNow = new Map<number, ActiveBan>();

export function bannedInMemory(userId: number): ActiveBan | null {
    const ban = bannedNow.get(userId);
    if (!ban) return null;
    if (ban.until && ban.until.getTime() <= Date.now()) {
        bannedNow.delete(userId);
        return null;
    }
    return ban;
}

const activeBanWhere = (now: Date) => ({
    kind: { in: ['SUSPENSION', 'BAN'] },
    liftedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
});

export async function findActiveBan(
    userId: number,
    db: any = prisma
): Promise<ActiveBan | null> {
    const rows = await db.userSanction.findMany({
        where: { userId, ...activeBanWhere(new Date()) },
        select: { kind: true, reason: true, expiresAt: true }
    });
    if (rows.length === 0) return null;
    // Manda el baneo permanente; si no, la suspension que acabe mas tarde.
    const permanent = rows.find((row: any) => row.expiresAt === null);
    if (permanent) return { until: null, reason: permanent.reason };
    const longest = rows.reduce((a: any, b: any) =>
        a.expiresAt > b.expiresAt ? a : b
    );
    return { until: longest.expiresAt, reason: longest.reason };
}

/** Para login y refresh: sin sesion nueva mientras dure la sancion. */
export async function assertNotBanned(userId: number): Promise<void> {
    const ban = await findActiveBan(userId);
    if (ban) throw new AccountSuspendedError(ban.until, ban.reason);
}

export async function loadBansIntoMemory(): Promise<void> {
    const rows = await prisma.userSanction.findMany({
        where: activeBanWhere(new Date()),
        select: { userId: true }
    });
    for (const userId of new Set(rows.map((row: any) => row.userId))) {
        const ban = await findActiveBan(userId as number);
        if (ban) bannedNow.set(userId as number, ban);
    }
}

const SANCTION_SELECT = {
    sanctionId: true,
    kind: true,
    reason: true,
    note: true,
    postId: true,
    createdAt: true,
    expiresAt: true,
    liftedAt: true,
    acknowledgedAt: true,
    issuer: { select: { username: true } },
    user: { select: { username: true, profileImage: true } }
} as const;

export class SanctionService {
    constructor(private readonly db = prisma) {}

    private async target(username: string) {
        const user = await this.db.user.findFirst({
            where: {
                username: { equals: username, mode: 'insensitive' }
            },
            select: {
                userId: true,
                username: true,
                role: true,
                profileImage: true,
                createdAt: true
            }
        });
        if (!user) throw new NotFoundError('User', username);
        return user;
    }

    private isActive(s: {
        kind: string;
        liftedAt: Date | null;
        expiresAt: Date | null;
    }): boolean {
        return (
            s.kind !== 'WARNING' &&
            s.liftedAt === null &&
            (s.expiresAt === null || s.expiresAt.getTime() > Date.now())
        );
    }

    private present(s: any) {
        return {
            sanctionId: s.sanctionId,
            kind: s.kind,
            reason: s.reason,
            note: s.note,
            postId: s.postId,
            createdAt: s.createdAt,
            expiresAt: s.expiresAt,
            liftedAt: s.liftedAt,
            seen: s.acknowledgedAt !== null,
            active: this.isActive(s),
            issuer: s.issuer?.username ?? null,
            username: s.user?.username ?? null,
            profileImage: s.user?.profileImage ?? null
        };
    }

    /**
     * Moderadores avisan y suspenden; el baneo permanente es de admin.
     * Nadie se sanciona a si mismo, y al equipo solo lo toca un admin.
     */
    async issue(
        actor: { userId: number; role: UserRole },
        username: string,
        input: CreateSanctionInput
    ) {
        const user = await this.target(username);

        if (user.userId === actor.userId) {
            throw new ValidationError('You cannot sanction yourself.');
        }
        if (input.kind === 'BAN' && actor.role !== 'ADMIN') {
            throw new ValidationError(
                'Only an admin can ban permanently. Suspend the account and escalate it.'
            );
        }
        if (user.role === 'ADMIN') {
            throw new ValidationError('An admin cannot be sanctioned.');
        }
        if (
            STAFF.includes(user.role as UserRole) &&
            actor.role !== 'ADMIN'
        ) {
            throw new ValidationError(
                'Only an admin can sanction a team member.'
            );
        }

        const expiresAt =
            input.kind === 'SUSPENSION'
                ? new Date(Date.now() + input.days! * 24 * 60 * 60 * 1000)
                : null;

        const created = await this.db.userSanction.create({
            data: {
                userId: user.userId,
                issuerId: actor.userId,
                kind: input.kind,
                reason: input.reason,
                note: input.note || null,
                postId: input.postId ?? null,
                expiresAt
            },
            select: SANCTION_SELECT
        });

        if (input.kind !== 'WARNING') {
            await this.db.refreshToken.updateMany({
                where: { userId: user.userId, revokedAt: null },
                data: { revokedAt: new Date() }
            });
            const ban = await findActiveBan(user.userId, this.db);
            if (ban) bannedNow.set(user.userId, ban);
        }

        return this.present(created);
    }

    /** Levantar una suspension: equipo. Levantar un baneo: admin. */
    async lift(actor: { role: UserRole }, sanctionId: number) {
        const sanction = await this.db.userSanction.findUnique({
            where: { sanctionId },
            select: {
                userId: true,
                kind: true,
                liftedAt: true,
                expiresAt: true
            }
        });
        if (!sanction) throw new NotFoundError('Sanction', sanctionId);
        if (!this.isActive(sanction)) {
            throw new ValidationError('That sanction is not active.');
        }
        if (sanction.kind === 'BAN' && actor.role !== 'ADMIN') {
            throw new ValidationError('Only an admin can lift a ban.');
        }

        await this.db.userSanction.update({
            where: { sanctionId },
            data: { liftedAt: new Date() }
        });

        const ban = await findActiveBan(sanction.userId, this.db);
        if (ban) bannedNow.set(sanction.userId, ban);
        else bannedNow.delete(sanction.userId);
    }

    /** Ficha de un usuario para el panel: estado e historial. */
    async lookup(username: string) {
        const user = await this.target(username);
        const history = await this.db.userSanction.findMany({
            where: { userId: user.userId },
            orderBy: { createdAt: 'desc' },
            take: 50,
            select: SANCTION_SELECT
        });
        const ban = await findActiveBan(user.userId, this.db);
        return {
            user: {
                username: user.username,
                role: user.role,
                profileImage: user.profileImage,
                createdAt: user.createdAt
            },
            status: ban ? (ban.until ? 'SUSPENDED' : 'BANNED') : 'ACTIVE',
            until: ban?.until ?? null,
            history: history.map((s: any) => this.present(s))
        };
    }

    async recent() {
        const rows = await this.db.userSanction.findMany({
            orderBy: { createdAt: 'desc' },
            take: 30,
            select: SANCTION_SELECT
        });
        return rows.map((s: any) => this.present(s));
    }

    /** Avisos que el usuario todavia no ha leido. */
    async pendingWarnings(userId: number) {
        const rows = await this.db.userSanction.findMany({
            where: { userId, kind: 'WARNING', acknowledgedAt: null },
            orderBy: { createdAt: 'asc' },
            select: {
                sanctionId: true,
                reason: true,
                note: true,
                createdAt: true,
                post: { select: { postId: true, title: true } }
            }
        });
        return rows;
    }

    async acknowledge(userId: number, sanctionId: number): Promise<void> {
        await this.db.userSanction.updateMany({
            where: { sanctionId, userId, kind: 'WARNING' },
            data: { acknowledgedAt: new Date() }
        });
    }

    /**
     * Marca (o desmarca) un post como spoiler. El autor puede con los
     * suyos; el equipo con cualquiera, y al marcarlo se dan por
     * resueltos los reportes por spoilers de ese post.
     */
    async setPostSpoiler(
        actor: { userId: number; role: UserRole },
        postId: number,
        spoiler: boolean
    ): Promise<{ postId: number; spoiler: boolean }> {
        const post = await this.db.post.findUnique({
            where: { postId },
            select: { userId: true }
        });
        if (!post) throw new NotFoundError('Post', postId);

        const staff = STAFF.includes(actor.role);
        if (!staff && post.userId !== actor.userId) {
            throw new ValidationError(
                'Only the author or the team can change this.'
            );
        }

        await this.db.post.update({
            where: { postId },
            data: { spoiler }
        });
        if (staff && spoiler) {
            await this.db.postReport.deleteMany({
                where: { postId, reason: 'spoilers' }
            });
        }
        return { postId, spoiler };
    }

    /**
     * Limpieza diaria (la lanza el worker): caducan avisos y sanciones
     * ya terminadas, se descartan reportes que nadie resolvio y se
     * borran las cuentas con baneo permanente pasado el plazo.
     */
    async cleanup(now = new Date()) {
        const before = (days: number) =>
            new Date(now.getTime() - days * DAY_MS);

        const warnings = await this.db.userSanction.deleteMany({
            where: {
                kind: 'WARNING',
                createdAt: { lt: before(WARNING_KEEP_DAYS) }
            }
        });
        const ended = await this.db.userSanction.deleteMany({
            where: {
                kind: { in: ['SUSPENSION', 'BAN'] },
                OR: [
                    { liftedAt: { lt: before(ENDED_SANCTION_KEEP_DAYS) } },
                    { expiresAt: { lt: before(ENDED_SANCTION_KEEP_DAYS) } }
                ]
            }
        });
        const postReports = await this.db.postReport.deleteMany({
            where: { createdAt: { lt: before(STALE_REPORT_DAYS) } }
        });
        // Los de una comunidad inhabilitada se quedan: son el motivo.
        const communityReports = await this.db.communityReport.deleteMany({
            where: {
                createdAt: { lt: before(STALE_REPORT_DAYS) },
                community: { disabledAt: null }
            }
        });

        const banned = await this.db.userSanction.findMany({
            where: {
                kind: 'BAN',
                liftedAt: null,
                expiresAt: null,
                createdAt: { lt: before(BANNED_ACCOUNT_KEEP_DAYS) }
            },
            select: { userId: true },
            distinct: ['userId']
        });

        let accounts = 0;
        let skipped = 0;
        for (const { userId } of banned) {
            // Borrar al dueño se llevaria su comunidad entera con los
            // posts de otros: eso lo decide un admin a mano.
            const owned = await this.db.community.count({
                where: { ownerId: userId }
            });
            if (owned > 0) {
                skipped++;
                continue;
            }
            await this.db.$transaction(async (tx: any) => {
                const withPhoto = await tx.post.findMany({
                    where: { userId, photo: { not: null } },
                    select: { postId: true, photo: true }
                });
                if (withPhoto.length > 0) {
                    await tx.postImageCleanup.createMany({
                        data: withPhoto.map((post: any) => ({
                            postId: post.postId,
                            userId,
                            photo: post.photo
                        })),
                        skipDuplicates: true
                    });
                }
                await tx.comment.deleteMany({ where: { userId } });
                await tx.post.deleteMany({ where: { userId } });
                await tx.user.delete({ where: { userId } });
            });
            bannedNow.delete(userId);
            accounts++;
        }

        return {
            warnings: warnings.count,
            ended: ended.count,
            postReports: postReports.count,
            communityReports: communityReports.count,
            accounts,
            skipped
        };
    }
}
