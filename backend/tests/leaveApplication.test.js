import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../server.js';
import User from '../models/User.js';
import Student from '../models/Student.js';
import { generateToken } from '../utils/generateToken.js';
import './setup.js';

describe('Student Apply for Leave API Tests', () => {
  let studentToken;
  let otherStudentToken;
  let teacherToken;
  let parentToken;
  let studentUser;
  let otherStudentUser;
  let parentUser;
  let createdLeaveId;

  beforeAll(async () => {
    parentUser = await User.create({
      name: 'Vikram LeaveParent',
      email: 'parent.leavetest@schoolsphere.com',
      password: 'password123',
      role: 'parent'
    });
    parentToken = generateToken(parentUser);

    studentUser = await User.create({
      name: 'Aarav LeaveStudent',
      email: 'student.leavetest@schoolsphere.com',
      password: 'password123',
      role: 'student'
    });
    studentToken = generateToken(studentUser);

    otherStudentUser = await User.create({
      name: 'Rohan OtherStudent',
      email: 'other.leavetest@schoolsphere.com',
      password: 'password123',
      role: 'student'
    });
    otherStudentToken = generateToken(otherStudentUser);

    const teacherUser = await User.create({
      name: 'Teacher LeaveReviewer',
      email: 'teacher.leavetest@schoolsphere.com',
      password: 'password123',
      role: 'teacher'
    });
    teacherToken = generateToken(teacherUser);

    await Student.create({
      userId: studentUser._id,
      studentId: 'STU-LEAVE-001',
      admissionNumber: 'ADM-LEAVE-001',
      rollNumber: '101',
      firstName: 'Aarav',
      lastName: 'LeaveStudent',
      name: 'Aarav LeaveStudent',
      dateOfBirth: '2011-03-14',
      gender: 'Male',
      email: 'student.leavetest@schoolsphere.com',
      classGrade: 'Class 8',
      section: 'A',
      parentIds: [parentUser._id]
    });

    await Student.create({
      userId: otherStudentUser._id,
      studentId: 'STU-LEAVE-002',
      admissionNumber: 'ADM-LEAVE-002',
      rollNumber: '102',
      firstName: 'Rohan',
      lastName: 'OtherStudent',
      name: 'Rohan OtherStudent',
      dateOfBirth: '2011-05-20',
      gender: 'Male',
      email: 'other.leavetest@schoolsphere.com',
      classGrade: 'Class 9',
      section: 'B'
    });
  });

  it('should auto-fill student info including class, section, and parent name', async () => {
    const res = await request(app)
      .get('/api/leave-applications/student-info')
      .set('Authorization', `Bearer ${studentToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.studentName).toBe('Aarav LeaveStudent');
    expect(res.body.data.classGrade).toBe('Class 8');
    expect(res.body.data.section).toBe('A');
    expect(res.body.data.parentName).toBe('Vikram LeaveParent');
  });

  it('should allow a student to submit a leave application and auto-calculate total days', async () => {
    const res = await request(app)
      .post('/api/leave-applications')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        leaveType: 'Sick Leave',
        fromDate: '2026-12-05',
        toDate: '2026-12-07',
        subject: 'Fever and Doctor Rest',
        description: 'Respected Sir/Madam, I am suffering from high fever and need 3 days rest.',
        parentName: 'Vikram LeaveParent',
        documentUrl: '/uploads/medical-note-123.pdf',
        documentName: 'medical-note.pdf'
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toBe('Your leave application has been submitted successfully.');
    expect(res.body.data.studentName).toBe('Aarav LeaveStudent');
    expect(res.body.data.classGrade).toBe('Class 8');
    expect(res.body.data.section).toBe('A');
    expect(res.body.data.totalDays).toBe(3);
    expect(res.body.data.status).toBe('Pending');
    expect(res.body.data.documentUrl).toBe('/uploads/medical-note-123.pdf');

    createdLeaveId = res.body.data._id;
  });

  it('should reject leave application when Leave To Date is earlier than Leave From Date', async () => {
    const res = await request(app)
      .post('/api/leave-applications')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        leaveType: 'Personal Leave',
        fromDate: '2026-12-10',
        toDate: '2026-12-08',
        subject: 'Invalid date range',
        description: 'Testing date validation',
        parentName: 'Vikram LeaveParent'
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/earlier/i);
  });

  it('should reject leave application with missing required fields or invalid leaveType', async () => {
    const res = await request(app)
      .post('/api/leave-applications')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        leaveType: 'Vacation',
        fromDate: '2026-12-10',
        toDate: '2026-12-10',
        subject: '',
        description: '',
        parentName: ''
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('should enforce RBAC: non-students cannot submit student leave applications', async () => {
    const teacherRes = await request(app)
      .post('/api/leave-applications')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        leaveType: 'Sick Leave',
        fromDate: '2026-12-05',
        toDate: '2026-12-05',
        subject: 'Test',
        description: 'Test',
        parentName: 'Test'
      });
    expect(teacherRes.status).toBe(403);

    const parentRes = await request(app)
      .post('/api/leave-applications')
      .set('Authorization', `Bearer ${parentToken}`)
      .send({
        leaveType: 'Sick Leave',
        fromDate: '2026-12-05',
        toDate: '2026-12-05',
        subject: 'Test',
        description: 'Test',
        parentName: 'Test'
      });
    expect(parentRes.status).toBe(403);
  });

  it('should isolate submitted leave applications so another student cannot see them', async () => {
    const res = await request(app)
      .get('/api/leave-applications')
      .set('Authorization', `Bearer ${otherStudentToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBe(0);
  });

  it('should prevent students from self-approving and allow teacher to approve/reject so student sees updated status', async () => {
    const selfApprove = await request(app)
      .put(`/api/leave-applications/${createdLeaveId}/status`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ status: 'Approved' });
    expect(selfApprove.status).toBe(403);

    const teacherApprove = await request(app)
      .put(`/api/leave-applications/${createdLeaveId}/status`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ status: 'Approved', remarks: 'Get well soon.' });

    expect(teacherApprove.status).toBe(200);
    expect(teacherApprove.body.data.status).toBe('Approved');

    const studentList = await request(app)
      .get('/api/leave-applications')
      .set('Authorization', `Bearer ${studentToken}`);

    expect(studentList.status).toBe(200);
    expect(studentList.body.data.length).toBe(1);
    expect(studentList.body.data[0].status).toBe('Approved');
    expect(studentList.body.data[0].remarks).toBe('Get well soon.');
  });
});
