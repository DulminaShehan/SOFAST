import { Router } from 'express';
import healthRoutes from './health.routes.js';
import supplierRoutes from './supplier.routes.js';
import itemRoutes from './item.routes.js';
import grnRoutes from './grn.routes.js';
import customerRoutes from './customer.routes.js';
import invoiceRoutes from './invoice.routes.js';
import alternativeProductRoutes from './alternativeProduct.routes.js';
import settlementRoutes from './settlement.routes.js';
import damageReturnRoutes from './damageReturn.routes.js';
import damageItemRoutes from './damageItem.routes.js';
import supplierClaimRoutes from './supplierClaim.routes.js';
import damageStockRoutes from './damageStock.routes.js';
import damageRoutes from './damage.routes.js';
import goodReturnRoutes from './goodReturn.routes.js';
import userRoutes from './user.routes.js';
import approvementRoutes from './approvement.routes.js';
import reportRoutes from './report.routes.js';
import manualItemRoutes from './manualItem.routes.js';
import stockAdjustmentRoutes from './stockAdjustment.routes.js';
import gtnRoutes from './gtn.routes.js';
import priceUpdateRoutes from './priceUpdate.routes.js';
import estimateRoutes from './estimate.routes.js';
import companyDetailsRoutes from './companyDetails.routes.js';
import warrantyClaimRoutes from './warrantyClaim.routes.js';
import supplierPaymentRoutes from './supplierPayment.routes.js';
import grnApprovalRoutes from './grnApproval.routes.js';

const router = Router();

// Mount API routes
router.use('/health', healthRoutes);
router.use('/users', userRoutes);
router.use('/user', userRoutes);
router.use('/approvement', approvementRoutes);
router.use('/approvements', approvementRoutes);
router.use('/suppliers', supplierRoutes);
router.use('/items', itemRoutes);
router.use('/grn', grnRoutes);
router.use('/grns', grnRoutes);
router.use('/customers', customerRoutes);
router.use('/invoices', invoiceRoutes);
router.use('/invoice', invoiceRoutes);
router.use('/alternative-products', alternativeProductRoutes);
router.use('/alternative-product', alternativeProductRoutes);
router.use('/settlements', settlementRoutes);
router.use('/settlement', settlementRoutes);
router.use('/damage-returns', damageReturnRoutes);
router.use('/customer-damage-returns', damageReturnRoutes);
router.use('/customer-damage-return', damageReturnRoutes);
router.use('/damage-claims', damageReturnRoutes);
router.use('/damage-claim', damageReturnRoutes);
router.use('/damage-items', damageItemRoutes);

// Manual Items & Manual Stock System
router.use('/manual-items', manualItemRoutes);
router.use('/manual-item', manualItemRoutes);
router.use('/manual-invoices', invoiceRoutes);
router.use('/manual-invoice', invoiceRoutes);

router.use('/supplier-claims', supplierClaimRoutes);
router.use('/supplier-damage-claims', supplierClaimRoutes);
router.use('/supplier-damage-claim', supplierClaimRoutes);
router.use('/damage-stock', damageStockRoutes);
router.use('/damaged-stock', damageStockRoutes);
router.use('/damages', damageRoutes);
router.use('/damage', damageRoutes);

// Good Return Note (GREN) routes
router.use('/good-returns', goodReturnRoutes);
router.use('/good-return-notes', goodReturnRoutes);
router.use('/gren', goodReturnRoutes);
router.use('/supplier-returns', goodReturnRoutes);

// Stock Adjustment routes
router.use('/stock-adjustments', stockAdjustmentRoutes);
router.use('/stock-adjustment', stockAdjustmentRoutes);

// Good Transfer Note (GTN) routes
router.use('/gtn', gtnRoutes);
router.use('/gtns', gtnRoutes);
router.use('/good-transfer-notes', gtnRoutes);

// Master Files: Update New Price routes
router.use('/price-updates', priceUpdateRoutes);

// Sales & Service: Estimate routes
router.use('/estimates', estimateRoutes);
router.use('/estimate', estimateRoutes);

// Administration: Company Details
router.use('/company-details', companyDetailsRoutes);

// Warranty Claims & warranty company cheque payments (separate from customer credit)
router.use('/warranty-claims', warrantyClaimRoutes);
router.use('/warranty-claim', warrantyClaimRoutes);

// Approvement: GRN Approval (A-GRN-*)
router.use('/grn-approvals', grnApprovalRoutes);
router.use('/grn-approval', grnApprovalRoutes);

// Accounting: Have to Pay (Supplier GRN Payables & Payments)
router.use('/have-to-pay', supplierPaymentRoutes);
router.use('/supplier-payments', supplierPaymentRoutes);

// Reports Module routes
router.use('/reports', reportRoutes);
router.use('/report', reportRoutes);

export default router;
