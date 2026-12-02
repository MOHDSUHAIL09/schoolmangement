import express from 'express';
import {
  getSmartDashboard,
  getFaceProfilesRoster,
  enrollFaceProfile,
  deleteFaceProfile,
  recognizeAndMarkAttendance,
  markManualSingle,
  getSmartHistory,
  auditEditAttendance,
  getCameraSettings,
  updateCameraSettings
} from '../controllers/faceAttendanceController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';

const router = express.Router();

router.use(protect);

// Live Dashboard & Kiosk Settings (Staff only)
router.get('/dashboard', authorizeRoles('super_admin', 'admin', 'principal', 'teacher'), getSmartDashboard);
router.get('/profiles', authorizeRoles('super_admin', 'admin', 'principal', 'teacher'), getFaceProfilesRoster);
router.get('/history', authorizeRoles('super_admin', 'admin', 'principal', 'teacher'), getSmartHistory);
router.get('/settings', authorizeRoles('super_admin', 'admin', 'principal', 'teacher'), getCameraSettings);

// Camera Recognition & Manual Fallback (Admin / Principal / Teacher; Students & Parents blocked)
router.post('/recognize', authorizeRoles('super_admin', 'admin', 'principal', 'teacher'), recognizeAndMarkAttendance);
router.post('/manual', authorizeRoles('super_admin', 'admin', 'principal', 'teacher'), markManualSingle);

// Biometric Enrollment, Consent Deletion, Audit Overrides & Camera Settings (Admin Leadership Only)
router.post('/enroll', authorizeRoles('super_admin', 'admin', 'principal'), enrollFaceProfile);
router.delete('/profiles/:personType/:personId', authorizeRoles('super_admin', 'admin', 'principal'), deleteFaceProfile);
router.put('/audit/:personType/:recordId', authorizeRoles('super_admin', 'admin', 'principal'), auditEditAttendance);
router.put('/settings', authorizeRoles('super_admin', 'admin', 'principal'), updateCameraSettings);

export default router;
