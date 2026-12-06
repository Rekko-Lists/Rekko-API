import { Request, Response } from 'express';
import { catchAsync } from '../../utils/http/catchAsync';
import { ok } from '../../utils/http/response';
import { ValidationError } from '../../exceptions/exceptions';
import { chatMessageSchema } from '../../services/community/communityChat.service';
import { createPostSchema } from '../../domain/schemas/publication/post.schemas';
import { parseAnimeIds } from '../publication/post.controller';
import {
    aliasSchema,
    createCommunitySchema,
    linkSchema,
    tagOrderSchema,
    memberTagsSchema,
    tagSchema,
    updateCommunitySchema,
    type CommunityImageKind
} from '../../services/community/community.service';

const slugOf = (req: Request) => String(req.params.slug);

function pageOf(req: Request): number {
    const page = Number(req.query.page ?? 1);
    if (!Number.isInteger(page) || page < 1) {
        throw new ValidationError('Invalid page', {
            received: req.query.page
        });
    }
    return page;
}

function idOf(value: unknown, name: string): number {
    const id = Number(value);
    if (!Number.isInteger(id) || id < 1) {
        throw new ValidationError(`Invalid ${name}`, {
            received: value
        });
    }
    return id;
}

export const listCommunities = catchAsync(
    async (req: Request, res: Response) => {
        const query =
            typeof req.query.q === 'string'
                ? req.query.q.trim().slice(0, 60)
                : undefined;
        ok(
            res,
            'Communities',
            await req.container!.services.community.list(
                pageOf(req),
                query || undefined
            )
        );
    }
);

export const communityLeaderboard = catchAsync(
    async (req: Request, res: Response) => {
        ok(res, 'Community leaderboard', {
            communities:
                await req.container!.services.community.leaderboard()
        });
    }
);

export const myCommunities = catchAsync(
    async (req: Request, res: Response) => {
        ok(res, 'Your communities', {
            communities: await req.container!.services.community.mine(
                req.user!.userId
            )
        });
    }
);

export const getCommunity = catchAsync(
    async (req: Request, res: Response) => {
        ok(res, 'Community', {
            community: await req.container!.services.community.get(
                slugOf(req),
                req.user?.userId,
                req.user?.role
            )
        });
    }
);

export const createCommunity = catchAsync(
    async (req: Request, res: Response) => {
        const input = createCommunitySchema.parse(req.body);
        ok(
            res,
            'Community created',
            await req.container!.services.community.create(
                req.user!.userId,
                input
            )
        );
    }
);

export const updateCommunity = catchAsync(
    async (req: Request, res: Response) => {
        const input = updateCommunitySchema.parse(req.body);
        await req.container!.services.community.update(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            input
        );
        // Los ajustes del chat se cachean por sala.
        req.container!.services.communityChat.forget(slugOf(req));
        ok(res, 'Community updated');
    }
);

export const deleteCommunity = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.community.remove(
            slugOf(req),
            req.user!.userId,
            req.user!.role
        );
        ok(res, 'Community deleted');
    }
);

const uploadImage = (kind: CommunityImageKind) =>
    catchAsync(async (req: Request, res: Response) => {
        if (!req.file) throw new ValidationError('No file was uploaded');
        const url = await req.container!.services.community.uploadImage(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            kind,
            req.file
        );
        ok(res, 'Image updated', { url });
    });

export const uploadIcon = uploadImage('icon');
export const uploadBanner = uploadImage('banner');
export const uploadBackground = uploadImage('background');

const removeImage = (kind: CommunityImageKind) =>
    catchAsync(async (req: Request, res: Response) => {
        await req.container!.services.community.removeImage(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            kind
        );
        ok(res, 'Image removed');
    });

export const removeIcon = removeImage('icon');
export const removeBanner = removeImage('banner');
export const removeBackground = removeImage('background');

export const joinCommunity = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.community.join(
            slugOf(req),
            req.user!.userId
        );
        ok(res, 'Joined');
    }
);

export const leaveCommunity = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.community.leave(
            slugOf(req),
            req.user!.userId
        );
        ok(res, 'Left');
    }
);

export const getMembers = catchAsync(
    async (req: Request, res: Response) => {
        ok(
            res,
            'Members',
            await req.container!.services.community.members(
                slugOf(req),
                pageOf(req)
            )
        );
    }
);

export const setMyAlias = catchAsync(
    async (req: Request, res: Response) => {
        const { alias } = aliasSchema.parse(req.body);
        await req.container!.services.community.setAlias(
            slugOf(req),
            req.user!.userId,
            alias
        );
        ok(res, 'Alias updated');
    }
);

export const reorderTags = catchAsync(
    async (req: Request, res: Response) => {
        const { tagIds } = tagOrderSchema.parse(req.body ?? {});
        await req.container!.services.community.reorderTags(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            tagIds
        );
        ok(res, 'Tags reordered');
    }
);

export const kickMember = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.community.kick(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            String(req.params.username)
        );
        ok(res, 'Member removed');
    }
);

