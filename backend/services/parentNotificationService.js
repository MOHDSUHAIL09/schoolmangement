import ParentNotification from '../models/ParentNotification.js';
import Student from '../models/Student.js';
import Exam from '../models/Exam.js';
import Fee from '../models/Fee.js';
import { getIO } from '../config/socket.js';
import { logger } from '../utils/logger.js';

const formatShortDate = (dt) => {
  if (!dt) return '';
  try {
    return new Date(dt).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  } catch {
    return String(dt);
  }
};

const formatDisplayTime = (dt = new Date()) =>
  new Date(dt).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

const getDayKey = (dt = new Date()) => {
  const d = new Date(dt);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const emitToParent = (parentId, notificationDoc) => {
  try {
    const io = getIO();
    if (io && parentId) {
      io.to(`user:${parentId.toString()}`).emit('parent_notification', notificationDoc);
    }
  } catch {
    // Socket.io not initialized during unit tests
  }
};

/**
 * Create a notification for all parents linked to a student.
 * When `referenceKey` is provided, insertion is idempotent per parent.
 */
export const notifyParentsForStudent = async ({
  student,
  studentId,
  category,
  title,
  message,
  eventTime = '',
  dueDate = null,
  referenceKey = '',
  metadata = {},
  forceUpdate = false
}) => {
  try {
    let studentDoc = student;
    if (!studentDoc || !Array.isArray(studentDoc.parentIds) || studentDoc.parentIds.length === 0) {
      const targetId = student?._id || studentId;
      if (!targetId) return [];
      studentDoc = await Student.findById(targetId).populate('parentIds', 'name email phone');
    }

    if (!studentDoc || !Array.isArray(studentDoc.parentIds) || studentDoc.parentIds.length === 0) {
      return [];
    }

    const createdDocs = [];
    const studentName =
      studentDoc.name || `${studentDoc.firstName || ''} ${studentDoc.lastName || ''}`.trim() || 'Student';

    for (const parentRef of studentDoc.parentIds) {
      const parentId = parentRef?._id || parentRef;
      if (!parentId) continue;

      if (referenceKey) {
        const existing = await ParentNotification.findOne({ parentId, referenceKey });
        if (existing) {
          if (forceUpdate) {
            existing.title = title;
            existing.message = message;
            existing.eventTime = eventTime;
            existing.dueDate = dueDate;
            existing.metadata = metadata;
            existing.isRead = false;
            existing.readAt = null;
            await existing.save();
            emitToParent(parentId, existing);
            createdDocs.push(existing);
          }
          continue;
        }
      }

      const doc = await ParentNotification.create({
        parentId,
        studentId: studentDoc._id,
        studentName,
        classGrade: studentDoc.classGrade || '',
        section: studentDoc.section || '',
        category,
        title,
        message,
        eventTime,
        dueDate,
        referenceKey,
        metadata
      });

      emitToParent(parentId, doc);
      createdDocs.push(doc);
    }

    return createdDocs;
  } catch (err) {
    logger.warn(`Parent notification dispatch warning: ${err.message}`);
    return [];
  }
};

/**
 * Notify parent when child reaches school and attendance is marked Present / Late.
 */
export const notifyStudentArrivalPresent = async ({
  student,
  studentId,
  attendanceDate = new Date(),
  checkInTime = '',
  status = 'Present',
  classGrade = '',
  section = '',
  attendanceId = null
}) => {
  if (!['Present', 'Late'].includes(status)) return [];

  let studentDoc = student;
  if (!studentDoc && studentId) {
    studentDoc = await Student.findById(studentId).populate('parentIds', 'name email phone');
  }
  const sName = studentDoc?.name || 'Your child';
  const grade = classGrade || studentDoc?.classGrade || '';
  const sec = section || studentDoc?.section || '';
  const classLabel = grade ? `${grade}${sec ? ' - ' + sec : ''}` : 'School';
  const timeStr = checkInTime && checkInTime !== '-' ? checkInTime : formatDisplayTime();
  const dateKey = getDayKey(attendanceDate);

  const title =
    status === 'Late'
      ? `School Arrival (Late): ${sName}`
      : `Reached School & Marked Present: ${sName}`;

  const message =
    status === 'Late'
      ? `${sName} (${classLabel}) has arrived at school and been marked Late at ${timeStr} on ${formatShortDate(attendanceDate)}.`
      : `${sName} (${classLabel}) has safely reached school and been marked Present at ${timeStr} on ${formatShortDate(attendanceDate)}.`;

  return notifyParentsForStudent({
    student: studentDoc,
    studentId,
    category: 'arrival_present',
    title,
    message,
    eventTime: timeStr,
    referenceKey: `arrival:${studentDoc?._id || studentId}:${dateKey}`,
    metadata: { attendanceId, status, checkInTime: timeStr, date: attendanceDate }
  });
};

/**
 * Notify parent when child leaves school (Check-out / School Exit).
 */
export const notifyStudentSchoolExit = async ({
  student,
  studentId,
  attendanceDate = new Date(),
  checkOutTime = '',
  classGrade = '',
  section = '',
  attendanceId = null
}) => {
  let studentDoc = student;
  if (!studentDoc && studentId) {
    studentDoc = await Student.findById(studentId).populate('parentIds', 'name email phone');
  }
  const sName = studentDoc?.name || 'Your child';
  const grade = classGrade || studentDoc?.classGrade || '';
  const sec = section || studentDoc?.section || '';
  const classLabel = grade ? `${grade}${sec ? ' - ' + sec : ''}` : 'School';
  const timeStr = checkOutTime && checkOutTime !== '-' ? checkOutTime : formatDisplayTime();
  const dateKey = getDayKey(attendanceDate);

  return notifyParentsForStudent({
    student: studentDoc,
    studentId,
    category: 'school_exit',
    title: `Left School (Checked Out): ${sName}`,
    message: `${sName} (${classLabel}) has left school / checked out at ${timeStr} on ${formatShortDate(attendanceDate)}.`,
    eventTime: timeStr,
    referenceKey: `exit:${studentDoc?._id || studentId}:${dateKey}`,
    forceUpdate: true,
    metadata: { attendanceId, checkOutTime: timeStr, date: attendanceDate }
  });
};

/**
 * Notify parents when a new exam is scheduled / published for their child's class.
 */
export const notifyParentsForExam = async (exam) => {
  if (!exam || !exam.classGrade) return [];
  try {
    const query = { classGrade: exam.classGrade };
    if (exam.section && exam.section !== 'All') {
      query.section = exam.section;
    }

    const students = await Student.find(query).populate('parentIds', 'name email phone');
    const results = [];
    const examDateStr = formatShortDate(exam.startDate);

    for (const student of students) {
      const created = await notifyParentsForStudent({
        student,
        category: 'exam_notice',
        title: `Exam Notice: ${exam.title} (${exam.subject})`,
        message: `${student.name} (${exam.classGrade}${student.section ? ' - ' + student.section : ''}) has a ${exam.examType || 'Term'} Exam in ${exam.subject} scheduled on ${examDateStr} (${exam.timeSlot || 'Scheduled'} • ${exam.roomNo || 'Exam Hall'}).`,
        dueDate: exam.startDate || null,
        referenceKey: `exam:${exam._id}:${student._id}`,
        metadata: {
          examId: exam._id,
          subject: exam.subject,
          examType: exam.examType,
          startDate: exam.startDate,
          timeSlot: exam.timeSlot,
          roomNo: exam.roomNo
        }
      });
      results.push(...created);
    }

    return results;
  } catch (err) {
    logger.warn(`Exam parent alert warning: ${err.message}`);
    return [];
  }
};

/**
 * Notify parents when a fee invoice is created or has an upcoming/overdue due date.
 */
export const notifyParentsForFeeDue = async ({ fee, student }) => {
  if (!fee || Number(fee.remainingAmount) <= 0 || !fee.dueDate) return [];
  const studentDoc =
    student || (await Student.findById(fee.studentId).populate('parentIds', 'name email phone'));
  if (!studentDoc) return [];

  const now = new Date();
  const todayUTC = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const due = new Date(fee.dueDate);
  const dueUTC = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate());
  const daysLeft = Math.round((dueUTC - todayUTC) / (1000 * 60 * 60 * 24));

  // Notify in advance within 7 days before due date, on the due date, or when overdue
  if (daysLeft > 7) return [];

  const dueDateStr = formatShortDate(fee.dueDate);
  let title = `Fee Due Reminder: ${fee.month || 'Tuition Fee'} — ${studentDoc.name}`;
  let message = `Advance Notice: ${studentDoc.name}'s ${fee.month || 'school'} fee balance of ${fee.remainingAmount} is due in ${daysLeft} day(s) on ${dueDateStr}. Please pay before the due date.`;

  if (daysLeft === 0) {
    title = `Fee Due Today: ${fee.month || 'Tuition Fee'} — ${studentDoc.name}`;
    message = `Reminder: ${studentDoc.name}'s ${fee.month || 'school'} fee balance of ${fee.remainingAmount} is due today (${dueDateStr}).`;
  } else if (daysLeft < 0) {
    title = `Fee Overdue Notice: ${fee.month || 'Tuition Fee'} — ${studentDoc.name}`;
    message = `Overdue Alert: ${studentDoc.name}'s ${fee.month || 'school'} fee balance of ${fee.remainingAmount} was due on ${dueDateStr} (${Math.abs(daysLeft)} day(s) overdue). Please settle at the earliest.`;
  }

  return notifyParentsForStudent({
    student: studentDoc,
    category: 'fee_due_notice',
    title,
    message,
    dueDate: fee.dueDate,
    referenceKey: `fee_due:${fee._id}:${studentDoc._id}`,
    metadata: {
      feeId: fee._id,
      month: fee.month,
      remainingAmount: fee.remainingAmount,
      dueDate: fee.dueDate,
      daysLeft
    }
  });
};

