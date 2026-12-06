export class Post {
    private readonly postId: number;
    private readonly userId: number | null;
    private title: string;
    private description: string | null;
    private photo: string | null;
    private likes: number;
    private createdAt: Date;
    private commentCount: number;
    private type: 'POST' | 'RECOMMENDATION' = 'POST';
    private spoiler = false;
    private user?: { username: string; profileImage: string; role?: string };
    private animes: Array<{
        malId: number;
        name: string;
        imgMedium: string;
        imgLarge: string;
    }>;

    private constructor(
        postId: number,
        userId: number | null,
        title: string,
        description: string | null,
        photo: string | null,
        likes: number,
        createdAt: Date,
        commentCount: number,
        user?: { username: string; profileImage: string; role?: string },
        animes: Array<{
            malId: number;
            name: string;
            imgMedium: string;
            imgLarge: string;
        }> = []
    ) {
        this.postId = postId;
        this.userId = userId;
        this.title = title;
        this.description = description;
        this.photo = photo;
        this.likes = likes;
        this.createdAt = createdAt;
        this.commentCount = commentCount;
        this.user = user;
        this.animes = animes;
    }

    public static fromPersistence(data: {
        postId: number;
        userId: number | null;
        title: string;
        description: string | null;
        photo: string | null;
        likes: number;
        createdAt?: Date;
        type?: string | null;
        spoiler?: boolean | null;
        _count?: { comments?: number };
        user?: { username: string; profileImage: string; role?: string };
        animes?: Array<{
            anime?: {
                malId: number;
                name: string;
                imgMedium: string;
                imgLarge: string;
            };
        }>;
    }): Post {
        const post = new Post(
            data.postId,
            data.userId,
            data.title,
            data.description,
            data.photo,
            data.likes,
            data.createdAt ?? new Date(),
            data._count?.comments ?? 0,
            data.user,
            data.animes
                ?.map((animePost) => animePost.anime)
                .filter(
                    (
                        anime
                    ): anime is {
                        malId: number;
                        name: string;
                        imgMedium: string;
                        imgLarge: string;
                    } => Boolean(anime)
                ) ?? []
        );
        post.type =
            data.type === 'RECOMMENDATION' ? 'RECOMMENDATION' : 'POST';
        post.spoiler = Boolean(data.spoiler);
        return post;
    }

    isSpoiler(): boolean {
        return this.spoiler;
    }

    getType(): 'POST' | 'RECOMMENDATION' {
        return this.type;
    }

    getPostId(): number {
        return this.postId;
    }

    getUserId(): number | null {
        return this.userId;
    }

    getTitle(): string {
        return this.title;
    }

    getDescription(): string | null {
        return this.description;
    }

    getPhoto(): string | null {
        return this.photo;
    }

    getLikes(): number {
        return this.likes;
    }

    getCreatedAt(): Date {
        return this.createdAt;
    }

    getCommentCount(): number {
        return this.commentCount;
    }

    getUser():
        | { username: string; profileImage: string; role?: string }
        | undefined {
        return this.user;
    }

    getAnimes(): Array<{
        malId: number;
        name: string;
        imgMedium: string;
        imgLarge: string;
    }> {
        return this.animes;
    }

    toString(): string {
        return `
            postId=${this.postId},
            userId=${this.userId},
            title=${this.title},
            description=${this.description},
            photo=${this.photo},
            likes=${this.likes}
        `;
    }
}
