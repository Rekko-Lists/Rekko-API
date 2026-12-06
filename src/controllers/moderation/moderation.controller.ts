import { Request, Response } from 'express';
import { catchAsync } from '../../utils/http/catchAsync';
import { ok } from '../../utils/http/response';
import { ValidationError } from '../../exceptions/exceptions';
import {
    createReportSchema,
    disableCommunitySchema,
    setRoleSchema
} from '../../services/moderation/moderation.service';
import { createSanctionSchema } from '../../services/moderation/sanction.service';

function parseId(raw: unknown, label: string): number {
    const id = parseInt(String(raw), 10);
    if (!Number.isInteger(id) || id <= 0) {
        throw new ValidationError(`Invalid ${label}`, {
            received: raw
        });
    }
    return id;
}

export const reportPost = catchAsync(
    async (req: Request, res: Response) => {
        const postId = parseId(req.params.postid, 'post ID');
        const input = createReportSchema.parse(req.body ?? {});
        const { services } = req.container!;

        await services.moderation.reportPost(
            postId,
            req.user!.userId,
            input
        );

        ok(res, 'Report received');
    }
);

export const getReportedPosts = catchAsync(
    async (req: Request, res: Response) => {
        const page = Math.max(
            1,
            parseInt(String(req.query.page ?? '1'), 10) || 1
        );
        const { services } = req.container!;

        ok(
            res,
            'Reported posts',
            await services.moderation.getReportedPosts(page)
        );
    }
);

export const dismissReports = catchAsync(
    async (req: Request, res: Response) => {
        const postId = parseId(req.params.postId, 'post ID');
        const { services } = req.container!;

        const dismissed =
            await services.moderation.dismissReports(postId);

        ok(res, 'Reports dismissed', { dismissed });
    }
);

export const getStaff = catchAsync(
    async (req: Request, res: Response) => {
        const { services } = req.container!;
        ok(res, 'Staff', {
            staff: await services.moderation.getStaff()
        });
    }
);

export const setUserRole = catchAsync(
    async (req: Request, res: Response) => {
        const { role } = setRoleSchema.parse(req.body ?? {});
        const { services } = req.container!;

        const result = await services.moderation.setRole(
            req.user!.userId,
            String(req.params.username),
            role
        );

        ok(res, 'Role updated', result);
    }
);

export const reportCommunity = catchAsync(
    async (req: Request, res: Response) => {
        const input = createReportSchema.parse(req.body ?? {});
        await req.container!.services.moderation.reportCommunity(
            String(req.params.slug),
            req.user!.userId,
            input
        );
        ok(res, 'Report received');
    }
);

export const getCommunityQueue = catchAsync(
    async (req: Request, res: Response) => {
        ok(res, 'Communities to review', {
            communities:
                await req.container!.services.moderation.getCommunityQueue(
                    typeof req.query.q === 'string'
                        ? req.query.q.slice(0, 60)
                        : undefined
                )
        });
    }
);

export const disableCommunity = catchAsync(
    async (req: Request, res: Response) => {
        const { reason } = disableCommunitySchema.parse(req.body ?? {});
        await req.container!.services.moderation.disableCommunity(
            String(req.params.slug),
            req.user!.userId,
            reason
        );
        ok(res, 'Community disabled');
    }
);

export const enableCommunity = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.moderation.enableCommunity(
            String(req.params.slug)
        );
        ok(res, 'Community enabled');
    }
);

export const dismissCommunityReports = catchAsync(
    async (req: Request, res: Response) => {
        const dismissed =
            await req.container!.services.moderation.dismissCommunityReports(
                String(req.params.slug)
            );
        ok(res, 'Reports dismissed', { dismissed });
    }
);

// Borrar es cosa de admins: reutiliza el borrado de la propia comunidad,
// que tambien limpia sus imagenes.
export const deleteCommunityAsAdmin = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.community.remove(
            String(req.params.slug),
            req.user!.userId,
            req.user!.role
        );
        ok(res, 'Community deleted');
    }
);

export const createSanction = catchAsync(
    async (req: Request, res: Response) => {
        const input = createSanctionSchema.parse(req.body ?? {});
        const sanction = await req.container!.services.sanction.issue(
            req.user!,
            String(req.params.username),
            input
        );
        ok(res, 'Sanction applied', { sanction });
    }
);

export const liftSanction = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.sanction.lift(
            req.user!,
            parseId(req.params.sanctionId, 'sanction ID')
        );
        ok(res, 'Sanction lifted');
    }
);

export const getUserSanctions = catchAsync(
    async (req: Request, res: Response) => {
        const data = await req.container!.services.sanction.lookup(
            String(req.params.username)
        );
        ok(res, 'User found', data);
    }
);

export const getRecentSanctions = catchAsync(
    async (req: Request, res: Response) => {
        const sanctions = await req.container!.services.sanction.recent();
        ok(res, 'Sanctions found', { sanctions });
    }
);

export const getMyWarnings = catchAsync(
    async (req: Request, res: Response) => {
        const warnings =
            await req.container!.services.sanction.pendingWarnings(
                req.user!.userId
            );
        ok(res, 'Warnings found', { warnings });
    }
);

export const acknowledgeWarning = catchAsync(
    async (req: Request, res: Response) => {
        await req.container!.services.sanction.acknowledge(
            req.user!.userId,
            parseId(req.params.sanctionId, 'sanction ID')
        );
        ok(res, 'Warning acknowledged');
    }
);

export const setPostSpoiler = catchAsync(
    async (req: Request, res: Response) => {
        const result = await req.container!.services.sanction.setPostSpoiler(
            req.user!,
            parseId(req.params.postid, 'post ID'),
            req.body?.spoiler !== false
        );
        ok(res, 'Post updated', result);
    }
);

export const searchUsers = catchAsync(
    async (req: Request, res: Response) => {
        const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 40) : '';
        const users = await req.container!.services.moderation.searchUsers(q);
        ok(res, 'Users found', { users });
    }
);
