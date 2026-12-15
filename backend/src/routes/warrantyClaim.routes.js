import { Router } from 'express';
import {
  getNextClaimNumber,
  getWarrantyCompanies,
  getInvoiceForClaim,
  getWarrantyCustomers,
  getWarrantyCustomer,
  getWarrantyClaims,
  getWarrantyCustomerBalances,
  getWarrantyClaim,
  createWarrantyClaim,
  updateWarrantyClaim,
  changeClaimStatus,
  getClaimPayments,
  getAllPayments,
  createClaimPayment,
  updatePaymentRealization,
} from '../controllers/warrantyClaimController.js';

const router = Router();

router.get('/next-number', getNextClaimNumber);
router.get('/companies', getWarrantyCompanies);
router.get('/invoice/:invoiceNumber', getInvoiceForClaim);
router.get('/customers', getWarrantyCustomers);
router.get('/customers/:code', getWarrantyCustomer);
router.get('/payments', getAllPayments);
router.get('/customer-balances', getWarrantyCustomerBalances);
router.patch('/payments/:paymentId/realization', updatePaymentRealization);

router.get('/', getWarrantyClaims);
router.post('/', createWarrantyClaim);
router.get('/:id', getWarrantyClaim);
router.put('/:id', updateWarrantyClaim);
router.post('/:id/status', changeClaimStatus);
router.get('/:id/payments', getClaimPayments);
router.post('/:id/payments', createClaimPayment);

// No DELETE routes: claims and payment records are kept for audit history.

export default router;
