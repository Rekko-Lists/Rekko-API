import { Request, Response } from 'express';
import { catchAsync } from '../../utils/http/catchAsync';
import { ok } from '../../utils/http/response';
import { ValidationError } from '../../exceptions/exceptions';
import { verifyInteraction } from '../../infraestructure/services/discord/discord.client';
import {
    channelSchema,
    codeSchema,
    followSchema,
    watchPartySchema
} from '../../services/discord/discord.service';

const slugOf = (req: Request) => String(req.params.slug);

function malIdOf(req: Request): number {
    const malId = Number(req.params.malId);
    if (!Number.isInteger(malId) || malId < 1) {
        throw new ValidationError('Invalid anime', {
            received: req.params.malId
        });
    }
    return malId;
}

export const getDiscordAccount = catchAsync(
    async (req: Request, res: Response) => {
        ok(
            res,
            'Discord account',
            await req.container!.services.discord.accountStatus(
                req.user!.userId
            )
        );
    }
);

export const linkDiscordAccount = catchAsync(
    async (req: Request, res: Response) => {
        const { code } = codeSchema.parse(req.body);
        ok(
            res,
            'Discord account linked',
            await req.container!.services.discord.linkAccount(
                req.user!.userId,
                code
            )
        );
    }
);

export const unlinkDiscordAccount = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.discord.unlinkAccount(
            req.user!.userId
        );
        ok(res, 'Discord account unlinked');
    }
);

export const getCommunityDiscord = catchAsync(
    async (req: Request, res: Response) => {
        ok(
            res,
            'Discord',
            await req.container!.services.discord.communityStatus(
                slugOf(req),
                req.user!.userId,
                req.user!.role
            )
        );
    }
);

export const connectCommunityDiscord = catchAsync(
    async (req: Request, res: Response) => {
        const { code } = codeSchema.parse(req.body);
        await req.container!.services.discord.connectGuild(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            code
        );
        ok(res, 'Discord server connected');
    }
);

export const disconnectCommunityDiscord = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.discord.disconnect(
            slugOf(req),
            req.user!.userId,
            req.user!.role
        );
        ok(res, 'Discord server disconnected');
    }
);

export const getDiscordChannels = catchAsync(
    async (req: Request, res: Response) => {
        ok(res, 'Channels', {
            channels: await req.container!.services.discord.channels(
                slugOf(req),
                req.user!.userId,
                req.user!.role
            )
        });
    }
);

export const setDiscordChannel = catchAsync(
    async (req: Request, res: Response) => {
        const { channelId } = channelSchema.parse(req.body);
        await req.container!.services.discord.setChannel(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            channelId
        );
        ok(res, 'Channel updated');
    }
);

export const followAnime = catchAsync(
    async (req: Request, res: Response) => {
        const { malId } = followSchema.parse(req.body);
        await req.container!.services.discord.followAnime(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            malId
        );
        ok(res, 'Anime followed');
    }
);

export const unfollowAnime = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.discord.unfollowAnime(
            slugOf(req),
            req.user!.userId,
            req.user!.role,
            malIdOf(req)
        );
        ok(res, 'Anime unfollowed');
    }
);

export const createWatchParty = catchAsync(
    async (req: Request, res: Response) => {
        const input = watchPartySchema.parse(req.body);
        ok(
            res,
            'Watch party scheduled',
            await req.container!.services.discord.createWatchParty(
                slugOf(req),
                req.user!.userId,
                req.user!.role,
                input
            )
        );
    }
);

/**
 * Endpoint de interacciones: Discord llama aqui cuando alguien pulsa un
 * boton del bot. El cuerpo llega sin parsear para poder comprobar la firma.
 */
export const discordInteractions = async (
    req: Request,
    res: Response
): Promise<void> => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const valid = verifyInteraction(
        raw,
        req.header('X-Signature-Ed25519'),
        req.header('X-Signature-Timestamp')
    );
    if (!valid) {
        res.status(401).send('invalid request signature');
        return;
    }
    try {
        const interaction = JSON.parse(raw.toString('utf8'));
        res.json(
            await req.container!.services.discord.handleInteraction(
                interaction
            )
        );
    } catch (error) {
        console.error('[discord] interaction failed:', error);
        res.json({
            type: 4,
            data: {
                content: 'Rekko could not do that right now. Try again in a bit.',
                flags: 64
            }
        });
    }
};
