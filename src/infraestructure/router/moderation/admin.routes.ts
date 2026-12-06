import { Router } from 'express';
import {
    acknowledgeWarning,
    createSanction,
    getMyWarnings,
    searchUsers,
    getRecentSanctions,
    getUserSanctions,
    liftSanction,
    deleteCommunityAsAdmin,
    disableCommunity,
    dismissCommunityReports,
    dismissReports,
    enableCommunity,
    getCommunityQueue,
    getReportedPosts,
    getStaff,
    setUserRole
} from '../../../controllers/moderation/moderation.controller';
import { authMiddleware } from '../../../middlewares/auth.middleware';
import { roleMiddleware } from '../../../middlewares/role.middleware';

const router = Router();

router.use(authMiddleware);

// Avisos pendientes del propio usuario: cualquiera con sesion.
router.route('/my-warnings').get(getMyWarnings);
router.route('/my-warnings/:sanctionId/ack').post(acknowledgeWarning);

// Buscador de usuarios del panel.
router
    .route('/users/search')
    .get(roleMiddleware(['ADMIN', 'MODERATOR']), searchUsers);

// Sanciones: el equipo avisa y suspende; el servicio reserva el baneo
// permanente (y levantarlo) a los admins.
router
    .route('/sanctions')
    .get(roleMiddleware(['ADMIN', 'MODERATOR']), getRecentSanctions);
router
    .route('/sanctions/:sanctionId')
    .delete(roleMiddleware(['ADMIN', 'MODERATOR']), liftSanction);
router
    .route('/users/:username/sanctions')
    .get(roleMiddleware(['ADMIN', 'MODERATOR']), getUserSanctions)
    .post(roleMiddleware(['ADMIN', 'MODERATOR']), createSanction);

// Reportes: los ven y resuelven admins y moderadores.
router
    .route('/reports')
    .get(roleMiddleware(['ADMIN', 'MODERATOR']), getReportedPosts);
router
    .route('/reports/:postId')
    .delete(roleMiddleware(['ADMIN', 'MODERATOR']), dismissReports);

// Comunidades: admins y moderadores revisan e inhabilitan; reabrir o
// borrar una comunidad queda para los admins.
router
    .route('/communities')
    .get(roleMiddleware(['ADMIN', 'MODERATOR']), getCommunityQueue);
router
    .route('/communities/:slug/reports')
    .delete(
        roleMiddleware(['ADMIN', 'MODERATOR']),
        dismissCommunityReports
    );
router
    .route('/communities/:slug/disable')
    .post(roleMiddleware(['ADMIN', 'MODERATOR']), disableCommunity);
router
    .route('/communities/:slug/enable')
    .post(roleMiddleware(['ADMIN']), enableCommunity);
router
    .route('/communities/:slug')
    .delete(roleMiddleware(['ADMIN']), deleteCommunityAsAdmin);

// Equipo: solo un admin reparte roles.
router.route('/staff').get(roleMiddleware(['ADMIN']), getStaff);
router
    .route('/users/:username/role')
    .patch(roleMiddleware(['ADMIN']), setUserRole);

export default router;
