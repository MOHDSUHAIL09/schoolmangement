import mongoose from 'mongoose';
import Attendance from '../models/Attendance.js';
import TeacherAttendance from '../models/TeacherAttendance.js';
import Student from '../models/Student.js';
import Teacher from '../models/Teacher.js';
import User from '../models/User.js';
import FaceProfile from '../models/FaceProfile.js';
import CameraDeviceConfig from '../models/CameraDeviceConfig.js';
import { getIO } from '../config/socket.js';
import { logger } from '../utils/logger.js';
import { notifyStudentArrivalPresent } from '../services/parentNotificationService.js';
import {
  encryptEmbeddings,
  decryptEmbeddings,
  findBestFaceMatch,
  isValidDescriptor
} from '../utils/biometricCrypto.js';

const ADMIN_ROLES = new Set(['super_admin', 'admin', 'principal']);

// In-memory decrypted profile cache for sub-5ms matching; invalidated on write
let profileCache = { student: null, teacher: null };
let indexesMigrated = false;

export const invalidateBiometricCache = (personType = null) => {
  if (!personType) {
    profileCache = { student: null, teacher: null };
  } else {
    profileCache[personType] = null;
  }
};

const ensureAttendanceIndexes = async () => {
  if (indexesMigrated) return;
  indexesMigrated = true;
  try {
    await Attendance.collection.dropIndex('studentId_1_date_1').catch(() => {});
    await TeacherAttendance.collection.dropIndex('teacherId_1_date_1').catch(() => {});
    await Promise.all([Attendance.syncIndexes().catch(() => {}), TeacherAttendance.syncIndexes().catch(() => {})]);
  } catch (err) {
    logger.warn(`Attendance index check: ${err.message}`);
  }
};

const getOrCreateCameraConfig = async () => {
  let cfg = await CameraDeviceConfig.findOne({ singletonKey: 'default' }).lean();
  if (!cfg) {
    const created = await CameraDeviceConfig.create({ singletonKey: 'default' });
    cfg = created.toObject();
  }
  return cfg;
};

const getDayWindow = (localDateStr) => {
  let year;
  let month;
  let day;
  if (typeof localDateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(localDateStr)) {
    const [y, m, d] = localDateStr.split('-').map(Number);
    year = y;
    month = m - 1;
    day = d;
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth();
    day = now.getDate();
  }
  const canonicalDate = new Date(year, month, day, 0, 0, 0, 0);
  const startOfDay = new Date(year, month, day, 0, 0, 0, 0);
  const endOfDay = new Date(year, month, day, 23, 59, 59, 999);
  const isoDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { canonicalDate, startOfDay, endOfDay, isoDate };
};

const parseTimeMinutes = (timeStr = '08:45 AM') => {
  const m = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return 8 * 60 + 45;
  let hh = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'PM') hh += 12;
  return hh * 60 + Number(m[2]);
};

const formatDisplayTime = (dateObj = new Date()) =>
  dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

const getTeacherAssignedClasses = async (reqUser) => {
  if (ADMIN_ROLES.has(reqUser.role)) return null; // unrestricted
  const teacherDoc = await Teacher.findOne({
    $or: [{ userId: reqUser._id }, ...(reqUser.email ? [{ email: reqUser.email.toLowerCase() }] : [])]
  })
    .select('assignedClasses')
    .lean()
    .catch(() => null);
  return Array.isArray(teacherDoc?.assignedClasses) && teacherDoc.assignedClasses.length > 0
    ? teacherDoc.assignedClasses
    : null; // if unassigned in DB, allow campus classes cleanly while keeping RBAC on teacher records
};

const loadDecryptedProfiles = async (personType) => {
  if (profileCache[personType]) {
    return profileCache[personType];
  }

  const now = new Date();
  const docs = await FaceProfile.find({
    personType,
    status: 'Active',
    'consent.granted': true,
    'consent.expiresAt': { $gt: now }
  })
    .select('+encryptedBiometrics')
    .populate(personType === 'student' ? 'studentId' : 'teacherUserId')
    .lean();

  const cached = [];
  for (const doc of docs) {
    const person = personType === 'student' ? doc.studentId : doc.teacherUserId;
    if (!person) continue;
    try {
      const decrypted = decryptEmbeddings(doc.encryptedBiometrics);
      cached.push({
        profileId: doc._id,
        personType,
        personId: person._id,
        person,
        captureAngles: doc.captureAngles || [],
        embeddings: decrypted?.embeddings || []
      });
    } catch (err) {
      logger.warn(`Skipping corrupted biometric profile ${doc._id}: ${err.message}`);
    }
  }

  profileCache[personType] = cached;
  return cached;
};

const emitLiveAttendanceUpdate = (payload) => {
  try {
    const io = getIO();
    io.emit('face_attendance_marked', payload);
    io.emit('attendance_updated', payload);
  } catch (_) {}
};