/**
 * Notify parents when their child's exam result is declared / marks are published.
 */
export const notifyParentsForResult = async ({ exam, studentId, submission }) => {
  if (!exam || !studentId || !submission) return [];
  try {
    const student = await Student.findById(studentId).populate('parentIds', 'name email phone');
    if (!student) return [];

    const sName =
      student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim() || 'Your child';
    const resultLabel = submission.isPassed ? 'Passed' : 'Needs Improvement';

    return notifyParentsForStudent({
      student,
      category: 'result_notice',
      title: `Result Declared: ${exam.title} (${exam.subject}) — ${sName}`,
      message: `${sName}'s ${exam.subject} (${exam.title}) result is out: ${submission.score}/${submission.totalMarks} (${submission.percentage}% • Grade ${submission.grade} • Rank #${submission.rank || 1} • ${resultLabel}).`,
      dueDate: submission.submittedAt || new Date(),
      referenceKey: `result:${exam._id}:${student._id}`,
      forceUpdate: true,
      metadata: {
        examId: exam._id,
        examTitle: exam.title,
        subject: exam.subject,
        score: submission.score,
        totalMarks: submission.totalMarks,
        percentage: submission.percentage,
        grade: submission.grade,
        rank: submission.rank,
        isPassed: submission.isPassed
      }
    });
  } catch (err) {
    logger.warn(`Result parent alert warning: ${err.message}`);
    return [];
  }
};

