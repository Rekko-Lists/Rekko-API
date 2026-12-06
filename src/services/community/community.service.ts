import { z } from 'zod';
import { prisma } from '../../infraestructure/database/prisma.client';
import {
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ValidationError
} from '../../exceptions/exceptions';
import { CloudinaryHandler } from '../../infraestructure/services/storage/cloudinary.service';
import {
    COMMUNITY_IMAGES,
    MAX_COMMUNITIES_OWNED,
    planOf
} from '../../config/communityPlans';

const hexColor = z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #FF9E00');

// Solo webhooks de Discord: la URL se llama desde el servidor.
const discordWebhook = z
    .string()
    .trim()
    .regex(
        /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/,
        'That is not a Discord webhook URL'
    );

export const createCommunitySchema = z.object({
    name: z.string().trim().min(3).max(60),
    description: z.string().trim().max(500).optional()
});

export const updateCommunitySchema = z
    .object({
        name: z.string().trim().min(3).max(60),
        description: z.string().trim().max(500).nullable(),
        rules: z.string().trim().max(2000).nullable(),
        accentColor: hexColor.nullable(),
        discordWebhookUrl: discordWebhook.nullable()
    })
    .partial();

export const tagSchema = z.object({
    name: z.string().trim().min(1).max(24),
    color: hexColor
});

export const linkSchema = z.object({
    label: z.string().trim().min(1).max(32),
    // Solo http(s): nada de javascript: ni esquemas raros.
    url: z
        .string()
        .trim()
        .max(300)
        .url()
        .refine((value) => /^https?:\/\//i.test(value), {
            message: 'The link must start with http:// or https://'
        }),
    pinned: z.boolean().default(false)
});

export const aliasSchema = z.object({
    alias: z.string().trim().max(32).nullable()
});

export const memberRoleSchema = z.object({
    role: z.enum(['MOD', 'MEMBER'])
});

export const memberTagsSchema = z.object({
    tagIds: z.array(z.number().int().positive()).max(20)
});

export const DISABLED_MESSAGE =
    'This community has been disabled by the Rekko team';

const RESERVED_SLUGS = new Set([
    'new',
    'mine',
    'create',
    'settings',
    'leaderboard'
]);
const LIST_PAGE_SIZE = 24;
const MEMBERS_PAGE_SIZE = 50;
const LEADERBOARD_SIZE = 50;

export type CommunityImageKind = 'icon' | 'banner' | 'background';
export type MemberRole = 'OWNER' | 'MOD' | 'MEMBER';

function slugify(name: string): string {
    return name
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
}

/**
 * Comunidades: espacios con miembros, tags y alias propios, y sus posts.
 * Habla con Prisma directamente, como moderacion.
 */
export class CommunityService {
    constructor(
        private readonly storage: CloudinaryHandler,
        private readonly db = prisma
    ) {}

    private summary(row: any) {
        return {
            slug: row.slug,
            name: row.name,
            description: row.description,
            icon: row.icon,
            banner: row.banner,
            accentColor: row.accentColor,
            members: row._count?.members ?? 0,
            disabled: Boolean(row.disabledAt)
        };
    }

    /**
     * Una comunidad inhabilitada por el equipo no admite nada: ni leer
     * miembros ni publicar ni tocar ajustes. Solo `allowDisabled` la deja
     * pasar (borrarla siendo admin).
     */
    private async bySlug(slug: string, allowDisabled = false) {
        const community = await this.db.community.findUnique({
            where: { slug: String(slug).toLowerCase() }
        });
        if (!community) throw new NotFoundError('Community');
        if (community.disabledAt && !allowDisabled) {
            throw new ConflictError(DISABLED_MESSAGE);
        }
        return community;
    }

    private membership(communityId: number, userId: number) {
        return this.db.communityMember.findUnique({
            where: { communityId_userId: { communityId, userId } }
        });
    }

    /** Dueno o moderador de la comunidad, o staff de Rekko. */
    private async requireManager(
        communityId: number,
        userId: number,
        siteRole?: string,
        ownerOnly = false
    ): Promise<MemberRole | 'STAFF'> {
        const member = await this.membership(communityId, userId);
        const role = member?.role as MemberRole | undefined;
        if (role === 'OWNER' || (!ownerOnly && role === 'MOD')) {
            return role;
        }
        if (siteRole === 'ADMIN') return 'STAFF';
        throw new ForbiddenError(
            ownerOnly
                ? 'Only the owner of the community can do this'
                : 'Only the community team can do this'
        );
    }

