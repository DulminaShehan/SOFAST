import { Router } from 'express';
import {
  getNextAdjustmentNumber,
  getAdjustmentTypes,
  createAdjustmentType,
  getStockAdjustments,
  getStockAdjustmentById,
  createStockAdjustment,
  updateStockAdjustment,
  deleteStockAdjustment,
} from '../controllers/stockAdjustmentController.js';

const router = Router();

router.get('/next-number', getNextAdjustmentNumber);
router.get('/types', getAdjustmentTypes);
router.post('/types', createAdjustmentType);
router.get('/', getStockAdjustments);
router.get('/:id', getStockAdjustmentById);
router.post('/', createStockAdjustment);
router.put('/:id', updateStockAdjustment);
router.delete('/:id', deleteStockAdjustment);

export default router;
