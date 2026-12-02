import express from 'express';
import {
  getStudentLeaveProfile,
  submitLeaveApplication,
  getLeaveApplications,
  updateLeaveApplicationStatus
} from '../controllers/leaveApplicationController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.use(protect);

router.get(
  '/student-info',
  authorizeRoles('student'),
  getStudentLeaveProfile
);

router
  .route('/')
  .get(
    authorizeRoles('student', 'super_admin', 'admin', 'principal', 'teacher'),
    getLeaveApplications
  )
  .post(authorizeRoles('student'), submitLeaveApplication);

router.put(
  '/:id/status',
  authorizeRoles('super_admin', 'admin', 'principal', 'teacher'),
  updateLeaveApplicationStatus
);

export default router;