    async list(page: number, query?: string) {
        const where = {
            disabledAt: null,
            ...(query
                ? {
                      name: {
                          contains: query,
                          mode: 'insensitive' as const
                      }
                  }
                : {})
        };
        const [rows, total] = await Promise.all([
            this.db.community.findMany({
                where,
                orderBy: [
                    { members: { _count: 'desc' } },
                    { createdAt: 'desc' }
                ],
                skip: (page - 1) * LIST_PAGE_SIZE,
                take: LIST_PAGE_SIZE,
                include: { _count: { select: { members: true } } }
            }),
            this.db.community.count({ where })
        ]);
        return {
            communities: rows.map((row: any) => this.summary(row)),
            pagination: {
                page,
                limit: LIST_PAGE_SIZE,
                total,
                pages: Math.ceil(total / LIST_PAGE_SIZE)
            }
        };
    }

    /**
     * Ranking de comunidades. La reputacion de una comunidad es la suma de
     * likes de sus posts, igual que la de un usuario son los likes que
     * recibe; a igualdad manda la que mas publica y luego la mas grande.
     */
    async leaderboard() {
        const rows: any[] = await this.db.$queryRaw`
            SELECT c.slug, c.name, c.description, c.icon, c.banner,
                   c.accent_color AS "accentColor",
                   (SELECT COUNT(*)::int FROM community_member m
                     WHERE m.community_id = c.community_id) AS members,
                   COALESCE(p.posts, 0)::int AS posts,
                   COALESCE(p.likes, 0)::int AS reputation
              FROM community c
              LEFT JOIN (
                    SELECT community_id, COUNT(*) AS posts, SUM(likes) AS likes
                      FROM post
                     WHERE community_id IS NOT NULL
                     GROUP BY community_id
                   ) p ON p.community_id = c.community_id
             WHERE c.disabled_at IS NULL
             ORDER BY reputation DESC, posts DESC, members DESC, c.created_at ASC
             LIMIT ${LEADERBOARD_SIZE}`;
        return rows;
    }

    async mine(userId: number) {
        const rows = await this.db.communityMember.findMany({
            where: { userId },
            orderBy: { joinedAt: 'asc' },
            include: {
                community: {
                    include: { _count: { select: { members: true } } }
                }
            }
        });
        return rows.map((row: any) => ({
            ...this.summary(row.community),
            role: row.role
        }));
    }

    async get(slug: string, viewerId?: number, siteRole?: string) {
        const community = await this.db.community.findUnique({
            where: { slug: String(slug).toLowerCase() },
            include: {
                _count: { select: { members: true, posts: true } },
                tags: { orderBy: [{ position: 'asc' }, { tagId: 'asc' }] },
                links: {
                    orderBy: [{ position: 'asc' }, { linkId: 'asc' }]
                },
                owner: { select: { username: true } }
            }
        });
        if (!community) throw new NotFoundError('Community');
        // Inhabilitada: solo la ven su dueno y el equipo de Rekko.
        const isStaff = siteRole === 'ADMIN' || siteRole === 'MODERATOR';
        if (
            community.disabledAt &&
            !isStaff &&
            community.ownerId !== viewerId
        ) {
            throw new ConflictError(DISABLED_MESSAGE);
        }

        const member = viewerId
            ? await this.db.communityMember.findUnique({
                  where: {
                      communityId_userId: {
                          communityId: community.communityId,
                          userId: viewerId
                      }
                  },
                  include: { tags: { select: { tagId: true } } }
              })
            : null;
        const plan = planOf(community.plan);
        const manages =
            member?.role === 'OWNER' || member?.role === 'MOD';

        return {
            ...this.summary(community),
            communityId: community.communityId,
            rules: community.rules,
            plan: community.plan,
            limits: {
                maxMembers: plan.maxMembers,
                maxTags: plan.maxTags,
                maxTagsPerMember: plan.maxTagsPerMember,
                maxLinks: plan.maxLinks,
                maxPinnedLinks: plan.maxPinnedLinks,
                iconMaxBytes: plan.iconMaxBytes,
                bannerMaxBytes: plan.bannerMaxBytes,
                backgroundMaxBytes: plan.backgroundMaxBytes
            },
            background: community.background,
            disabledAt: community.disabledAt,
            disabledReason: community.disabledReason,
            posts: community._count.posts,
            owner: community.owner.username,
            createdAt: community.createdAt,
            // La URL del webhook no sale nunca: solo si hay uno puesto.
            discordConnected: manages
                ? Boolean(community.discordWebhookUrl)
                : undefined,
            links: community.links.map((link: any) => this.linkOf(link)),
            tags: community.tags.map((tag: any) => ({
                tagId: tag.tagId,
                name: tag.name,
                color: tag.color
            })),
            membership: member
                ? {
                      role: member.role,
                      alias: member.alias,
                      tagIds: member.tags.map((t: any) => t.tagId)
                  }
                : null
        };
    }

