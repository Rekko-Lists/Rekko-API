import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import router from './infraestructure/router/routes';
import mediaRouter from './infraestructure/router/media/media.routes';
import { discordInteractions } from './controllers/discord/discord.controller';
import { injectDependencies } from './middlewares/dependencyInjection.middleware';
import {
    errorHandler,
    notFoundHandler
} from './middlewares/error.handler';

const app = express();

// Security headers
app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' } // allow Cloudinary images
}));

// Imagenes del bucket: antes del rate limit global, porque una sola
// pagina puede pedir decenas y solo son redirecciones cacheables.
app.use('/media', mediaRouter);

// Botones del bot de Discord. Va antes del parser de JSON porque la firma
// se comprueba sobre el cuerpo tal cual llega, y antes del rate limit
// porque todas las llamadas vienen de Discord y ya van firmadas.
app.post(
    '/discord/interactions',
    express.raw({ type: 'application/json', limit: '100kb' }),
    injectDependencies,
    discordInteractions
);

// Global rate limit — generous ceiling to catch abuse, not normal use
const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 500,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' } }
});
app.use(globalLimiter);

// Strict limit on auth endpoints (login, register, password reset)
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many auth attempts, please try again in 15 minutes.' } }
});
app.use('/auth/login', authLimiter);
app.use('/user', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/') return authLimiter(req, res, next);
    if (/^\/[^/]+\/forgot-password$/.test(req.path) || /^\/[^/]+\/reset-password$/.test(req.path)) return authLimiter(req, res, next);
    next();
});

const configuredOrigins = [
    process.env.CLIENT_URL_DEV?.trim(),
    process.env.CLIENT_URL_PROD?.trim(),
    process.env.CLIENT_URL_PREVIEW?.trim()
];

if (process.env.NODE_ENV !== 'production') {
    configuredOrigins.push('http://localhost:5173');
}

const allowedOrigins = new Set(
    configuredOrigins
        .filter(Boolean)
        .map((o) => o!.replace(/\/$/, ''))
);

app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin) return callback(null, true);
            if (allowedOrigins.has(origin))
                return callback(null, true);
            callback(
                new Error(`Origin ${origin} not allowed by CORS`)
            );
        },
        credentials: true
    })
);

app.use(
    morgan(
        process.env.NODE_ENV === 'production'
            ? 'combined'
            : 'dev',
        { skip: (req) => req.path === '/mal/auth/callback' }
    )
);
app.use(express.json());

app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
});

app.use('/', router);

app.use(notFoundHandler);

app.use(errorHandler);

export default app;
