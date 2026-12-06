import { z } from 'zod';

export const POST_TYPES = ['POST', 'RECOMMENDATION'] as const;
export type PostType = (typeof POST_TYPES)[number];

export const createPostSchema = z.object({
    title: z
        .string()
        .min(1, 'Title is required')
        .max(120, 'Title must be 120 characters or less'),
    description: z
        .string()
        .max(1500, 'Description must be 1500 characters or less')
        .optional(),
    animeIds: z
        .array(z.number().int().positive('Invalid anime ID'))
        .max(10, 'A post can be related to at most 10 animes')
        .optional()
        .default([]),
    type: z.enum(POST_TYPES).optional().default('POST'),
    spoiler: z.boolean().optional().default(false)
}).refine(
    (post) =>
        post.type !== 'RECOMMENDATION' || post.animeIds.length > 0,
    {
        message: 'A recommendation needs at least one anime',
        path: ['animeIds']
    }
);

export const postWhereUniqueSchema = z.object({
    postId: z.number().int().positive('Invalid post ID')
});

export const postUpdateSchema = z
    .object({
        title: z
            .string()
            .min(1, 'Title is required')
            .max(120, 'Title must be 120 characters or less'),
        description: z
            .string()
            .max(
                1500,
                'Description must be 1500 characters or less'
            )
            .nullable(),
        photo: z.string().url('Invalid photo URL').nullable()
    })
    .partial();

export type CreatePostInput = z.infer<typeof createPostSchema>;
export type PostWhereUnique = z.infer<
    typeof postWhereUniqueSchema
>;
export type PostUpdateInput = z.infer<typeof postUpdateSchema>;

export type EnrichedPost = {
    postId: number;
    title: string;
    description: string | null;
    photo: string | null;
    type: PostType;
    spoiler: boolean;
    likes: number;
    createdAt: Date;
    commentCount: number;
    userId: number | null;
    user: { username: string; profileImage: string; role?: string } | undefined;
    animes: Array<{
        malId: number;
        name: string;
        imgMedium: string;
        imgLarge: string;
    }>;
    hasLiked: boolean;
};
