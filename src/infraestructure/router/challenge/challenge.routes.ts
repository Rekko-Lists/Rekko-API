import { Router } from 'express';
import {
    createChallenges,
    deleteChallengesByDate,
    getChallenges,
    getChallengesByDate,
    getDailyChallenges,
    updateChallenge
} from '../../../controllers/challenge/challenge.controller';
import { authMiddleware } from '../../../middlewares/auth.middleware';
import { roleMiddleware } from '../../../middlewares/role.middleware';
import { UserRole } from '../../../domain/schemas/user/user.schemas';
import { parseQueryOptions } from '../../../middlewares/queryOptions.middleware';
import { uploadChallengesMiddleware } from '../../../middlewares/upload.middleware';

const router = Router();

// Los colaboradores crean y corrigen retos; borrar un dia entero sigue
// siendo cosa de ADMIN.
const CHALLENGE_EDITORS: UserRole[] = ['ADMIN', 'COLLABORATOR'];

// Los GET de listado/por-fecha exponen las respuestas del Animedle:
// solo ADMIN y COLLABORATOR. El juego publico consume unicamente /daily.
router
    .route('/')
    .get(
        authMiddleware,
        roleMiddleware(CHALLENGE_EDITORS),
        parseQueryOptions,
        getChallenges
    )
    .post(
        authMiddleware,
        roleMiddleware(CHALLENGE_EDITORS),
        uploadChallengesMiddleware.any(),
        createChallenges
    );

router.route('/daily').get(getDailyChallenges);

router
    .route('/:date')
    .get(
        authMiddleware,
        roleMiddleware(CHALLENGE_EDITORS),
        getChallengesByDate
    )
    .delete(
        authMiddleware,
        roleMiddleware(['ADMIN']),
        deleteChallengesByDate
    );

router
    .route('/:challengeId')
    .patch(
        authMiddleware,
        roleMiddleware(CHALLENGE_EDITORS),
        uploadChallengesMiddleware.any(),
        updateChallenge
    );

export default router;
