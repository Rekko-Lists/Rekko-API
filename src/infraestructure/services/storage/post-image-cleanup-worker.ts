import { prisma } from '../../database/prisma.client';

export function startPostImageCleanupWorker(): void {
    const run = async (): Promise<void> => {
        try {
            // Both environments share Cloudinary, so a single database cannot prove an image is unused.
            await prisma.postImageCleanup.updateMany({
                where: { status: 'PENDING' },
                data: { status: 'REVIEW', lockToken: null, lockedUntil: null }
            });
        } catch {
            console.error('Post image cleanup worker failed; will retry.');
        } finally {
            setTimeout(() => { void run(); }, 30_000).unref();
        }
    };
    void run();
}
