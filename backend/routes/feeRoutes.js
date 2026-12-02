import express from 'express';
import {
  getAllFees,
  getFeeById,
  createFee,
  recordPayment,
  getFeeStats
} from '../controllers/feeController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/stats/overview', authorizeRoles('super_admin', 'admin', 'principal', 'parent', 'student'), getFeeStats);

router.route('/')
  .get(authorizeRoles('super_admin', 'admin', 'principal', 'parent', 'student'), getAllFees)
  .post(authorizeRoles('super_admin', 'admin', 'principal'), createFee);

router.route('/:id')
  .get(authorizeRoles('super_admin', 'admin', 'principal', 'parent', 'student'), getFeeById);

router.put('/:id/pay', authorizeRoles('super_admin', 'admin', 'principal', 'parent', 'student'), recordPayment);

export default router;
