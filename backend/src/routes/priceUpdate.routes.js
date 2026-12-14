import { Router } from 'express';
import {
  previewPriceUpdate,
  confirmPriceUpdate,
  getPriceUpdateHistory,
} from '../controllers/priceUpdateController.js';

const router = Router();

router.post('/preview', previewPriceUpdate);
router.post('/confirm', confirmPriceUpdate);
router.get('/history', getPriceUpdateHistory);

export default router;
