/**
 * Accept only URLs emitted by this application's post image uploader.
 * Requiring the raw canonical URL also rejects URL-parser normalization,
 * percent escapes, credentials, query strings, transformations and ports.
 */
export function postImagePublicId(
    url: string,
    cloudName: string | undefined,
    userId: number | null
): string | null {
    if (
        !cloudName ||
        !/^[a-zA-Z0-9_-]+$/.test(cloudName) ||
        userId === null ||
        !Number.isSafeInteger(userId) ||
        userId <= 0
    ) {
        return null;
    }

    const prefix = `https://res.cloudinary.com/${cloudName}/image/upload/`;
    if (!url.startsWith(prefix)) return null;
    const match = /^v[0-9]+\/posts\/([1-9][0-9]*)\/postImage\/([a-f0-9]{11})\.webp$/.exec(
        url.slice(prefix.length)
    );
    if (!match || match[1] !== String(userId)) return null;
    return `posts/${userId}/postImage/${match[2]}`;
}

type CleanupJob = {
    id: number;
    userId: number | null;
    photo: string;
    attempts: number;
};

// The generated Prisma client is produced on deployment after the migration.
type CleanupDb = {
    postImageCleanup: {
        findMany(args: unknown): Promise<CleanupJob[]>;
        updateMany(args: unknown): Promise<{ count: number }>;
    };
    post: { findFirst(args: unknown): Promise<unknown> };
};

export async function processPostImageCleanup(
    db: CleanupDb,
    destroy: (publicId: string) => Promise<{ result?: string }>,
    cloudName: string | undefined,
    now = new Date()
): Promise<void> {
    const eligible = {
        status: 'PENDING',
        nextAttemptAt: { lte: now },
        OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }]
    };
    const jobs = await db.postImageCleanup.findMany({
        where: eligible,
        orderBy: { id: 'asc' },
        take: 20
    });

    for (const job of jobs) {
        const token = randomUUID();
        const claimed = await db.postImageCleanup.updateMany({
            where: { id: job.id, ...eligible },
            data: {
                lockToken: token,
                lockedUntil: new Date(Date.now() + 5 * 60_000)
            }
        });
        if (!claimed.count) continue;

        const publicId = postImagePublicId(job.photo, cloudName, job.userId);
        let status = 'PENDING';
        try {
            if (!cloudName) {
                status = 'PENDING';
            } else if (!publicId) {
                status = 'REVIEW';
            } else {
                // Any occurrence of the random suffix is treated as a
                // possible reference, including noncanonical delivery URLs.
                const imageId = publicId.slice(publicId.lastIndexOf('/') + 1);
                const referenced = await db.post.findFirst({
                    where: { photo: { contains: imageId } },
                    select: { postId: true }
                });
                if (!referenced) {
                    // A worker whose lease expired during the lookup must not
                    // initiate a new external delete using its stale claim.
                    const leaseNow = new Date();
                    const renewed = await db.postImageCleanup.updateMany({
                        where: {
                            id: job.id,
                            status: 'PENDING',
                            lockToken: token,
                            lockedUntil: { gt: leaseNow }
                        },
                        data: {
                            lockedUntil: new Date(leaseNow.getTime() + 5 * 60_000)
                        }
                    });
                    if (!renewed.count) continue;
                    const result = await destroy(publicId);
                    if (result.result === 'ok' || result.result === 'not found') {
                        status = 'DONE';
                    }
                }
            }
        } catch {
            // Do not store or log third-party errors, which can contain secrets.
        }

        const attempts = job.attempts + 1;
        const delay = Math.min(60 * 60_000, 30_000 * 2 ** Math.min(attempts - 1, 7));
        await db.postImageCleanup.updateMany({
            where: { id: job.id, lockToken: token, status: 'PENDING' },
            data: {
                status,
                attempts: { increment: 1 },
                nextAttemptAt: new Date(Date.now() + delay),
                lockToken: null,
                lockedUntil: null
            }
        });
    }
}
import { randomUUID } from 'crypto';
