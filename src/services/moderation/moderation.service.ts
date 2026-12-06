import { z } from 'zod';
import { prisma } from '../../infraestructure/database/prisma.client';
import {
    ConflictError,
    NotFoundError,
    ValidationError
} from '../../exceptions/exceptions';
import {
    userRole,
    UserRole
} from '../../domain/schemas/user/user.schemas';

export const REPORT_REASONS = [
    'spam',
    'spoilers',
    'harassment',
    'nsfw',
    'off_topic',
    'other'
] as const;

export const createReportSchema = z.object({
    reason: z.enum(REPORT_REASONS),
    note: z.string().trim().max(280).optional()
});

export const setRoleSchema = z.object({ role: userRole });

// Tope de reportes por usuario y dia: corta el spam sin tabla aparte.
const MAX_REPORTS_PER_DAY = 20;
const REPORTS_PAGE_SIZE = 20;

export interface ReportedPost {
    postId: number;
    title: string;
    description: string | null;
    photo: string | null;
    type: string;
    createdAt: Date;
    author: string | null;
    reports: number;
    collaboratorReports: number;
    lastReportAt: Date;
    reasons: string[];
    notes: string[];
}

/**
 * Moderacion: reportes de posts y roles del equipo. Habla con Prisma
 * directamente: son pocas consultas y ninguna entidad de dominio.
 */
export class ModerationService {
    constructor(private readonly db = prisma) {}

    async reportPost(
        postId: number,
        reporterId: number,
        input: z.infer<typeof createReportSchema>
    ): Promise<void> {
        const post = await this.db.post.findUnique({
            where: { postId },
            select: { userId: true }
        });
        if (!post) throw new NotFoundError('Post', postId);
        if (post.userId === reporterId) {
            throw new ValidationError(
                'You cannot report your own post.'
            );
        }

        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const recent = await this.db.postReport.count({
            where: { reporterId, createdAt: { gte: since } }
        });
        if (recent >= MAX_REPORTS_PER_DAY) {
            throw new ConflictError(
                'You have reached the daily report limit.'
            );
        }

        // Repetir el reporte actualiza el motivo en vez de duplicar fila.
        await this.db.postReport.upsert({
            where: {
                postId_reporterId: { postId, reporterId }
            },
            update: {
                reason: input.reason,
                note: input.note || null
            },
            create: {
                postId,
                reporterId,
                reason: input.reason,
                note: input.note || null
            }
        });
    }

    /**
     * Una fila por post reportado, no por reporte. Primero los que ha
     * reportado algun colaborador, luego por numero de reportes.
     */
    async getReportedPosts(page: number): Promise<{
        posts: ReportedPost[];
        total: number;
        page: number;
        pages: number;
    }> {
        const offset = (page - 1) * REPORTS_PAGE_SIZE;

        const [rows, totals] = await Promise.all([
            this.db.$queryRaw<any[]>`
                SELECT p.post_id          AS "postId",
                       p.title,
                       p.description,
                       p.photo,
                       p.type,
                       p.created_at       AS "createdAt",
                       u.username         AS author,
                       COUNT(*)::int      AS reports,
                       (COUNT(*) FILTER (
                           WHERE ru.role = 'COLLABORATOR'
                       ))::int            AS "collaboratorReports",
                       MAX(r.created_at)  AS "lastReportAt",
                       ARRAY_AGG(DISTINCT r.reason) AS reasons,
                       COALESCE(
                           (ARRAY_AGG(r.note ORDER BY r.created_at DESC)
                               FILTER (WHERE r.note IS NOT NULL))[1:5],
                           '{}'
                       )                  AS notes
                FROM post_report r
                JOIN post p ON p.post_id = r.post_id
                LEFT JOIN "user" u ON u.user_id = p.user_id
                JOIN "user" ru ON ru.user_id = r.reporter_id
                GROUP BY p.post_id, u.username
                ORDER BY "collaboratorReports" DESC,
                         reports DESC,
                         "lastReportAt" DESC
                LIMIT ${REPORTS_PAGE_SIZE} OFFSET ${offset}
            `,
            this.db.$queryRaw<{ total: number }[]>`
                SELECT COUNT(DISTINCT post_id)::int AS total
                FROM post_report
            `
        ]);

        const total = totals[0]?.total ?? 0;
        return {
            posts: rows,
            total,
            page,
            pages: Math.max(1, Math.ceil(total / REPORTS_PAGE_SIZE))
        };
    }

    /** El post se queda; se descartan sus reportes. */
    async dismissReports(postId: number): Promise<number> {
        const result = await this.db.postReport.deleteMany({
            where: { postId }
        });
        return result.count;
    }

    async getStaff(): Promise<
        {
            username: string;
            profileImage: string;
            role: UserRole;
        }[]
    > {
        return this.db.user.findMany({
            where: { role: { not: 'USER' } },
            select: {
                username: true,
                profileImage: true,
                role: true
            },
            orderBy: [{ role: 'asc' }, { username: 'asc' }]
        }) as any;
    }

    async setRole(
        actorId: number,
        username: string,
        role: UserRole
    ): Promise<{ username: string; role: UserRole }> {
        const target = await this.db.user.findFirst({
            where: {
                username: { equals: username, mode: 'insensitive' }
            },
            select: { userId: true, username: true, role: true }
        });
        if (!target) throw new NotFoundError('User', username);

        if (target.userId === actorId) {
            throw new ValidationError(
                'You cannot change your own role.'
            );
        }

        await this.db.user.update({
            where: { userId: target.userId },
            data: { role }
        });

        // El rol viaja en el access token (15 min). Se revocan las
        // sesiones para que el cambio no espere a que caduque el refresh.
        await this.db.refreshToken.updateMany({
            where: { userId: target.userId, revokedAt: null },
            data: { revokedAt: new Date() }
        });

        return { username: target.username, role };
    }
}
