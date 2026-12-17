import { Router } from 'express';
import {
  getNextAGrnNumber,
  getPendingApprovalCount,
  getGrnApprovals,
  getGrnApprovalById,
  downloadApprovalAttachment,
  createGrnApproval,
  updateGrnApproval,
  cancelGrnApprovalDraft,
  approveGrnApproval,
  rejectGrnApproval,
  returnGrnApprovalForCorrection,
} from '../controllers/grnApprovalController.js';
import { extractUser, requireAdmin } from '../middleware/auth.js';

const router = Router();

router.use(extractUser);

router.get('/next-number', getNextAGrnNumber);
router.get('/pending-count', getPendingApprovalCount);
router.get('/', getGrnApprovals);
router.get('/:id', getGrnApprovalById);
router.get('/:id/attachments/:attId', downloadApprovalAttachment);
router.post('/', createGrnApproval);
router.put('/:id', updateGrnApproval);
router.delete('/:id', cancelGrnApprovalDraft);

// Main Admin-only approval actions
router.post('/:id/approve', requireAdmin, approveGrnApproval);
router.post('/:id/reject', requireAdmin, rejectGrnApproval);
router.post('/:id/return-correction', requireAdmin, returnGrnApprovalForCorrection);

export default router;
