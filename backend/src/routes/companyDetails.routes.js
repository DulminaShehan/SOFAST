import { Router } from 'express';
import { getCompanyDetails, saveCompanyDetails } from '../controllers/companyDetailsController.js';

const router = Router();

router.get('/', getCompanyDetails);
router.post('/', saveCompanyDetails);
router.put('/', saveCompanyDetails);

export default router;
