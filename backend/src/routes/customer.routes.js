import { Router } from 'express';
import {
  getCustomers,
  getCustomerById,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  getNextCustomerCode,
} from '../controllers/customerController.js';
import {
  getCustomerLookups,
  createCustomerLookup,
  updateCustomerLookup,
  deleteCustomerLookup,
} from '../controllers/customerLookupController.js';

const router = Router();

/**
 * Customer Master / Customer Details Routes
 */
router.get('/next-code', getNextCustomerCode);
// Route / Category master lists (must stay above '/:id')
router.get('/lookups/:type', getCustomerLookups);
router.post('/lookups/:type', createCustomerLookup);
router.put('/lookups/:type/:id', updateCustomerLookup);
router.delete('/lookups/:type/:id', deleteCustomerLookup);
router.get('/', getCustomers);
router.get('/:id', getCustomerById);
router.post('/', createCustomer);
router.put('/:id', updateCustomer);
router.delete('/:id', deleteCustomer);

export default router;
