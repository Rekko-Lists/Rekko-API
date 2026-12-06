import { Router } from 'express';
import {
    dismissReports,
    getReportedPosts,
    getStaff,
    setUserRole
} from '../../../controllers/moderation/moderation.controller';
import { authMiddleware } from '../../../middlewares/auth.middleware';
import { roleMiddleware } from '../../../middlewares/role.middleware';

const router = Router();

router.use(authMiddleware);

// Reportes: los ven y resuelven admins y moderadores.
router
    .route('/reports')
    .get(roleMiddleware(['ADMIN', 'MODERATOR']), getReportedPosts);
router
    .route('/reports/:postId')
    .delete(roleMiddleware(['ADMIN', 'MODERATOR']), dismissReports);

// Equipo: solo un admin reparte roles.
router.route('/staff').get(roleMiddleware(['ADMIN']), getStaff);
router
    .route('/users/:username/role')
    .patch(roleMiddleware(['ADMIN']), setUserRole);

export default router;
