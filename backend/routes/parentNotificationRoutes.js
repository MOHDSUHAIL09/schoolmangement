import express from 'express';
import {
  getMyParentNotifications,
  markParentNotificationRead,
  markAllParentNotificationsRead
} from '../controllers/parentNotificationController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.use(protect);
router.use(authorizeRoles('parent'));

router.get('/', getMyParentNotifications);
router.put('/read-all', markAllParentNotificationsRead);
router.put('/:id/read', markParentNotificationRead);

export default router;