    async create(
        userId: number,
        input: z.infer<typeof createCommunitySchema>
    ) {
        const owned = await this.db.community.count({
            where: { ownerId: userId }
        });
        if (owned >= MAX_COMMUNITIES_OWNED) {
            throw new ConflictError(
                `You can own up to ${MAX_COMMUNITIES_OWNED} communities`
            );
        }

        const base = slugify(input.name);
        if (base.length < 3) {
            throw new ValidationError(
                'The name needs at least three letters or numbers'
            );
        }
        let slug = base;
        for (let n = 2; ; n++) {
            const taken =
                RESERVED_SLUGS.has(slug) ||
                (await this.db.community.findUnique({
                    where: { slug },
                    select: { communityId: true }
                }));
            if (!taken) break;
            slug = `${base}-${n}`;
        }

        const community = await this.db.community.create({
            data: {
                slug,
                name: input.name,
                description: input.description || null,
                ownerId: userId,
                members: { create: { userId, role: 'OWNER' } }
            }
        });
        return { slug: community.slug };
    }

    async update(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        input: z.infer<typeof updateCommunitySchema>
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            userId,
            siteRole,
            true
        );
        await this.db.community.update({
            where: { communityId: community.communityId },
            data: {
                ...(input.name !== undefined && { name: input.name }),
                ...(input.description !== undefined && {
                    description: input.description || null
                }),
                ...(input.rules !== undefined && {
                    rules: input.rules || null
                }),
                ...(input.accentColor !== undefined && {
                    accentColor: input.accentColor
                }),
                ...(input.discordWebhookUrl !== undefined && {
                    discordWebhookUrl: input.discordWebhookUrl
                })
            }
        });
    }

    async remove(
        slug: string,
        userId: number,
        siteRole: string | undefined
    ) {
        // Un admin puede borrar tambien una comunidad inhabilitada.
        const community = await this.bySlug(slug, siteRole === 'ADMIN');
        await this.requireManager(
            community.communityId,
            userId,
            siteRole,
            true
        );
        await this.db.community.delete({
            where: { communityId: community.communityId }
        });
        for (const id of [
            community.iconPublicId,
            community.bannerPublicId,
            community.backgroundPublicId
        ]) {
            if (id) await this.storage.deleteImage(id).catch(() => undefined);
        }
    }

    async uploadImage(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        kind: CommunityImageKind,
        file: Express.Multer.File
    ): Promise<string> {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            userId,
            siteRole,
            true
        );
        const plan = planOf(community.plan);
        const maxBytes = plan[`${kind}MaxBytes`];
        if (file.size > maxBytes) {
            throw new ValidationError(
                `That image is too heavy. The limit is ${Math.round(maxBytes / 1024)} KB`
            );
        }

        const size = COMMUNITY_IMAGES[kind];
        const result = await this.storage.uploadAndProcessImage(
            file.buffer,
            size.width,
            size.height,
            '',
            this.storage.buildPublicId(
                'communities',
                community.communityId,
                kind
            )
        );
        const previous = community[`${kind}PublicId`];
        await this.db.community.update({
            where: { communityId: community.communityId },
            data: {
                [kind]: result.url,
                [`${kind}PublicId`]: result.publicId
            }
        });
        if (previous) {
            await this.storage.deleteImage(previous).catch(() => undefined);
        }
        return result.url;
    }

    async removeImage(
        slug: string,
        userId: number,
        siteRole: string | undefined,
        kind: CommunityImageKind
    ): Promise<void> {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            userId,
            siteRole,
            true
        );
        const previous = community[`${kind}PublicId`];
        await this.db.community.update({
            where: { communityId: community.communityId },
            data: { [kind]: null, [`${kind}PublicId`]: null }
        });
        if (previous) {
            await this.storage.deleteImage(previous).catch(() => undefined);
        }
    }

    async join(slug: string, userId: number) {
        const community = await this.bySlug(slug);
        if (await this.membership(community.communityId, userId)) {
            throw new ConflictError('You are already a member');
        }
        const count = await this.db.communityMember.count({
            where: { communityId: community.communityId }
        });
        if (count >= planOf(community.plan).maxMembers) {
            throw new ConflictError('This community is full');
        }
        await this.db.communityMember.create({
            data: { communityId: community.communityId, userId }
        });
    }

    async leave(slug: string, userId: number) {
        const community = await this.bySlug(slug);
        const member = await this.membership(
            community.communityId,
            userId
        );
        if (!member) throw new NotFoundError('Membership');
        if (member.role === 'OWNER') {
            throw new ConflictError(
                'The owner cannot leave. Delete the community instead'
            );
        }
        await this.db.communityMember.delete({
            where: {
                communityId_userId: {
                    communityId: community.communityId,
                    userId
                }
            }
        });
    }

    async members(slug: string, page: number) {
        const community = await this.bySlug(slug);
        const where = { communityId: community.communityId };
        const [rows, total] = await Promise.all([
            this.db.communityMember.findMany({
                where,
                orderBy: { joinedAt: 'asc' },
                skip: (page - 1) * MEMBERS_PAGE_SIZE,
                take: MEMBERS_PAGE_SIZE,
                include: {
                    user: {
                        select: { username: true, profileImage: true }
                    },
                    tags: { select: { tagId: true } }
                }
            }),
            this.db.communityMember.count({ where })
        ]);
        return {
            members: rows.map((row: any) => ({
                username: row.user.username,
                profileImage: row.user.profileImage,
                role: row.role,
                alias: row.alias,
                tagIds: row.tags.map((t: any) => t.tagId),
                joinedAt: row.joinedAt
            })),
            pagination: {
                page,
                limit: MEMBERS_PAGE_SIZE,
                total,
                pages: Math.ceil(total / MEMBERS_PAGE_SIZE)
            }
        };
    }

    async setAlias(slug: string, userId: number, alias: string | null) {
        const community = await this.bySlug(slug);
        if (!(await this.membership(community.communityId, userId))) {
            throw new ForbiddenError('Join the community first');
        }
        await this.db.communityMember.update({
            where: {
                communityId_userId: {
                    communityId: community.communityId,
                    userId
                }
            },
            data: { alias: alias || null }
        });
    }

    /** El miembro sobre el que actua alguien del equipo. */
    private async target(communityId: number, username: string) {
        const member = await this.db.communityMember.findFirst({
            where: {
                communityId,
                user: {
                    username: { equals: username, mode: 'insensitive' }
                }
            }
        });
        if (!member) throw new NotFoundError('Member');
        return member;
    }

    async setMemberRole(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        username: string,
        role: 'MOD' | 'MEMBER'
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole,
            true
        );
        const member = await this.target(
            community.communityId,
            username
        );
        if (member.role === 'OWNER') {
            throw new ConflictError('The owner keeps their role');
        }
        await this.db.communityMember.update({
            where: {
                communityId_userId: {
                    communityId: community.communityId,
                    userId: member.userId
                }
            },
            data: { role }
        });
    }

    async kick(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        username: string
    ) {
        const community = await this.bySlug(slug);
        const actor = await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const member = await this.target(
            community.communityId,
            username
        );
        if (
            member.role === 'OWNER' ||
            (member.role === 'MOD' && actor === 'MOD')
        ) {
            throw new ForbiddenError('You cannot remove this member');
        }
        await this.db.communityMember.delete({
            where: {
                communityId_userId: {
                    communityId: community.communityId,
                    userId: member.userId
                }
            }
        });
    }

    async setMemberTags(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        username: string,
        tagIds: number[]
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const member = await this.target(
            community.communityId,
            username
        );
        const ids = [...new Set(tagIds)];
        if (ids.length > planOf(community.plan).maxTagsPerMember) {
            throw new ValidationError(
                `A member can wear up to ${planOf(community.plan).maxTagsPerMember} tags`
            );
        }
        const valid = await this.db.communityTag.count({
            where: {
                communityId: community.communityId,
                tagId: { in: ids }
            }
        });
        if (valid !== ids.length) {
            throw new ValidationError('Unknown tag');
        }
        await this.db.$transaction([
            this.db.communityMemberTag.deleteMany({
                where: {
                    communityId: community.communityId,
                    userId: member.userId
                }
            }),
            this.db.communityMemberTag.createMany({
                data: ids.map((tagId) => ({
                    communityId: community.communityId,
                    userId: member.userId,
                    tagId
                }))
            })
        ]);
    }

    async createTag(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        input: z.infer<typeof tagSchema>
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const existing = await this.db.communityTag.findMany({
            where: { communityId: community.communityId },
            select: { name: true }
        });
        if (existing.length >= planOf(community.plan).maxTags) {
            throw new ConflictError(
                `This community can have up to ${planOf(community.plan).maxTags} tags`
            );
        }
        if (
            existing.some(
                (tag: any) =>
                    tag.name.toLowerCase() === input.name.toLowerCase()
            )
        ) {
            throw new ConflictError('That tag already exists');
        }
        const tag = await this.db.communityTag.create({
            data: {
                communityId: community.communityId,
                name: input.name,
                color: input.color.toUpperCase(),
                position: existing.length
            }
        });
        return { tagId: tag.tagId, name: tag.name, color: tag.color };
    }

    async updateTag(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        tagId: number,
        input: z.infer<typeof tagSchema>
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const result = await this.db.communityTag.updateMany({
            where: { tagId, communityId: community.communityId },
            data: { name: input.name, color: input.color.toUpperCase() }
        });
        if (result.count === 0) throw new NotFoundError('Tag', tagId);
    }

    async deleteTag(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        tagId: number
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const result = await this.db.communityTag.deleteMany({
            where: { tagId, communityId: community.communityId }
        });
        if (result.count === 0) throw new NotFoundError('Tag', tagId);
    }

    private linkOf(link: any) {
        return {
            linkId: link.linkId,
            label: link.label,
            url: link.url,
            pinned: link.pinned
        };
    }

    /** No mas de `maxPinnedLinks` enlaces fijados en la cabecera. */
    private async checkPinned(
        community: any,
        pinned: boolean,
        exceptLinkId?: number
    ) {
        if (!pinned) return;
        const max = planOf(community.plan).maxPinnedLinks;
        const count = await this.db.communityLink.count({
            where: {
                communityId: community.communityId,
                pinned: true,
                ...(exceptLinkId ? { linkId: { not: exceptLinkId } } : {})
            }
        });
        if (count >= max) {
            throw new ConflictError(
                `Only ${max} links can be pinned to the header`
            );
        }
    }

    async createLink(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        input: z.infer<typeof linkSchema>
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const max = planOf(community.plan).maxLinks;
        const count = await this.db.communityLink.count({
            where: { communityId: community.communityId }
        });
        if (count >= max) {
            throw new ConflictError(
                `This community can have up to ${max} links`
            );
        }
        await this.checkPinned(community, input.pinned);
        const link = await this.db.communityLink.create({
            data: {
                communityId: community.communityId,
                label: input.label,
                url: input.url,
                pinned: input.pinned,
                position: count
            }
        });
        return this.linkOf(link);
    }

    async updateLink(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        linkId: number,
        input: z.infer<typeof linkSchema>
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        await this.checkPinned(community, input.pinned, linkId);
        const result = await this.db.communityLink.updateMany({
            where: { linkId, communityId: community.communityId },
            data: {
                label: input.label,
                url: input.url,
                pinned: input.pinned
            }
        });
        if (result.count === 0) throw new NotFoundError('Link', linkId);
    }

    async deleteLink(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        linkId: number
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const result = await this.db.communityLink.deleteMany({
            where: { linkId, communityId: community.communityId }
        });
        if (result.count === 0) throw new NotFoundError('Link', linkId);
    }

    /** Para publicar hay que ser miembro. Devuelve la comunidad. */
    async requireMember(slug: string, userId: number) {
        const community = await this.bySlug(slug);
        if (!(await this.membership(community.communityId, userId))) {
            throw new ForbiddenError(
                'Join the community to post in it'
            );
        }
        return community;
    }

    /** El equipo de la comunidad puede retirar un post suyo. */
    async requirePostManager(
        slug: string,
        actorId: number,
        siteRole: string | undefined,
        postId: number
    ) {
        const community = await this.bySlug(slug);
        await this.requireManager(
            community.communityId,
            actorId,
            siteRole
        );
        const post = await this.db.post.findFirst({
            where: { postId, communityId: community.communityId },
            select: { postId: true }
        });
        if (!post) throw new NotFoundError('Post', postId);
    }

    /** Alias, rol y tags de los autores, para pintarlos en sus posts. */
    async authorCards(communityId: number, userIds: number[]) {
        const rows = await this.db.communityMember.findMany({
            where: { communityId, userId: { in: userIds } },
            include: { tags: { select: { tagId: true } } }
        });
        return new Map(
            rows.map((row: any) => [
                row.userId,
                {
                    role: row.role,
                    alias: row.alias,
                    tagIds: row.tags.map((t: any) => t.tagId)
                }
            ])
        );
    }
}
