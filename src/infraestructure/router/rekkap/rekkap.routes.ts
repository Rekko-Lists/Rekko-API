import { Router } from 'express';
import {
    getSeasonRekkap,
    getYearRekkap
} from '../../../controllers/rekkap/rekkap.controller';

const router = Router();

// Publico, igual que la lista de anime del perfil de la que sale.
router.route('/:username/season/:year/:season').get(getSeasonRekkap);
router.route('/:username/year/:year').get(getYearRekkap);

export default router;
