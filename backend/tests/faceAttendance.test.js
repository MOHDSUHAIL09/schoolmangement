import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../server.js';
import User from '../models/User.js';
import Student from '../models/Student.js';
import Attendance from '../models/Attendance.js';
import TeacherAttendance from '../models/TeacherAttendance.js';
import FaceProfile from '../models/FaceProfile.js';
import {
  encryptEmbeddings,
  decryptEmbeddings,
  isValidDescriptor,
  findBestFaceMatch
} from '../utils/biometricCrypto.js';
import { createTestUsers } from './setup.js';

// Deterministic normalized 128-D feature generator (unit-length style vectors matching ResNet-34 scale)
const makeDescriptor = (seed, noise = 0) => {
  const vec = [];
  for (let i = 0; i < 128; i += 1) {
    const base = Math.sin((seed + 1) * (i + 1) * 0.37) * 0.12;
    const jitter = noise ? Math.cos((i + 3) * (seed + 2)) * noise : 0;
    vec.push(Number((base + jitter).toFixed(6)));
  }
  return vec;
};

describe('AI Face Recognition Attendance System Tests', () => {
  let users;
  let studentA;
  let studentB;
  let createdStudentRecordId;
  const studentAVec = makeDescriptor(1);
  const studentBVec = makeDescriptor(7);
  const teacherVec = makeDescriptor(15);
  const unknownVec = makeDescriptor(42);
  const localToday = '2026-11-30';

  beforeAll(async () => {
    users = await createTestUsers();

    studentA = await Student.create({
      studentId: 'STU-FACE-001',
      admissionNumber: 'ADM-FACE-001',
      rollNumber: '01',
      name: 'Aarav Biometric',
      dateOfBirth: new Date('2011-05-14'),
      classGrade: 'Class 8',
      section: 'A'
    });

    studentB = await Student.create({
      studentId: 'STU-FACE-002',
      admissionNumber: 'ADM-FACE-002',
      rollNumber: '02',
      name: 'Zara Biometric',
      dateOfBirth: new Date('2011-08-21'),
      classGrade: 'Class 8',
      section: 'B'
    });
  });

  describe('Biometric Crypto & Vector Matching Engine', () => {
    it('encrypts & decrypts 128-D descriptors with AES-256-GCM and rejects tampering', () => {
      const encrypted = encryptEmbeddings({ embeddings: [studentAVec], captureAngles: ['Center'] });
      expect(encrypted.ciphertext).toBeTypeOf('string');
      expect(encrypted.iv).toBeTypeOf('string');
      expect(encrypted.authTag).toBeTypeOf('string');
      expect(encrypted.ciphertext).not.toContain(String(studentAVec[0]));

      const decrypted = decryptEmbeddings(encrypted);
      expect(decrypted.embeddings).toHaveLength(1);
      expect(decrypted.embeddings[0]).toEqual(studentAVec);

      const tampered = { ...encrypted, authTag: Buffer.from('0000000000000000').toString('base64') };
      expect(() => decryptEmbeddings(tampered)).toThrow();
    });

    it('validates 128-D descriptor structure and rejects malformed inputs', () => {
      expect(isValidDescriptor(studentAVec)).toBe(true);
      expect(isValidDescriptor(studentAVec.slice(0, 127))).toBe(false);
      expect(isValidDescriptor([...studentAVec.slice(0, 127), Number.NaN])).toBe(false);
      expect(isValidDescriptor([...studentAVec.slice(0, 127), 99])).toBe(false);
    });

    it('matches genuine face accurately, rejects strangers, and rejects near-tie ambiguity', () => {
      const profiles = [
        { profileId: 'p1', embeddings: [studentAVec], captureAngles: ['Center'] },
        { profileId: 'p2', embeddings: [studentBVec], captureAngles: ['Center'] }
      ];

      const genuineProbe = makeDescriptor(1, 0.015);
      const match = findBestFaceMatch(genuineProbe, profiles, 72);
      expect(match.matched).toBe(true);
      expect(match.profile.profileId).toBe('p1');
      expect(match.confidence).toBeGreaterThan(80);

      const strangerMatch = findBestFaceMatch(unknownVec, profiles, 72);
      expect(strangerMatch.matched).toBe(false);
      expect(strangerMatch.reason).toBe('BELOW_THRESHOLD');

      // Ambiguous pair ~0.38 distance from probe with minimal margin
      const v1 = new Array(128).fill(0);
      const v2 = new Array(128).fill(0);
      const probe = new Array(128).fill(0);
      v1[0] = 0.37;
      v2[0] = -0.39;
      v1[1] = 0.5;
      v2[1] = 0.5;
      probe[1] = 0.5;
      const ambig = findBestFaceMatch(
        probe,
        [
          { profileId: 'a1', embeddings: [v1], captureAngles: ['Center'] },
          { profileId: 'a2', embeddings: [v2], captureAngles: ['Center'] }
        ],
        70
      );
      expect(ambig.matched).toBe(false);
      expect(ambig.reason).toBe('AMBIGUOUS_MATCH');
    });
  });

  describe('Biometric Consent Enrollment & Privacy Isolation', () => {
    it('requires explicit consent before storing face embeddings', async () => {
      const res = await request(app)
        .post('/api/face-attendance/enroll')
        .set('Authorization', `Bearer ${users.admin.token}`)
        .send({
          personType: 'student',
          personId: studentA._id,
          embeddings: [studentAVec],
          consentGranted: false
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('blocks teacher, student, and parent from enrolling biometrics (403)', async () => {
      for (const token of [users.teacher.token, users.student.token, users.parent.token]) {
        const res = await request(app)
          .post('/api/face-attendance/enroll')
          .set('Authorization', `Bearer ${token}`)
          .send({
            personType: 'student',
            personId: studentA._id,
            embeddings: [studentAVec],
            consentGranted: true
          });
        expect(res.status).toBe(403);
      }
    });

    it('enrolls student & teacher with encryption and never leaks biometric data over API', async () => {
      const resStudent = await request(app)
        .post('/api/face-attendance/enroll')
        .set('Authorization', `Bearer ${users.admin.token}`)
        .send({
          personType: 'student',
          personId: studentA._id,
          embeddings: [studentAVec, makeDescriptor(1, 0.01)],
          captureAngles: ['Center', 'Slight Left'],
          qualityMetrics: { avgBrightness: 145, avgDetectionScore: 0.94, livenessVerified: true },
          consentGranted: true,
          retentionDays: 365
        });

      expect(resStudent.status).toBe(200);
      expect(resStudent.body.success).toBe(true);
      expect(resStudent.body.data.embeddingCount).toBe(2);

      const resTeacher = await request(app)
        .post('/api/face-attendance/enroll')
        .set('Authorization', `Bearer ${users.principal.token}`)
        .send({
          personType: 'teacher',
          personId: users.teacher.user._id,
          embeddings: [teacherVec],
          captureAngles: ['Center'],
          consentGranted: true,
          retentionDays: 180
        });

      expect(resTeacher.status).toBe(200);

      // Verify stored document has encrypted payload & strips on toJSON()
      const storedDoc = await FaceProfile.findOne({ studentId: studentA._id });
      expect(storedDoc.encryptedBiometrics.ciphertext).toBeDefined();
      expect(storedDoc.toJSON().encryptedBiometrics).toBeUndefined();

      // Verify GET /profiles never exposes ciphertext or embeddings
      const rosterRes = await request(app)
        .get('/api/face-attendance/profiles')
        .set('Authorization', `Bearer ${users.admin.token}`);

      expect(rosterRes.status).toBe(200);
      const serialized = JSON.stringify(rosterRes.body);
      expect(serialized).not.toContain('encryptedBiometrics');
      expect(serialized).not.toContain('ciphertext');
      expect(serialized).not.toContain('authTag');
    });
  });

  describe('Live Recognition, Anti-Spoofing, Duplicate Guard & Role Security', () => {
    it('blocks student and parent from recognition and manual APIs', async () => {
      for (const token of [users.student.token, users.parent.token]) {
        const recRes = await request(app)
          .post('/api/face-attendance/recognize')
          .set('Authorization', `Bearer ${token}`)
          .send({ descriptor: studentAVec, liveness: { verified: true, brightness: 130 } });
        expect(recRes.status).toBe(403);

        const manRes = await request(app)
          .post('/api/face-attendance/manual')
          .set('Authorization', `Bearer ${token}`)
          .send({ personType: 'student', personId: studentA._id, status: 'Present' });
        expect(manRes.status).toBe(403);
      }
    });

    it('rejects poor lighting and failed liveness anti-spoofing checks', async () => {
      const darkRes = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({
          descriptor: studentAVec,
          localDate: localToday,
          liveness: { verified: true, brightness: 20 }
        });
      expect(darkRes.status).toBe(200);
      expect(darkRes.body.recognized).toBe(false);
      expect(darkRes.body.code).toBe('POOR_LIGHTING');

      const spoofRes = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({
          descriptor: studentAVec,
          localDate: localToday,
          liveness: { verified: false, brightness: 130 }
        });
      expect(spoofRes.status).toBe(200);
      expect(spoofRes.body.recognized).toBe(false);
      expect(spoofRes.body.code).toBe('LIVENESS_FAILED');
    });

    it('rejects unknown faces without marking attendance', async () => {
      const res = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({
          descriptor: unknownVec,
          localDate: localToday,
          liveness: { verified: true, brightness: 135 }
        });

      expect(res.status).toBe(200);
      expect(res.body.recognized).toBe(false);
      expect(res.body.code).toBe('BELOW_THRESHOLD');
    });

    it('marks student attendance via face verification and prevents same-day/session duplicates', async () => {
      const probe = makeDescriptor(1, 0.012);
      const first = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({
          descriptor: probe,
          targetType: 'student',
          session: 'Daily',
          mode: 'face_ai',
          localDate: localToday,
          liveness: { verified: true, blinkDetected: true, motionScore: 8, brightness: 140 },
          deviceInfo: { label: 'USB Logi Webcam', facingMode: 'user', deviceType: 'Desktop' }
        });

      expect(first.status).toBe(201);
      expect(first.body.recognized).toBe(true);
      expect(first.body.marked).toBe(true);
      expect(first.body.confidence).toBeGreaterThan(80);
      expect(first.body.person.name).toBe('Aarav Biometric');
      createdStudentRecordId = first.body.record._id;

      // Second scan on same date & Daily session must block duplicate
      const second = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({
          descriptor: probe,
          targetType: 'student',
          session: 'Daily',
          localDate: localToday,
          liveness: { verified: true, brightness: 140 }
        });

      expect(second.status).toBe(200);
      expect(second.body.recognized).toBe(true);
      expect(second.body.alreadyMarked).toBe(true);
      expect(second.body.marked).toBe(false);

      // Morning session scan on same date is allowed cleanly
      const morning = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({
          descriptor: probe,
          targetType: 'student',
          session: 'Morning',
          localDate: localToday,
          liveness: { verified: true, brightness: 140 }
        });
      expect(morning.status).toBe(201);
      expect(morning.body.marked).toBe(true);
    });

    it('marks teacher attendance via Admin kiosk and blocks duplicate faculty check-ins', async () => {
      const first = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.admin.token}`)
        .send({
          descriptor: teacherVec,
          targetType: 'teacher',
          session: 'Daily',
          mode: 'face_mobile',
          localDate: localToday,
          liveness: { verified: true, brightness: 142 },
          deviceInfo: { label: 'Android Front Cam', facingMode: 'user', deviceType: 'Mobile' }
        });

      expect(first.status).toBe(201);
      expect(first.body.person.personType).toBe('teacher');
      expect(first.body.record.recognitionMethod).toBe('face_mobile');

      const duplicate = await request(app)
        .post('/api/face-attendance/recognize')
        .set('Authorization', `Bearer ${users.admin.token}`)
        .send({
          descriptor: teacherVec,
          targetType: 'teacher',
          session: 'Daily',
          localDate: localToday,
          liveness: { verified: true, brightness: 142 }
        });

      expect(duplicate.status).toBe(200);
      expect(duplicate.body.alreadyMarked).toBe(true);
    });
  });

  describe('Manual Fallback, Audit Trail & Policy Settings', () => {
    it('supports manual desk attendance fallback when camera is unavailable', async () => {
      const manualRes = await request(app)
        .post('/api/face-attendance/manual')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({
          personType: 'student',
          personId: studentB._id,
          status: 'Late',
          session: 'Daily',
          localDate: localToday,
          remarks: 'Camera offline — bus arrived late'
        });

      expect(manualRes.status).toBe(201);
      expect(manualRes.body.data.status).toBe('Late');
      expect(manualRes.body.data.recognitionMethod).toBe('manual');

      const record = await Attendance.findById(manualRes.body.data._id);
      expect(record.auditHistory.length).toBeGreaterThanOrEqual(1);
    });

    it('enforces mandatory audit reason and appends audit trail on Admin edit', async () => {
      const noReason = await request(app)
        .put(`/api/face-attendance/audit/student/${createdStudentRecordId}`)
        .set('Authorization', `Bearer ${users.admin.token}`)
        .send({ status: 'Late', reason: 'hi' });
      expect(noReason.status).toBe(400);

      const teacherBlocked = await request(app)
        .put(`/api/face-attendance/audit/student/${createdStudentRecordId}`)
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({ status: 'Late', reason: 'Teacher override attempt' });
      expect(teacherBlocked.status).toBe(403);

      const validEdit = await request(app)
        .put(`/api/face-attendance/audit/student/${createdStudentRecordId}`)
        .set('Authorization', `Bearer ${users.admin.token}`)
        .send({ status: 'Late', remarks: 'Verified late arrival at gate', reason: 'Adjusted per gate log' });

      expect(validEdit.status).toBe(200);
      expect(validEdit.body.data.status).toBe('Late');
      const history = validEdit.body.data.auditHistory;
      expect(history[history.length - 1].action).toBe('Admin Audit Override');
      expect(history[history.length - 1].reason).toBe('Adjusted per gate log');
    });

    it('updates camera policy settings and deletes biometric profile permanently', async () => {
      const denied = await request(app)
        .put('/api/face-attendance/settings')
        .set('Authorization', `Bearer ${users.teacher.token}`)
        .send({ minConfidenceThreshold: 80 });
      expect(denied.status).toBe(403);

      const settingsRes = await request(app)
        .put('/api/face-attendance/settings')
        .set('Authorization', `Bearer ${users.admin.token}`)
        .send({ minConfidenceThreshold: 76, requireLiveness: true, retentionDays: 180 });
      expect(settingsRes.status).toBe(200);
      expect(settingsRes.body.data.minConfidenceThreshold).toBe(76);
      expect(settingsRes.body.data.retentionDays).toBe(180);

      // Dashboard KPI check
      const dashRes = await request(app)
        .get(`/api/face-attendance/dashboard?localDate=${localToday}`)
        .set('Authorization', `Bearer ${users.admin.token}`);
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.data.stats.totalStudents).toBeGreaterThanOrEqual(2);
      expect(dashRes.body.data.stats.teachersPresent).toBeGreaterThanOrEqual(1);

      // Biometric deletion & right-to-be-forgotten verification
      const delRes = await request(app)
        .delete(`/api/face-attendance/profiles/student/${studentA._id}`)
        .set('Authorization', `Bearer ${users.admin.token}`);
      expect(delRes.status).toBe(200);

      const delTeacherRes = await request(app)
        .delete(`/api/face-attendance/profiles/teacher/${users.teacher.user._id}`)
        .set('Authorization', `Bearer ${users.admin.token}`);
      expect(delTeacherRes.status).toBe(200);

      const dbCheck = await FaceProfile.findOne({ studentId: studentA._id });
      expect(dbCheck).toBeNull();
    });
  });
});
