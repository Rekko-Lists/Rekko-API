import { Router } from 'express';
import { getNews } from '../../../controllers/news/news.controller';
import { cacheMiddleware } from '../../../middlewares/cache.middleware';

const CACHE_15_MIN = 15 * 60;

const router = Router();

router.route('/').get(cacheMiddleware(CACHE_15_MIN), getNews);

export default router;
