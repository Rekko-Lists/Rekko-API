import { Router } from 'express';
import {
    getDiscordAccount,
    linkDiscordAccount,
    unlinkDiscordAccount
} from '../../../controllers/discord/discord.controller';
import { authMiddleware } from '../../../middlewares/auth.middleware';

const router = Router();

// La cuenta de Discord de quien esta dentro. Las interacciones del bot se
// montan en app.ts, antes del parser de JSON.
router
    .route('/account')
    .get(authMiddleware, getDiscordAccount)
    .post(authMiddleware, linkDiscordAccount)
    .delete(authMiddleware, unlinkDiscordAccount);

export default router;