export const setMemberTags = catchAsync(
    async (req: Request, res: Response) => {
        const { tagIds } = memberTagsSchema.parse(req.body);
        await req.container!.services.community.setMemberTags(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            String(req.params.username),
            tagIds
        );
        ok(res, 'Tags updated');
    }
);

export const createTag = catchAsync(
    async (req: Request, res: Response) => {
        const input = tagSchema.parse(req.body);
        ok(res, 'Tag created', {
            tag: await req.container!.services.community.createTag(
                slugOf(req),
                req.user!.userId,
                req.user!.role,
                input
            )
        });
    }
);

export const updateTag = catchAsync(
    async (req: Request, res: Response) => {
        const input = tagSchema.parse(req.body);
        await req.container!.services.community.updateTag(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            idOf(req.params.tagId, 'tag'),
            input
        );
        ok(res, 'Tag updated');
    }
);

export const deleteTag = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.community.deleteTag(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            idOf(req.params.tagId, 'tag')
        );
        ok(res, 'Tag deleted');
    }
);

export const getCommunityPosts = catchAsync(
    async (req: Request, res: Response) => {
        const { services } = req.container!;
        const community = await services.community.get(
            slugOf(req),
            req.user?.userId,
            req.user?.role
        );
        const findOptions = (req as any).findOptions;
        findOptions.filters = {
            ...(findOptions.filters ?? {}),
            communityId: { eq: community.communityId }
        };
        if (!findOptions.sort?.length) {
            findOptions.sort = [{ field: 'createdAt', order: 'desc' }];
        }

        const result = await services.post.getPosts(findOptions);
        const posts = await services.post.enrichPostsWithLikesStatus(
            result.data,
            req.user?.userId
        );
        const cards = await services.community.authorCards(
            community.communityId,
            posts
                .map((post) => post.userId)
                .filter((id): id is number => id !== null)
        );

        ok(res, 'Posts found', {
            posts: posts.map((post) => ({
                ...post,
                member:
                    post.userId !== null
                        ? (cards.get(post.userId) ?? null)
                        : null
            })),
            pagination: result.pagination
        });
    }
);

export const createCommunityPost = catchAsync(
    async (req: Request, res: Response) => {
        const { services } = req.container!;
        const userId = req.user!.userId;
        const community = await services.community.requireMember(
            slugOf(req),
            userId
        );
        const input = createPostSchema.parse({
            title: req.body.title,
            description: req.body.description,
            animeIds: parseAnimeIds(req.body.animeIds),
            type: req.body.type || undefined,
            spoiler: req.body.spoiler === 'true' || req.body.spoiler === true
        });

        const post = await services.post.createPost(
            userId,
            input,
            req.file,
            community.communityId
        );
        services.discord.announcePost(community, post.getPostId());

        ok(res, 'Post created successfully', { post });
    }
);

export const deleteCommunityPost = catchAsync(
    async (req: Request, res: Response) => {
        const { services } = req.container!;
        const postId = idOf(req.params.postId, 'post');
        await services.community.requirePostManager(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            postId
        );
        // Ya comprobado que es del equipo de la comunidad.
        await services.post.deletePost(
            postId,
            req.user!.userId,
            'MODERATOR'
        );
        ok(res, 'Post deleted successfully');
    }
);

export const createLink = catchAsync(
    async (req: Request, res: Response) => {
        const input = linkSchema.parse(req.body);
        ok(res, 'Link created', {
            link: await req.container!.services.community.createLink(
                slugOf(req),
                req.user!.userId,
                req.user!.role,
                input
            )
        });
    }
);

export const updateLink = catchAsync(
    async (req: Request, res: Response) => {
        const input = linkSchema.parse(req.body);
        await req.container!.services.community.updateLink(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            idOf(req.params.linkId, 'link'),
            input
        );
        ok(res, 'Link updated');
    }
);

export const deleteLink = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.community.deleteLink(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            idOf(req.params.linkId, 'link')
        );
        ok(res, 'Link deleted');
    }
);

function cursorOf(value: unknown): number | undefined {
    if (value === undefined) return undefined;
    const id = Number(value);
    return Number.isInteger(id) && id >= 0 ? id : undefined;
}

export const readChat = catchAsync(
    async (req: Request, res: Response) => {
        ok(
            res,
            'Chat',
            await req.container!.services.communityChat.read(
                slugOf(req),
                req.user!.userId,
                {
                    after: cursorOf(req.query.after),
                    before: cursorOf(req.query.before)
                }
            )
        );
    }
);

export const sendChatMessage = catchAsync(
    async (req: Request, res: Response) => {
        const { body } = chatMessageSchema.parse(req.body ?? {});
        ok(
            res,
            'Message sent',
            await req.container!.services.communityChat.send(
                slugOf(req),
                req.user!.userId,
                req.user!.role,
                body
            )
        );
    }
);

export const deleteChatMessage = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.communityChat.remove(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            idOf(req.params.messageId, 'message')
        );
        ok(res, 'Message removed');
    }
);
