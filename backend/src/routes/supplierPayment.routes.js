import { Router } from 'express';
import {
  getHaveToPayList,
  getSupplierPaymentReminders,
  getGrnPayableDetails,
  getSupplierPaymentHistory,
  recordSupplierPayment,
} from '../controllers/supplierPaymentController.js';

const router = Router();

router.get('/', getHaveToPayList);
router.get('/reminders', getSupplierPaymentReminders);
router.get('/history', getSupplierPaymentHistory);
router.get('/grn/:grnNumber', getGrnPayableDetails);
router.post('/pay', recordSupplierPayment);

export default router;
