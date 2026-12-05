import {
    DeleteObjectCommand,
    GetObjectCommand,
    PutObjectCommand,
    S3Client
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CloudinaryResponse } from '../../../domain/schemas/user/image.schemas';
import { CannotDeleteImageError } from '../../../exceptions/exceptions';
import { CloudinaryHandler } from './cloudinary.service';

/**
 * Almacenamiento en un bucket S3 (Railway Buckets) en lugar de Cloudinary.
 *
 * Los buckets de Railway son privados, asi que la URL que se guarda en
 * la base de datos es una ruta estable de esta API (`/media/<key>`) que
 * redirige a una URL firmada temporal; ver `media.routes.ts`.
 *
 * Es opcional: sin las variables `MEDIA_BUCKET*` la app sigue subiendo a
 * Cloudinary como antes.
 */

export const MEDIA_ROUTE = '/media';
const SIGNED_URL_TTL_SECONDS = 60 * 60;

export function isBucketEnabled(): boolean {
    return Boolean(
        process.env.MEDIA_BUCKET?.trim() &&
        process.env.MEDIA_BUCKET_ENDPOINT?.trim() &&
        process.env.MEDIA_BUCKET_ACCESS_KEY_ID?.trim() &&
        process.env.MEDIA_BUCKET_SECRET_ACCESS_KEY?.trim() &&
        process.env.MEDIA_PUBLIC_URL?.trim()
    );
}

/** Solo las claves que genera `buildPublicId` (mas la carpeta). */
export function isValidMediaKey(key: string): boolean {
    return (
        key.length > 0 &&
        key.length <= 512 &&
        /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(key)
    );
}

export function mediaUrl(key: string): string {
    const base = process.env.MEDIA_PUBLIC_URL!.trim().replace(
        /\/$/,
        ''
    );
    return `${base}${MEDIA_ROUTE}/${key}`;
}

export class BucketHandler extends CloudinaryHandler {
    private readonly client: S3Client;
    private readonly bucket: string;

    constructor() {
        super();
        this.bucket = process.env.MEDIA_BUCKET!.trim();
        this.client = new S3Client({
            endpoint: process.env.MEDIA_BUCKET_ENDPOINT!.trim(),
            region:
                process.env.MEDIA_BUCKET_REGION?.trim() || 'auto',
            credentials: {
                accessKeyId:
                    process.env.MEDIA_BUCKET_ACCESS_KEY_ID!.trim(),
                secretAccessKey:
                    process.env.MEDIA_BUCKET_SECRET_ACCESS_KEY!.trim()
            }
        });
    }

    async putObject(
        key: string,
        body: Buffer,
        contentType: string
    ): Promise<void> {
        await this.client.send(
            new PutObjectCommand({
                Bucket: this.bucket,
                Key: key,
                Body: body,
                ContentType: contentType,
                // Las claves llevan un id aleatorio: nunca se sobrescriben.
                CacheControl: 'public, max-age=31536000, immutable'
            })
        );
    }

    async uploadFile(
        buffer: Buffer,
        folder: string,
        publicId: string,
        _resourceType: string = 'auto',
        format?: string,
        contentType?: string
    ): Promise<CloudinaryResponse> {
        const key = folder ? `${folder}/${publicId}` : publicId;
        if (!isValidMediaKey(key)) {
            throw new Error(`Invalid media key: ${key}`);
        }

        await this.putObject(
            key,
            buffer,
            format === 'webp'
                ? 'image/webp'
                : contentType || 'application/octet-stream'
        );

        return { url: mediaUrl(key), publicId: key };
    }

    /**
     * Borra del bucket. Un publicId antiguo de Cloudinary no existe aqui,
     * asi que no borra nada: lo subido a Cloudinary se conserva.
     */
    async deleteImage(publicId: string): Promise<void> {
        if (!isValidMediaKey(publicId)) return;
        try {
            await this.client.send(
                new DeleteObjectCommand({
                    Bucket: this.bucket,
                    Key: publicId
                })
            );
        } catch (error) {
            throw new CannotDeleteImageError(
                `Error al eliminar imagen del bucket: ${publicId}`,
                error
            );
        }
    }

    async signedUrl(key: string): Promise<string> {
        return getSignedUrl(
            this.client,
            new GetObjectCommand({ Bucket: this.bucket, Key: key }),
            { expiresIn: SIGNED_URL_TTL_SECONDS }
        );
    }
}
