import { Router } from 'express';
import {
  getNextGtnNumber,
  getItemLocations,
  getGtns,
  getGtnById,
  createGtn,
  deleteGtn,
} from '../controllers/gtnController.js';

const router = Router();

router.get('/next-number', getNextGtnNumber);
router.get('/item-locations/:code', getItemLocations);
router.get('/', getGtns);
router.get('/:id', getGtnById);
router.post('/', createGtn);
router.delete('/:id', deleteGtn);

export default router;
