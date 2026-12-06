import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../utils/auth/jwt';
import { UserRole } from '../domain/schemas/user/user.schemas';
import { InvalidTokenError } from '../exceptions/exceptions';
import {
    AccountSuspendedError,
    bannedInMemory
} from '../services/moderation/sanction.service';

declare global {
    namespace Express {
        interface Request {
            user?: {
                userId: number;
                role: UserRole;
                emailVerified: boolean;
            };
        }
    }
}

export const authMiddleware = (
    req: Request,
    res: Response,
    next: NextFunction
): void => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new InvalidTokenError(
            'Authorization header is missing or invalid'
        );
    }

    const token = authHeader.slice(7);

    const decoded = verifyAccessToken(token);

    // Un usuario suspendido deja de poder actuar en el acto, sin
    // esperar a que caduque su access token.
    const ban = bannedInMemory(decoded.userId);
    if (ban) throw new AccountSuspendedError(ban.until, ban.reason);

    req.user = {
        userId: decoded.userId,
        role: decoded.role,
        emailVerified: decoded.emailVerified
    };

    next();
};

export const optionalAuthMiddleware = (
    req: Request,
    res: Response,
    next: NextFunction
): void => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return next();
    }

    try {
        const token = authHeader.slice(7);

        const decoded = verifyAccessToken(token);

        req.user = {
            userId: decoded.userId,
            role: decoded.role,
            emailVerified: decoded.emailVerified
        };
    } catch (error) {}

    next();
};

export const userAuthMiddleware = (
    req: Request,
    res: Response,
    next: NextFunction
): void => {
    if (req.method === 'GET') {
        if (
            req.path === '/' ||
            /^\/[^/]+$/.test(req.path) ||
            /^\/[^/]+\/verify-email\/confirm$/.test(req.path) ||
            /^\/[^/]+\/change-email\/confirm$/.test(req.path)
        ) {
            return next();
        }
    }

    if (req.method === 'POST') {
        if (
            req.path === '/' ||
            /^\/[^/]+\/forgot-password$/.test(req.path) ||
            /^\/[^/]+\/reset-password$/.test(req.path)
        ) {
            return next();
        }
    }

    authMiddleware(req, res, next);
};

export const authAuthMiddleware = (
    req: Request,
    res: Response,
    next: NextFunction
): void => {
    const paths = ['/login', '/refresh', '/forgot-password'];

    if (paths.includes(req.path) && req.method === 'POST')
        return next();
    authMiddleware(req, res, next);
};
