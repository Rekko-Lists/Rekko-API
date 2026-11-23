import { v2 as cloudinary } from 'cloudinary';
import { prisma } from '../../database/prisma.client';
import { processPostImageCleanup } from './post-image-cleanup';

export function startPostImageCleanupWorker(): void {
    const run = async (): Promise<void> => {
        try {
            await processPostImageCleanup(
                prisma as any,
                (publicId) => cloudinary.uploader.destroy(publicId, { resource_type: 'image', type: 'upload', invalidate: true }),
                process.env.CLOUDINARY_CLOUD_NAME
            );
        } catch {
            console.error('Post image cleanup worker failed; will retry.');
        } finally {
            setTimeout(() => { void run(); }, 30_000).unref();
        }
    };
    void run();
}
