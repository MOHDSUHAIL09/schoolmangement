import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../server.js';
import User from '../models/User.js';
import Student from '../models/Student.js';
import { generateToken } from '../utils/generateToken.js';
import './setup.js';

describe('Father / Parent Live Notifications API Tests', () => {
  let teacherToken;
  let adminToken;
  let parentToken;
  let otherParentToken;
  let studentToken;
  let parentUser;
  let studentDoc;
  let createdExamId;

  beforeAll(async () => {
    const admin = await User.create({
      name: 'Admin NotifTester',
      email: 'admin.notiftest@schoolsphere.com',
      password: 'password123',
      role: 'super_admin'
    });
    adminToken = generateToken(admin);

    const teacher = await User.create({
      name: 'Teacher NotifTester',
      email: 'teacher.notiftest@schoolsphere.com',
      password: 'password123',
      role: 'teacher'
    });
    teacherToken = generateToken(teacher);

    parentUser = await User.create({
      name: 'Father Vikram Test',
      email: 'father.notiftest@schoolsphere.com',
      password: 'password123',
      role: 'parent',
      phone: '+919876543210'
    });
    parentToken = generateToken(parentUser);

    const otherParent = await User.create({
      name: 'Other Parent Test',
      email: 'otherparent.notiftest@schoolsphere.com',
      password: 'password123',
      role: 'parent'
    });
    otherParentToken = generateToken(otherParent);

    const studentUser = await User.create({
      name: 'Child Aarav Test',
      email: 'child.notiftest@schoolsphere.com',
      password: 'password123',
      role: 'student'
    });
    studentToken = generateToken(studentUser);

    studentDoc = await Student.create({
      userId: studentUser._id,
      studentId: 'STU-NOTIF-001',
      admissionNumber: 'ADM-NOTIF-001',
      rollNumber: '11',
      firstName: 'Child',
      lastName: 'Aarav',
      name: 'Child Aarav Test',
      dateOfBirth: '2012-04-12',
      gender: 'Male',
      email: 'child.notiftest@schoolsphere.com',
      classGrade: 'Class 8',
      section: 'A',
      parentIds: [parentUser._id]
    });
  });

  it('should notify father when child reaches school and is marked Present', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);

    const bulkRes = await request(app)
      .post('/api/attendance/bulk')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        classGrade: 'Class 8',
        section: 'A',
        date: todayIso,
        records: [
          {
            studentId: studentDoc._id,
            status: 'Present',
            checkInTime: '08:25 AM'
          }
        ]
      });

    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.success).toBe(true);

    const notifRes = await request(app)
      .get('/api/parent-notifications?category=arrival_present')
      .set('Authorization', `Bearer ${parentToken}`);

    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(notifRes.body.data[0].category).toBe('arrival_present');
    expect(notifRes.body.data[0].title).toMatch(/Reached School|Present/i);
    expect(notifRes.body.data[0].message).toContain('08:25 AM');
  });

  it('should notify father when child leaves school (Check-Out)', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);

    const checkoutRes = await request(app)
      .post('/api/attendance/checkout')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        studentId: studentDoc._id,
        date: todayIso,
        checkOutTime: '02:35 PM'
      });

    expect(checkoutRes.status).toBe(200);
    expect(checkoutRes.body.success).toBe(true);
    expect(checkoutRes.body.data.checkOutTime).toBe('02:35 PM');

    const notifRes = await request(app)
      .get('/api/parent-notifications?category=school_exit')
      .set('Authorization', `Bearer ${parentToken}`);

    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.length).toBe(1);
    expect(notifRes.body.data[0].category).toBe('school_exit');
    expect(notifRes.body.data[0].message).toContain('02:35 PM');
  });

  it('should notify father when an exam is scheduled for the child class', async () => {
    const startDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const endDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();

    const examRes = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        title: 'Mid-Term Mathematics Exam',
        classGrade: 'Class 8',
        section: 'A',
        subject: 'Mathematics',
        examType: 'Mid-Term',
        startDate,
        endDate,
        totalMarks: 100,
        passingMarks: 40
      });

    expect(examRes.status).toBe(201);
    createdExamId = examRes.body.data._id;

    const notifRes = await request(app)
      .get('/api/parent-notifications?category=exam_notice')
      .set('Authorization', `Bearer ${parentToken}`);

    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(notifRes.body.data[0].title).toContain('Mid-Term Mathematics Exam');
  });

  it('should notify father when child exam result is published', async () => {
    const marksRes = await request(app)
      .post(`/api/exams/${createdExamId}/marks`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        marksEntries: [
          {
            studentId: studentDoc._id,
            marksObtained: 92,
            teacherRemarks: 'Excellent problem solving'
          }
        ]
      });

    expect(marksRes.status).toBe(200);

    const notifRes = await request(app)
      .get('/api/parent-notifications?category=result_notice')
      .set('Authorization', `Bearer ${parentToken}`);

    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.length).toBe(1);
    expect(notifRes.body.data[0].category).toBe('result_notice');
    expect(notifRes.body.data[0].message).toContain('92/100');
    expect(notifRes.body.data[0].message).toContain('92%');
  });

  it('should notify father before child fee due date arrives', async () => {
    const upcomingDue = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

    const feeRes = await request(app)
      .post('/api/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: studentDoc._id,
        classGrade: 'Class 8',
        month: 'December 2026',
        tuition: 1500,
        paidAmount: 0,
        dueDate: upcomingDue
      });

    expect(feeRes.status).toBe(201);

    const notifRes = await request(app)
      .get('/api/parent-notifications?category=fee_due_notice')
      .set('Authorization', `Bearer ${parentToken}`);

    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(notifRes.body.data[0].category).toBe('fee_due_notice');
    expect(notifRes.body.data[0].message).toContain('1500');
  });

  it('should enforce RBAC isolation and support marking notifications read', async () => {
    // Non-parent blocked
    const studentTry = await request(app)
      .get('/api/parent-notifications')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentTry.status).toBe(403);

    // Other parent sees zero notifications for Aarav
    const otherRes = await request(app)
      .get('/api/parent-notifications')
      .set('Authorization', `Bearer ${otherParentToken}`);
    expect(otherRes.status).toBe(200);
    expect(otherRes.body.data.length).toBe(0);

    // Parent can mark individual and all notifications read
    const allBefore = await request(app)
      .get('/api/parent-notifications')
      .set('Authorization', `Bearer ${parentToken}`);
    expect(allBefore.body.unreadCount).toBe(5);

    const firstId = allBefore.body.data[0]._id;
    const singleRead = await request(app)
      .put(`/api/parent-notifications/${firstId}/read`)
      .set('Authorization', `Bearer ${parentToken}`);
    expect(singleRead.status).toBe(200);
    expect(singleRead.body.unreadCount).toBe(4);

    const allRead = await request(app)
      .put('/api/parent-notifications/read-all')
      .set('Authorization', `Bearer ${parentToken}`);
    expect(allRead.status).toBe(200);
    expect(allRead.body.unreadCount).toBe(0);
  });
});
