import { Router } from 'express';
import {
  getNextEstimateNumber,
  getEstimates,
  getEstimateById,
  createEstimate,
  updateEstimate,
  deleteEstimate,
} from '../controllers/estimateController.js';

const router = Router();

router.get('/next-number', getNextEstimateNumber);
router.get('/', getEstimates);
router.get('/:id', getEstimateById);
router.post('/', createEstimate);
router.put('/:id', updateEstimate);
router.delete('/:id', deleteEstimate);

export default router;