// @desc    Get Smart Attendance live dashboard stats + real-time feed
// @route   GET /api/face-attendance/dashboard
// @access  Private (Admin / Principal / Teacher)
export const getSmartDashboard = async (req, res, next) => {
  try {
    await ensureAttendanceIndexes();
    const { localDate, session = 'Daily' } = req.query;
    const { startOfDay, endOfDay, isoDate } = getDayWindow(localDate);
    const assignedClasses = await getTeacherAssignedClasses(req.user);

    const studentFilter = assignedClasses ? { classGrade: { $in: assignedClasses } } : {};
    const students = await Student.find(studentFilter)
      .select('name studentId admissionNumber rollNumber classGrade section profileImage status')
      .lean();
    const studentMap = new Map(students.map((s) => [s._id.toString(), s]));
    const studentIds = students.map((s) => s._id);

    const sessionFilter =
      session === 'Daily' ? { $or: [{ session: 'Daily' }, { session: { $exists: false } }] } : { session };

    const [todayStudentLogs, teacherUsers, todayTeacherLogs, config, enrolledStudentCount, enrolledTeacherCount] =
      await Promise.all([
        Attendance.find({
          studentId: { $in: studentIds },
          date: { $gte: startOfDay, $lte: endOfDay },
          ...sessionFilter
        })
          .sort({ updatedAt: -1 })
          .lean(),
        User.find({ role: 'teacher', isActive: true }).select('name email profileImage').lean(),
        TeacherAttendance.find({
          date: { $gte: startOfDay, $lte: endOfDay },
          ...sessionFilter
        })
          .sort({ updatedAt: -1 })
          .lean(),
        getOrCreateCameraConfig(),
        FaceProfile.countDocuments({ personType: 'student', status: 'Active' }),
        FaceProfile.countDocuments({ personType: 'teacher', status: 'Active' })
      ]);

    const workingLogs = todayStudentLogs.filter((l) => !l.isWeekend && l.status !== 'Weekend');
    const presentToday = workingLogs.filter((l) => l.status === 'Present').length;
    const lateArrivals = workingLogs.filter((l) => l.status === 'Late').length;
    const absentToday = workingLogs.filter((l) => l.status === 'Absent').length;
    const leaveToday = workingLogs.filter((l) => l.status === 'Leave').length;
    const totalStudents = students.length;
    const markedStudents = workingLogs.length;
    const attendancePercentage =
      totalStudents > 0 && markedStudents > 0
        ? Math.round(((presentToday + lateArrivals) / Math.max(1, markedStudents)) * 100)
        : 0;

    const teacherMap = new Map(teacherUsers.map((t) => [t._id.toString(), t]));
    const teachersPresent = todayTeacherLogs.filter((l) => ['Present', 'Late'].includes(l.status)).length;
    const teachersLate = todayTeacherLogs.filter((l) => l.status === 'Late').length;
    const teachersAbsent = todayTeacherLogs.filter((l) => l.status === 'Absent').length;

    const studentActivity = workingLogs.map((l) => {
      const st = studentMap.get(l.studentId?.toString());
      return {
        _id: l._id,
        personType: 'student',
        personId: l.studentId,
        name: st?.name || 'Student',
        code: st?.studentId || '',
        subtitle: `${l.classGrade || st?.classGrade || ''} - ${l.section || st?.section || ''}`,
        profileImage: st?.profileImage || '',
        status: l.status,
        session: l.session || 'Daily',
        checkInTime: l.checkInTime || formatDisplayTime(l.updatedAt),
        recognitionMethod: l.recognitionMethod || 'manual',
        recognitionConfidence: l.recognitionConfidence ?? null,
        livenessVerified: Boolean(l.livenessVerified),
        deviceLabel: l.deviceInfo?.label || '',
        updatedAt: l.updatedAt
      };
    });

    const teacherActivity = ADMIN_ROLES.has(req.user.role)
      ? todayTeacherLogs.map((l) => {
          const tc = teacherMap.get(l.teacherId?.toString());
          return {
            _id: l._id,
            personType: 'teacher',
            personId: l.teacherId,
            name: tc?.name || 'Teacher',
            code: 'FACULTY',
            subtitle: tc?.email || 'Faculty Staff',
            profileImage: tc?.profileImage || '',
            status: l.status,
            session: l.session || 'Daily',
            checkInTime: l.checkInTime || formatDisplayTime(l.updatedAt),
            recognitionMethod: l.recognitionMethod || 'manual',
            recognitionConfidence: l.recognitionConfidence ?? null,
            livenessVerified: Boolean(l.livenessVerified),
            deviceLabel: l.deviceInfo?.label || '',
            updatedAt: l.updatedAt
          };
        })
      : [];

    const liveActivity = [...studentActivity, ...teacherActivity]
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
      .slice(0, 20);

    res.status(200).json({
      success: true,
      data: {
        date: isoDate,
        session,
        stats: {
          totalStudents,
          markedStudents,
          presentToday,
          absentToday,
          lateArrivals,
          leaveToday,
          unmarkedStudents: Math.max(0, totalStudents - markedStudents),
          attendancePercentage,
          totalTeachers: teacherUsers.length,
          teachersPresent,
          teachersLate,
          teachersAbsent,
          enrolledStudentCount,
          enrolledTeacherCount
        },
        liveActivity,
        cameraSettings: config
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get biometric enrollment status roster (NEVER returns embeddings)
// @route   GET /api/face-attendance/profiles
// @access  Private (Staff)
export const getFaceProfilesRoster = async (req, res, next) => {
  try {
    const assignedClasses = await getTeacherAssignedClasses(req.user);
    const studentFilter = assignedClasses ? { classGrade: { $in: assignedClasses } } : {};

    const [students, teachers, teacherMeta, profiles] = await Promise.all([
      Student.find(studentFilter)
        .select('name studentId admissionNumber rollNumber classGrade section profileImage status')
        .sort({ classGrade: 1, name: 1 })
        .lean(),
      ADMIN_ROLES.has(req.user.role)
        ? User.find({ role: 'teacher', isActive: true }).select('name email phone profileImage').sort({ name: 1 }).lean()
        : Promise.resolve([]),
      ADMIN_ROLES.has(req.user.role)
        ? Teacher.find({}).select('userId email teacherId department designation').lean()
        : Promise.resolve([]),
      FaceProfile.find({})
        .select('personType studentId teacherUserId embeddingCount captureAngles qualityMetrics consent status lastMatchedAt updatedAt')
        .lean()
    ]);

    const profileByStudent = new Map();
    const profileByTeacher = new Map();
    profiles.forEach((p) => {
      if (p.personType === 'student' && p.studentId) profileByStudent.set(p.studentId.toString(), p);
      if (p.personType === 'teacher' && p.teacherUserId) profileByTeacher.set(p.teacherUserId.toString(), p);
    });

    const teacherDetailByEmail = new Map(teacherMeta.map((t) => [(t.email || '').toLowerCase(), t]));
    const teacherDetailByUserId = new Map(
      teacherMeta.filter((t) => t.userId).map((t) => [t.userId.toString(), t])
    );

    const studentRoster = students.map((s) => {
      const fp = profileByStudent.get(s._id.toString());
      return {
        personType: 'student',
        personId: s._id,
        name: s.name,
        code: s.studentId,
        subLabel: `${s.classGrade} - ${s.section} • Roll #${s.rollNumber}`,
        classGrade: s.classGrade,
        section: s.section,
        profileImage: s.profileImage || '',
        enrolled: Boolean(fp && fp.status === 'Active' && fp.consent?.granted),
        faceProfile: fp || null
      };
    });

    const teacherRoster = teachers.map((u) => {
      const fp = profileByTeacher.get(u._id.toString());
      const tInfo = teacherDetailByUserId.get(u._id.toString()) || teacherDetailByEmail.get((u.email || '').toLowerCase());
      return {
        personType: 'teacher',
        personId: u._id,
        name: u.name,
        code: tInfo?.teacherId || 'FACULTY',
        subLabel: `${tInfo?.department || 'Faculty'} • ${u.email}`,
        profileImage: u.profileImage || '',
        enrolled: Boolean(fp && fp.status === 'Active' && fp.consent?.granted),
        faceProfile: fp || null
      };
    });

    res.status(200).json({
      success: true,
      data: {
        students: studentRoster,
        teachers: teacherRoster
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Enroll or update encrypted biometric face embeddings with consent
// @route   POST /api/face-attendance/enroll
// @access  Private (Admin / Super Admin / Principal)
export const enrollFaceProfile = async (req, res, next) => {
  try {
    const {
      personType,
      personId,
      embeddings,
      captureAngles = [],
      qualityMetrics = {},
      consentGranted,
      retentionDays = 365
    } = req.body;

    if (!['student', 'teacher'].includes(personType)) {
      return res.status(400).json({ success: false, message: 'personType must be student or teacher.' });
    }
    if (!personId || !mongoose.Types.ObjectId.isValid(personId)) {
      return res.status(400).json({ success: false, message: 'Valid personId is required.' });
    }
    if (consentGranted !== true) {
      return res.status(400).json({
        success: false,
        message: 'Explicit biometric consent is required before storing face embeddings.'
      });
    }
    if (!Array.isArray(embeddings) || embeddings.length === 0 || embeddings.length > 8) {
      return res.status(400).json({
        success: false,
        message: 'Provide between 1 and 8 captured face embeddings.'
      });
    }
    if (!embeddings.every(isValidDescriptor)) {
      return res.status(400).json({
        success: false,
        message: 'One or more face descriptors are malformed (128 finite numeric features required).'
      });
    }

    const person =
      personType === 'student'
        ? await Student.findById(personId).select('name studentId classGrade section').lean()
        : await User.findOne({ _id: personId, role: 'teacher' }).select('name email role').lean();

    if (!person) {
      return res.status(404).json({ success: false, message: `${personType} profile not found.` });
    }

    const safeRetention = Math.min(Math.max(Number(retentionDays) || 365, 30), 1825);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + safeRetention);

    const encryptedBiometrics = encryptEmbeddings({
      embeddings,
      captureAngles
    });

    const filter = personType === 'student' ? { personType: 'student', studentId: personId } : { personType: 'teacher', teacherUserId: personId };

    const updated = await FaceProfile.findOneAndUpdate(
      filter,
      {
        $set: {
          personType,
          studentId: personType === 'student' ? personId : null,
          teacherUserId: personType === 'teacher' ? personId : null,
          encryptedBiometrics,
          embeddingCount: embeddings.length,
          captureAngles: captureAngles.length === embeddings.length ? captureAngles : embeddings.map((_, i) => `Angle ${i + 1}`),
          qualityMetrics: {
            avgBrightness: Number(qualityMetrics.avgBrightness) || 128,
            avgDetectionScore: Number(qualityMetrics.avgDetectionScore) || 0.9,
            livenessVerified: Boolean(qualityMetrics.livenessVerified)
          },
          consent: {
            granted: true,
            grantedBy: req.user._id,
            grantedByName: req.user.name,
            grantedAt: new Date(),
            policyVersion: '2026.1',
            retentionDays: safeRetention,
            expiresAt
          },
          status: 'Active',
          enrolledBy: req.user._id
        }
      },
      { upsert: true, new: true }
    );

    invalidateBiometricCache(personType);

    res.status(200).json({
      success: true,
      message: `Biometric face profile encrypted & saved for ${person.name} (${embeddings.length} angle embeddings).`,
      data: {
        _id: updated._id,
        personType,
        personId,
        embeddingCount: updated.embeddingCount,
        captureAngles: updated.captureAngles,
        consent: updated.consent,
        status: updated.status
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Revoke and permanently delete biometric face profile (consent withdrawal)
// @route   DELETE /api/face-attendance/profiles/:personType/:personId
// @access  Private (Admin / Super Admin / Principal)
export const deleteFaceProfile = async (req, res, next) => {
  try {
    const { personType, personId } = req.params;
    if (!['student', 'teacher'].includes(personType) || !mongoose.Types.ObjectId.isValid(personId)) {
      return res.status(400).json({ success: false, message: 'Invalid personType or personId.' });
    }

    const filter = personType === 'student' ? { personType: 'student', studentId: personId } : { personType: 'teacher', teacherUserId: personId };
    const removed = await FaceProfile.findOneAndDelete(filter);
    invalidateBiometricCache(personType);

    if (!removed) {
      return res.status(404).json({ success: false, message: 'No registered face profile found to delete.' });
    }

    res.status(200).json({
      success: true,
      message: 'Encrypted biometric face embeddings permanently erased per retention/consent policy.'
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Verify 128-D live face descriptor & mark attendance automatically
// @route   POST /api/face-attendance/recognize
// @access  Private (Super Admin / Admin / Principal / Teacher)
export const recognizeAndMarkAttendance = async (req, res, next) => {
  try {
    await ensureAttendanceIndexes();
    const {
      descriptor,
      targetType = 'auto', // 'auto' | 'student' | 'teacher'
      session = 'Daily',
      mode = 'face_ai', // 'face_ai' | 'face_mobile'
      localDate,
      statusOverride = 'auto', // 'auto' | 'Present' | 'Late'
      liveness = {},
      deviceInfo = {},
      autoMark = true
    } = req.body;

    if (!isValidDescriptor(descriptor)) {
      return res.status(400).json({
        success: false,
        recognized: false,
        message: 'Invalid or incomplete face embedding descriptor received.'
      });
    }

    const config = await getOrCreateCameraConfig();
    if (liveness?.brightness !== undefined && Number(liveness.brightness) < 35) {
      return res.status(200).json({
        success: false,
        recognized: false,
        code: 'POOR_LIGHTING',
        message: 'Lighting is too dark for reliable verification. Please improve illumination or use Manual Fallback.'
      });
    }

    if (config.requireLiveness && liveness?.verified !== true) {
      return res.status(200).json({
        success: false,
        recognized: false,
        code: 'LIVENESS_FAILED',
        message: 'Liveness check required: please blink naturally or turn head slightly in front of the live camera.'
      });
    }

    const canRecognizeTeachers = ADMIN_ROLES.has(req.user.role);
    const assignedClasses = await getTeacherAssignedClasses(req.user);

    let studentPool = [];
    let teacherPool = [];

    if (targetType === 'student' || targetType === 'auto') {
      const loadedStudents = await loadDecryptedProfiles('student');
      studentPool = assignedClasses
        ? loadedStudents.filter((p) => assignedClasses.includes(p.person?.classGrade))
        : loadedStudents;
    }

    if ((targetType === 'teacher' || targetType === 'auto') && canRecognizeTeachers) {
      teacherPool = await loadDecryptedProfiles('teacher');
    }

    const combinedPool = [...studentPool, ...teacherPool];
    if (combinedPool.length === 0) {
      return res.status(200).json({
        success: false,
        recognized: false,
        code: 'NO_PROFILES',
        message: 'No consented face profiles enrolled yet. Register faces in Biometric Enrollment first.'
      });
    }

    const match = findBestFaceMatch(descriptor, combinedPool, config.minConfidenceThreshold || 72);
    if (!match.matched) {
      const messageByReason = {
        AMBIGUOUS_MATCH: 'Uncertain / close match between two profiles. Move closer or mark manually.',
        BELOW_THRESHOLD: `Face did not match any enrolled profile with sufficient confidence (${match.bestConfidence || 0}%). Try better lighting or Manual Attendance.`
      };
      return res.status(200).json({
        success: false,
        recognized: false,
        code: match.reason,
        bestConfidence: match.bestConfidence || 0,
        message: messageByReason[match.reason] || 'Unrecognized face.'
      });
    }

    const matchedProfile = match.profile;
    const person = matchedProfile.person;
    const matchedType = matchedProfile.personType;

    await FaceProfile.updateOne({ _id: matchedProfile.profileId }, { $set: { lastMatchedAt: new Date() } }).catch(() => {});

    const { canonicalDate, startOfDay, endOfDay, isoDate } = getDayWindow(localDate);
    const nowTime = formatDisplayTime(new Date());
    const recognitionMethod = mode === 'face_mobile' ? 'face_mobile' : 'face_ai';

    let computedStatus = 'Present';
    if (statusOverride === 'Present' || statusOverride === 'Late') {
      computedStatus = statusOverride;
    } else {
      const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
      const cutoffMins = parseTimeMinutes(config.lateThresholdTime || '08:45 AM');
      if (nowMins > cutoffMins && nowMins < 16 * 60) {
        computedStatus = 'Late';
      }
    }

    const safeSession = ['Daily', 'Morning', 'Afternoon'].includes(session) ? session : 'Daily';
    const sessionQuery =
      safeSession === 'Daily' ? { $or: [{ session: 'Daily' }, { session: { $exists: false } }] } : { session: safeSession };

    const personPayload =
      matchedType === 'student'
        ? {
            personType: 'student',
            _id: person._id,
            name: person.name,
            code: person.studentId,
            classGrade: person.classGrade,
            section: person.section,
            rollNumber: person.rollNumber,
            profileImage: person.profileImage || ''
          }
        : {
            personType: 'teacher',
            _id: person._id,
            name: person.name,
            code: 'FACULTY',
            classGrade: 'Faculty Staff',
            section: person.email,
            profileImage: person.profileImage || ''
          };

    if (!autoMark) {
      return res.status(200).json({
        success: true,
        recognized: true,
        alreadyMarked: false,
        marked: false,
        confidence: match.confidence,
        distance: match.distance,
        matchedAngle: match.matchedAngle,
        person: personPayload,
        message: `Verified ${person.name} (${match.confidence}% confidence). Click Mark Attendance to confirm.`
      });
    }

    if (matchedType === 'student') {
      const existing = await Attendance.findOne({
        studentId: person._id,
        date: { $gte: startOfDay, $lte: endOfDay },
        ...sessionQuery
      });

      if (existing) {
        return res.status(200).json({
          success: true,
          recognized: true,
          alreadyMarked: true,
          marked: false,
          confidence: match.confidence,
          person: personPayload,
          record: existing,
          message: `Verified ${person.name} (${match.confidence}%). Attendance already recorded for ${isoDate} (${safeSession} • ${existing.status}).`
        });
      }

      const created = await Attendance.create({
        studentId: person._id,
        classGrade: person.classGrade,
        section: person.section || 'A',
        date: canonicalDate,
        session: safeSession,
        status: computedStatus,
        checkInTime: nowTime,
        recognitionMethod,
        recognitionConfidence: match.confidence,
        livenessVerified: Boolean(liveness?.verified),
        deviceInfo: {
          label: deviceInfo.label || 'Camera',
          deviceId: deviceInfo.deviceId || '',
          facingMode: deviceInfo.facingMode || 'user',
          deviceType: deviceInfo.deviceType || 'Desktop',
          browser: deviceInfo.browser || ''
        },
        markedBy: req.user._id,
        createdBy: req.user._id,
        remarks: `Verified via ${recognitionMethod === 'face_mobile' ? 'Mobile AI Cam' : 'AI Face Cam'} (${match.confidence}%)`,
        auditHistory: [
          {
            action: 'AI Face Check-In',
            previousStatus: '',
            newStatus: computedStatus,
            method: recognitionMethod,
            confidence: match.confidence,
            reason: `Matched ${match.matchedAngle} embedding (distance ${match.distance})`,
            changedBy: req.user._id,
            changedByName: req.user.name,
            changedByRole: req.user.role,
            changedAt: new Date()
          }
        ]
      });

      const activityItem = {
        _id: created._id,
        personType: 'student',
        personId: person._id,
        name: person.name,
        code: person.studentId,
        subtitle: `${person.classGrade} - ${person.section}`,
        profileImage: person.profileImage || '',
        status: computedStatus,
        session: safeSession,
        checkInTime: nowTime,
        recognitionMethod,
        recognitionConfidence: match.confidence,
        livenessVerified: Boolean(liveness?.verified),
        deviceLabel: deviceInfo.label || 'Camera',
        updatedAt: created.updatedAt
      };
      emitLiveAttendanceUpdate(activityItem);
      await notifyStudentArrivalPresent({
        studentId: person._id,
        attendanceDate: canonicalDate,
        checkInTime: nowTime,
        status: computedStatus,
        classGrade: person.classGrade,
        section: person.section || 'A',
        attendanceId: created._id
      });

      return res.status(201).json({
        success: true,
        recognized: true,
        alreadyMarked: false,
        marked: true,
        confidence: match.confidence,
        distance: match.distance,
        matchedAngle: match.matchedAngle,
        person: personPayload,
        record: activityItem,
        message: `Attendance marked ${computedStatus} for ${person.name} (${match.confidence}% match)!`
      });
    }

    // Teacher Attendance Path
    const existingTeacher = await TeacherAttendance.findOne({
      teacherId: person._id,
      date: { $gte: startOfDay, $lte: endOfDay },
      ...sessionQuery
    });

    if (existingTeacher) {
      return res.status(200).json({
        success: true,
        recognized: true,
        alreadyMarked: true,
        marked: false,
        confidence: match.confidence,
        person: personPayload,
        record: existingTeacher,
        message: `Verified ${person.name} (${match.confidence}%). Faculty attendance already recorded for ${isoDate} (${safeSession} • ${existingTeacher.status}).`
      });
    }

    const createdTeacher = await TeacherAttendance.create({
      teacherId: person._id,
      date: canonicalDate,
      session: safeSession,
      status: computedStatus,
      checkInTime: nowTime,
      checkOutTime: '03:30 PM',
      recognitionMethod,
      recognitionConfidence: match.confidence,
      livenessVerified: Boolean(liveness?.verified),
      deviceInfo: {
        label: deviceInfo.label || 'Camera',
        deviceId: deviceInfo.deviceId || '',
        facingMode: deviceInfo.facingMode || 'user',
        deviceType: deviceInfo.deviceType || 'Desktop',
        browser: deviceInfo.browser || ''
      },
      markedBy: req.user._id,
      createdBy: req.user._id,
      remarks: `Faculty verified via ${recognitionMethod === 'face_mobile' ? 'Mobile AI Cam' : 'AI Face Cam'} (${match.confidence}%)`,
      auditHistory: [
        {
          action: 'AI Faculty Check-In',
          previousStatus: '',
          newStatus: computedStatus,
          method: recognitionMethod,
          confidence: match.confidence,
          reason: `Matched ${match.matchedAngle} embedding (distance ${match.distance})`,
          changedBy: req.user._id,
          changedByName: req.user.name,
          changedByRole: req.user.role,
          changedAt: new Date()
        }
      ]
    });

    const teacherActivity = {
      _id: createdTeacher._id,
      personType: 'teacher',
      personId: person._id,
      name: person.name,
      code: 'FACULTY',
      subtitle: person.email || 'Faculty Staff',
      profileImage: person.profileImage || '',
      status: computedStatus,
      session: safeSession,
      checkInTime: nowTime,
      recognitionMethod,
      recognitionConfidence: match.confidence,
      livenessVerified: Boolean(liveness?.verified),
      deviceLabel: deviceInfo.label || 'Camera',
      updatedAt: createdTeacher.updatedAt
    };
    emitLiveAttendanceUpdate(teacherActivity);

    res.status(201).json({
      success: true,
      recognized: true,
      alreadyMarked: false,
      marked: true,
      confidence: match.confidence,
      distance: match.distance,
      matchedAngle: match.matchedAngle,
      person: personPayload,
      record: teacherActivity,
      message: `Faculty attendance marked ${computedStatus} for ${person.name} (${match.confidence}% match)!`
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(200).json({
        success: true,
        recognized: true,
        alreadyMarked: true,
        marked: false,
        message: 'Duplicate check-in prevented: attendance already recorded for this date and session.'
      });
    }
    next(err);
  }
};

// @desc    Manual fallback marking (when camera unavailable or override)
// @route   POST /api/face-attendance/manual
// @access  Private (Super Admin / Admin / Principal / Teacher)
export const markManualSingle = async (req, res, next) => {
  try {
    await ensureAttendanceIndexes();
    const {
      personType = 'student',
      personId,
      status = 'Present',
      session = 'Daily',
      localDate,
      remarks = '',
      reason = 'Manual desk verification'
    } = req.body;

    if (!['student', 'teacher'].includes(personType) || !mongoose.Types.ObjectId.isValid(personId)) {
      return res.status(400).json({ success: false, message: 'Valid personType and personId are required.' });
    }
    if (personType === 'teacher' && !ADMIN_ROLES.has(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Only Administration can mark faculty attendance.' });
    }

    const { canonicalDate, startOfDay, endOfDay, isoDate } = getDayWindow(localDate);
    const safeSession = ['Daily', 'Morning', 'Afternoon'].includes(session) ? session : 'Daily';
    const sessionQuery =
      safeSession === 'Daily' ? { $or: [{ session: 'Daily' }, { session: { $exists: false } }] } : { session: safeSession };
    const nowTime = formatDisplayTime(new Date());

    if (personType === 'student') {
      const student = await Student.findById(personId).lean();
      if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });

      const assignedClasses = await getTeacherAssignedClasses(req.user);
      if (assignedClasses && !assignedClasses.includes(student.classGrade)) {
        return res.status(403).json({ success: false, message: 'Student belongs to an unassigned class.' });
      }

      const existing = await Attendance.findOne({
        studentId: personId,
        date: { $gte: startOfDay, $lte: endOfDay },
        ...sessionQuery
      });

      if (existing) {
        const prev = existing.status;
        existing.status = status;
        existing.remarks = remarks || existing.remarks;
        existing.markedBy = req.user._id;
        existing.recognitionMethod = 'manual';
        existing.auditHistory.push({
          action: 'Manual Status Update',
          previousStatus: prev,
          newStatus: status,
          method: 'manual',
          reason,
          changedBy: req.user._id,
          changedByName: req.user.name,
          changedByRole: req.user.role,
          changedAt: new Date()
        });
        await existing.save();

        const payload = {
          _id: existing._id,
          personType: 'student',
          personId: student._id,
          name: student.name,
          code: student.studentId,
          subtitle: `${student.classGrade} - ${student.section}`,
          profileImage: student.profileImage || '',
          status,
          session: safeSession,
          checkInTime: existing.checkInTime || nowTime,
          recognitionMethod: 'manual',
          updatedAt: existing.updatedAt
        };
        emitLiveAttendanceUpdate(payload);
        if (status === 'Present' || status === 'Late') {
          await notifyStudentArrivalPresent({
            studentId: student._id,
            attendanceDate: existing.date || canonicalDate,
            checkInTime: existing.checkInTime || nowTime,
            status,
            classGrade: student.classGrade,
            section: student.section || 'A',
            attendanceId: existing._id
          });
        }
        return res.status(200).json({ success: true, message: `Updated ${student.name} to ${status} (${isoDate}).`, data: payload });
      }

      const created = await Attendance.create({
        studentId: student._id,
        classGrade: student.classGrade,
        section: student.section || 'A',
        date: canonicalDate,
        session: safeSession,
        status,
        checkInTime: status === 'Absent' || status === 'Leave' ? '-' : nowTime,
        recognitionMethod: 'manual',
        markedBy: req.user._id,
        createdBy: req.user._id,
        remarks: remarks || reason,
        auditHistory: [
          {
            action: 'Manual Attendance Marked',
            previousStatus: '',
            newStatus: status,
            method: 'manual',
            reason,
            changedBy: req.user._id,
            changedByName: req.user.name,
            changedByRole: req.user.role,
            changedAt: new Date()
          }
        ]
      });

      const payload = {
        _id: created._id,
        personType: 'student',
        personId: student._id,
        name: student.name,
        code: student.studentId,
        subtitle: `${student.classGrade} - ${student.section}`,
        profileImage: student.profileImage || '',
        status,
        session: safeSession,
        checkInTime: created.checkInTime,
        recognitionMethod: 'manual',
        updatedAt: created.updatedAt
      };
      emitLiveAttendanceUpdate(payload);
      if (status === 'Present' || status === 'Late') {
        await notifyStudentArrivalPresent({
          studentId: student._id,
          attendanceDate: canonicalDate,
          checkInTime: created.checkInTime,
          status,
          classGrade: student.classGrade,
          section: student.section || 'A',
          attendanceId: created._id
        });
      }
      return res.status(201).json({ success: true, message: `Marked ${student.name} ${status} (${isoDate}).`, data: payload });
    }

    // Teacher manual mark
    const teacher = await User.findOne({ _id: personId, role: 'teacher' }).lean();
    if (!teacher) return res.status(404).json({ success: false, message: 'Teacher not found.' });

    const existingT = await TeacherAttendance.findOne({
      teacherId: personId,
      date: { $gte: startOfDay, $lte: endOfDay },
      ...sessionQuery
    });

    if (existingT) {
      const prev = existingT.status;
      existingT.status = status;
      existingT.remarks = remarks || existingT.remarks;
      existingT.markedBy = req.user._id;
      existingT.recognitionMethod = 'manual';
      existingT.auditHistory.push({
        action: 'Manual Faculty Update',
        previousStatus: prev,
        newStatus: status,
        method: 'manual',
        reason,
        changedBy: req.user._id,
        changedByName: req.user.name,
        changedByRole: req.user.role,
        changedAt: new Date()
      });
      await existingT.save();

      const payload = {
        _id: existingT._id,
        personType: 'teacher',
        personId: teacher._id,
        name: teacher.name,
        code: 'FACULTY',
        subtitle: teacher.email,
        profileImage: teacher.profileImage || '',
        status,
        session: safeSession,
        checkInTime: existingT.checkInTime || nowTime,
        recognitionMethod: 'manual',
        updatedAt: existingT.updatedAt
      };
      emitLiveAttendanceUpdate(payload);
      return res.status(200).json({ success: true, message: `Updated ${teacher.name} to ${status}.`, data: payload });
    }

    const createdT = await TeacherAttendance.create({
      teacherId: teacher._id,
      date: canonicalDate,
      session: safeSession,
      status,
      checkInTime: status === 'Absent' || status === 'On Leave' ? '-' : nowTime,
      checkOutTime: '03:30 PM',
      recognitionMethod: 'manual',
      markedBy: req.user._id,
      createdBy: req.user._id,
      remarks: remarks || reason,
      auditHistory: [
        {
          action: 'Manual Faculty Marked',
          previousStatus: '',
          newStatus: status,
          method: 'manual',
          reason,
          changedBy: req.user._id,
          changedByName: req.user.name,
          changedByRole: req.user.role,
          changedAt: new Date()
        }
      ]
    });

    const payload = {
      _id: createdT._id,
      personType: 'teacher',
      personId: teacher._id,
      name: teacher.name,
      code: 'FACULTY',
      subtitle: teacher.email,
      profileImage: teacher.profileImage || '',
      status,
      session: safeSession,
      checkInTime: createdT.checkInTime,
      recognitionMethod: 'manual',
      updatedAt: createdT.updatedAt
    };
    emitLiveAttendanceUpdate(payload);
    res.status(201).json({ success: true, message: `Marked ${teacher.name} ${status}.`, data: payload });
  } catch (err) {
    next(err);
  }
};

// @desc    Get detailed Smart Attendance history & audit logs
// @route   GET /api/face-attendance/history
// @access  Private (Super Admin / Admin / Principal / Teacher)
export const getSmartHistory = async (req, res, next) => {
  try {
    const { localDate, personType = 'student', session = 'all', method = 'all' } = req.query;
    const { startOfDay, endOfDay, isoDate } = getDayWindow(localDate);
    const assignedClasses = await getTeacherAssignedClasses(req.user);

    if (personType === 'teacher' && !ADMIN_ROLES.has(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Teacher attendance logs are restricted to Administration.' });
    }

    const query = {
      date: { $gte: startOfDay, $lte: endOfDay }
    };
    if (session !== 'all') {
      query.$or = session === 'Daily' ? [{ session: 'Daily' }, { session: { $exists: false } }] : [{ session }];
    }
    if (method !== 'all') {
      query.recognitionMethod = method;
    }

    if (personType === 'teacher') {
      const logs = await TeacherAttendance.find(query)
        .populate('teacherId', 'name email profileImage')
        .populate('markedBy', 'name role')
        .sort({ updatedAt: -1 })
        .lean();

      return res.status(200).json({
        success: true,
        date: isoDate,
        data: logs.map((l) => ({
          _id: l._id,
          personType: 'teacher',
          personId: l.teacherId?._id || l.teacherId,
          name: l.teacherId?.name || 'Faculty',
          code: 'FACULTY',
          subtitle: l.teacherId?.email || '',
          status: l.status,
          session: l.session || 'Daily',
          checkInTime: l.checkInTime || '-',
          recognitionMethod: l.recognitionMethod || 'manual',
          recognitionConfidence: l.recognitionConfidence ?? null,
          livenessVerified: Boolean(l.livenessVerified),
          deviceInfo: l.deviceInfo || {},
          markedByName: l.markedBy?.name || 'System',
          remarks: l.remarks || '',
          auditHistory: l.auditHistory || [],
          updatedAt: l.updatedAt
        }))
      });
    }

    if (assignedClasses) {
      query.classGrade = { $in: assignedClasses };
    }

    const logs = await Attendance.find(query)
      .populate('studentId', 'name studentId classGrade section rollNumber profileImage')
      .populate('markedBy', 'name role')
      .sort({ updatedAt: -1 })
      .lean();

    res.status(200).json({
      success: true,
      date: isoDate,
      data: logs
        .filter((l) => !l.isWeekend && l.status !== 'Weekend')
        .map((l) => ({
          _id: l._id,
          personType: 'student',
          personId: l.studentId?._id || l.studentId,
          name: l.studentId?.name || 'Student',
          code: l.studentId?.studentId || '',
          subtitle: `${l.classGrade} - ${l.section}${l.studentId?.rollNumber ? ` • Roll #${l.studentId.rollNumber}` : ''}`,
          status: l.status,
          session: l.session || 'Daily',
          checkInTime: l.checkInTime || '-',
          recognitionMethod: l.recognitionMethod || 'manual',
          recognitionConfidence: l.recognitionConfidence ?? null,
          livenessVerified: Boolean(l.livenessVerified),
          deviceInfo: l.deviceInfo || {},
          markedByName: l.markedBy?.name || 'System',
          remarks: l.remarks || '',
          auditHistory: l.auditHistory || [],
          updatedAt: l.updatedAt
        }))
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Edit attendance record with mandatory audit trail entry (Admin / Super Admin)
// @route   PUT /api/face-attendance/audit/:personType/:recordId
// @access  Private (Super Admin / Admin / Principal)
export const auditEditAttendance = async (req, res, next) => {
  try {
    const { personType, recordId } = req.params;
    const { status, remarks = '', reason } = req.body;

    if (!reason || String(reason).trim().length < 3) {
      return res.status(400).json({ success: false, message: 'Audit reason (at least 3 characters) is required when editing attendance.' });
    }
    if (!mongoose.Types.ObjectId.isValid(recordId)) {
      return res.status(400).json({ success: false, message: 'Invalid attendance record ID.' });
    }

    const Model = personType === 'teacher' ? TeacherAttendance : Attendance;
    const record = await Model.findById(recordId);
    if (!record) {
      return res.status(404).json({ success: false, message: 'Attendance record not found.' });
    }

    const prevStatus = record.status;
    record.status = status || record.status;
    if (remarks !== undefined) record.remarks = remarks;
    record.markedBy = req.user._id;
    record.auditHistory.push({
      action: 'Admin Audit Override',
      previousStatus: prevStatus,
      newStatus: record.status,
      method: 'manual',
      reason: String(reason).trim(),
      changedBy: req.user._id,
      changedByName: req.user.name,
      changedByRole: req.user.role,
      changedAt: new Date()
    });

    await record.save();
    emitLiveAttendanceUpdate({ _id: record._id, personType, status: record.status, updatedAt: record.updatedAt });

    res.status(200).json({
      success: true,
      message: 'Attendance updated cleanly with full audit log entry.',
      data: record
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get / Update Smart Camera & Biometric Policy Settings
// @route   GET/PUT /api/face-attendance/settings
// @access  Private
export const getCameraSettings = async (req, res, next) => {
  try {
    const config = await getOrCreateCameraConfig();
    res.status(200).json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
};

export const updateCameraSettings = async (req, res, next) => {
  try {
    const {
      minConfidenceThreshold,
      requireLiveness,
      allowMobileCamera,
      allowKioskAutoMark,
      lateThresholdTime,
      defaultSession,
      retentionDays,
      registeredCameras
    } = req.body;

    const update = {
      updatedBy: req.user._id
    };
    if (minConfidenceThreshold !== undefined) {
      update.minConfidenceThreshold = Math.min(Math.max(Number(minConfidenceThreshold), 60), 95);
    }
    if (requireLiveness !== undefined) update.requireLiveness = Boolean(requireLiveness);
    if (allowMobileCamera !== undefined) update.allowMobileCamera = Boolean(allowMobileCamera);
    if (allowKioskAutoMark !== undefined) update.allowKioskAutoMark = Boolean(allowKioskAutoMark);
    if (lateThresholdTime) update.lateThresholdTime = String(lateThresholdTime).trim();
    if (['Daily', 'Morning', 'Afternoon'].includes(defaultSession)) update.defaultSession = defaultSession;
    if (retentionDays !== undefined) update.retentionDays = Math.min(Math.max(Number(retentionDays), 30), 1825);
    if (Array.isArray(registeredCameras)) update.registeredCameras = registeredCameras;

    const updated = await CameraDeviceConfig.findOneAndUpdate(
      { singletonKey: 'default' },
      { $set: update },
      { upsert: true, new: true }
    );

    res.status(200).json({
      success: true,
      message: 'Camera and biometric policy settings saved.',
      data: updated
    });
  } catch (err) {
    next(err);
  }
};