/**
 * Sync upcoming Exam notices, declared Result notices, and upcoming Fee due date reminders for a logged-in parent.
 * Idempotent via referenceKey so repeated calls never duplicate alerts.
 */
export const syncUpcomingParentAlerts = async (parentId) => {
  if (!parentId) return;
  try {
    const children = await Student.find({ parentIds: parentId }).populate('parentIds', 'name email phone');
    if (!children.length) return;

    const childIds = children.map((c) => c._id);
    const childMap = new Map(children.map((c) => [c._id.toString(), c]));

    // 1. Sync upcoming & overdue Fee due date reminders (within next 7 days or overdue)
    const horizon = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const dueFees = await Fee.find({
      studentId: { $in: childIds },
      remainingAmount: { $gt: 0 },
      dueDate: { $lte: horizon }
    });

    for (const fee of dueFees) {
      const child = childMap.get(fee.studentId.toString());
      if (child) {
        await notifyParentsForFeeDue({ fee, student: child });
      }
    }

    // 2. Sync upcoming/ongoing Exams for each child's classGrade
    const grades = [...new Set(children.map((c) => c.classGrade).filter(Boolean))];
    if (grades.length > 0) {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      const upcomingExams = await Exam.find({
        classGrade: { $in: grades },
        status: { $in: ['Published', 'Ongoing'] },
        endDate: { $gte: startOfToday }
      });

      for (const exam of upcomingExams) {
        for (const child of children) {
          const matchesGrade = child.classGrade === exam.classGrade;
          const matchesSection = !exam.section || exam.section === 'All' || exam.section === child.section;
          if (matchesGrade && matchesSection) {
            await notifyParentsForStudent({
              student: child,
              category: 'exam_notice',
              title: `Exam Notice: ${exam.title} (${exam.subject})`,
              message: `${child.name} (${exam.classGrade}${exam.section ? ' - ' + exam.section : ''}) has a ${exam.examType || 'Term'} Exam in ${exam.subject} scheduled on ${formatShortDate(exam.startDate)} (${exam.timeSlot || 'Scheduled'} • ${exam.roomNo || 'Exam Hall'}).`,
              dueDate: exam.startDate || null,
              referenceKey: `exam:${exam._id}:${child._id}`,
              metadata: {
                examId: exam._id,
                subject: exam.subject,
                examType: exam.examType,
                startDate: exam.startDate,
                timeSlot: exam.timeSlot,
                roomNo: exam.roomNo
              }
            });
          }
        }
      }

      // 3. Sync declared Exam Results for each child (if not yet notified)
      const gradedExams = await Exam.find({
        'submissions.studentId': { $in: childIds }
      });

      for (const exam of gradedExams) {
        for (const sub of exam.submissions || []) {
          const child = sub.studentId && childMap.get(sub.studentId.toString());
          if (!child) continue;
          const resultLabel = sub.isPassed ? 'Passed' : 'Needs Improvement';
          await notifyParentsForStudent({
            student: child,
            category: 'result_notice',
            title: `Result Declared: ${exam.title} (${exam.subject}) — ${child.name}`,
            message: `${child.name}'s ${exam.subject} (${exam.title}) result is out: ${sub.score}/${sub.totalMarks} (${sub.percentage}% • Grade ${sub.grade} • Rank #${sub.rank || 1} • ${resultLabel}).`,
            dueDate: sub.submittedAt || new Date(),
            referenceKey: `result:${exam._id}:${child._id}`,
            metadata: {
              examId: exam._id,
              examTitle: exam.title,
              subject: exam.subject,
              score: sub.score,
              totalMarks: sub.totalMarks,
              percentage: sub.percentage,
              grade: sub.grade,
              rank: sub.rank,
              isPassed: sub.isPassed
            }
          });
        }
      }
    }
  } catch (err) {
    logger.warn(`Parent upcoming alert sync warning: ${err.message}`);
  }
};
