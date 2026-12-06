import { createPublicKey, verify } from 'crypto';
import { ExternalServiceError } from '../../../exceptions/exceptions';

/**
 * Cliente minimo de la API de Discord para el bot de Rekko. Usa la misma
 * aplicacion de Discord que el login. El bot es opcional: sin
 * `DISCORD_BOT_TOKEN_*` y `DISCORD_PUBLIC_KEY_*` todo lo demas sigue igual
 * y las funciones del bot responden que no esta configurado.
 *
 * No abre conexion de gateway: envia por REST y recibe los botones por el
 * endpoint HTTP de interacciones, asi que no necesita un proceso propio.
 */

const isDev = () => process.env.NODE_ENV === 'development';
const pick = (name: string) =>
    (
        process.env[`${name}_${isDev() ? 'DEV' : 'PROD'}`] ?? ''
    ).trim();

export function discordConfig() {
    return {
        clientId: pick('DISCORD_CLIENT_ID'),
        clientSecret: pick('DISCORD_SECRET_ID'),
        redirectUri:
            pick('DISCORD_REDIRECT_URI') +
            (process.env.DISCORD_PATH_CALLBACK ?? ''),
        botToken: pick('DISCORD_BOT_TOKEN'),
        publicKey: pick('DISCORD_PUBLIC_KEY'),
        // Solo para pruebas locales contra un servidor de mentira.
        apiBase: (
            process.env.DISCORD_API_BASE ?? 'https://discord.com/api/v10'
        ).replace(/\/$/, '')
    };
}

export function isBotEnabled(): boolean {
    const config = discordConfig();
    return Boolean(config.botToken && config.publicKey);
}

export function siteUrl(): string {
    return (
        (isDev()
            ? process.env.CLIENT_URL_DEV
            : process.env.CLIENT_URL_PROD) ?? ''
    )
        .trim()
        .replace(/\/$/, '');
}

/** Llamada a la API con el token del bot. */
export async function discordApi<T = any>(
    method: string,
    path: string,
    body?: unknown
): Promise<T> {
    const config = discordConfig();
    if (!config.botToken) {
        throw new ExternalServiceError(
            'Discord',
            'The Discord bot is not configured'
        );
    }
    let response: Response;
    try {
        response = await fetch(`${config.apiBase}${path}`, {
            method,
            headers: {
                Authorization: `Bot ${config.botToken}`,
                ...(body !== undefined && {
                    'Content-Type': 'application/json'
                })
            },
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(8000)
        });
    } catch {
        throw new ExternalServiceError(
            'Discord',
            'Discord did not respond');
    }
    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        console.error(
            `[discord] ${method} ${path} -> ${response.status} ${detail.slice(0, 300)}`
        );
        throw new ExternalServiceError(
            'Discord',
            response.status === 403
                ? 'The Rekko bot lacks permission for that in your server'
                : 'Discord rejected the request'
        );
    }
    return response.status === 204
        ? (undefined as T)
        : ((await response.json()) as T);
}

/** Cambia un codigo de OAuth por su respuesta completa (token, guild). */
export async function exchangeCode(code: string): Promise<any> {
    const config = discordConfig();
    let response: Response;
    try {
        response = await fetch(`${config.apiBase}/oauth2/token`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: new URLSearchParams({
                client_id: config.clientId,
                client_secret: config.clientSecret,
                code,
                grant_type: 'authorization_code',
                redirect_uri: config.redirectUri
            }).toString(),
            signal: AbortSignal.timeout(8000)
        });
    } catch {
        throw new ExternalServiceError(
            'Discord',
            'Discord did not respond');
    }
    if (!response.ok) {
        throw new ExternalServiceError(
            'Discord',
            'Discord did not accept that authorisation. Try again'
        );
    }
    return response.json();
}

export async function discordUserOf(
    accessToken: string
): Promise<{ id: string; username: string }> {
    const config = discordConfig();
    const response = await fetch(`${config.apiBase}/users/@me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8000)
    }).catch(() => null);
    if (!response?.ok) {
        throw new ExternalServiceError(
            'Discord',
            'Could not read your Discord account'
        );
    }
    const user: any = await response.json();
    return { id: String(user.id), username: String(user.username) };
}

// Cabecera DER de una clave publica Ed25519 (SPKI), delante de los 32 bytes.
const ED25519_SPKI_PREFIX = Buffer.from(
    '302a300506032b6570032100',
    'hex'
);

/** Firma Ed25519 que Discord pone en cada interaccion. */
export function verifyInteraction(
    rawBody: Buffer,
    signature: string | undefined,
    timestamp: string | undefined
): boolean {
    const { publicKey } = discordConfig();
    if (!publicKey || !signature || !timestamp) return false;
    if (!/^[0-9a-f]{128}$/i.test(signature)) return false;
    try {
        const key = createPublicKey({
            key: Buffer.concat([
                ED25519_SPKI_PREFIX,
                Buffer.from(publicKey, 'hex')
            ]),
            format: 'der',
            type: 'spki'
        });
        return verify(
            null,
            Buffer.concat([Buffer.from(timestamp), rawBody]),
            key,
            Buffer.from(signature, 'hex')
        );
    } catch {
        return false;
    }
}
