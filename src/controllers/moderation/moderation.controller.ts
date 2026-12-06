import { Request, Response } from 'express';
import { catchAsync } from '../../utils/http/catchAsync';
import { ok } from '../../utils/http/response';
import { ValidationError } from '../../exceptions/exceptions';
import {
    createReportSchema,
    setRoleSchema
} from '../../services/moderation/moderation.service';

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
