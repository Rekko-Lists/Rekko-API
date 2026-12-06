import { Router } from 'express';
import authRouter from './user/auth.routes';
import oauthRouter from './user/oauth.routes';
import userRouter from './user/user.routes';
import postRouter from './publication/post.routes';
import commentRouter from './publication/comment.routes';
import animeRouter from './anime/anime.routes';
import challengeRouter from './challenge/challenge.routes';
import malRouter from './anime/mal.routes';
import searchRouter from './search/search.routes';
import newsRouter from './news/news.routes';
import adminRouter from './moderation/admin.routes';
import rekkapRouter from './rekkap/rekkap.routes';
import communityRouter from './community/community.routes';
import discordRouter from './discord/discord.routes';
import {
    authAuthMiddleware,
    userAuthMiddleware
} from '../../middlewares/auth.middleware';
import { injectDependencies } from '../../middlewares/dependencyInjection.middleware';

const router = Router();

router.use(injectDependencies);

router.use('/auth', authAuthMiddleware, authRouter);
router.use('/oauth', oauthRouter);
router.use('/user', userAuthMiddleware, userRouter);
router.use('/mal', malRouter);
router.use('/anime', animeRouter);
router.use('/search', searchRouter);
router.use('/news', newsRouter);
router.use('/post', postRouter);
router.use('/comment', commentRouter);
router.use('/challenges', challengeRouter);
router.use('/admin', adminRouter);
router.use('/rekkap', rekkapRouter);
router.use('/community', communityRouter);
router.use('/discord', discordRouter);

export default router;
