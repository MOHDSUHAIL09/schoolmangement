import express from 'express';
import {
  getAllTeachers,
  getTeacherById,
  createTeacher,
  updateTeacher,
  deleteTeacher
} from '../controllers/teacherController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.use(protect);

router.route('/')
  .get(authorizeRoles('super_admin', 'admin', 'principal'), getAllTeachers)
  .post(authorizeRoles('super_admin', 'admin', 'principal'), createTeacher);

router.route('/:id')
  .get(authorizeRoles('super_admin', 'admin', 'principal'), getTeacherById)
  .put(authorizeRoles('super_admin', 'admin', 'principal'), updateTeacher)
  .delete(authorizeRoles('super_admin', 'admin', 'principal'), deleteTeacher);

export default router;
