import { Request, Response } from 'express';
import { catchAsync } from '../../utils/http/catchAsync';
import { ok } from '../../utils/http/response';
import {
    parseSeason,
    parseYear
} from '../../services/rekkap/rekkap.service';

export const getSeasonRekkap = catchAsync(
    async (req: Request, res: Response) => {
        const { year, season } = parseSeason(
            req.params.year,
            req.params.season
        );
        const { services } = req.container!;

        ok(
            res,
            'Rekkap',
            await services.rekkap.getSeason(
                String(req.params.username),
                year,
                season
            )
        );
    }
);

export const getYearRekkap = catchAsync(
    async (req: Request, res: Response) => {
        const year = parseYear(req.params.year);
        const { services } = req.container!;

        ok(
            res,
            'Rekko recap',
            await services.rekkap.getYear(
                String(req.params.username),
                year
            )
        );
    }
);
