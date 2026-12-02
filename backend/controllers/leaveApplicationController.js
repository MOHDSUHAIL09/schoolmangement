import LeaveApplication, { LEAVE_TYPES, LEAVE_STATUSES } from '../models/LeaveApplication.js';
import Student from '../models/Student.js';
import { getIO } from '../config/socket.js';

/**
 * Resolve the Student record linked to the authenticated user (by userId, email, or exact name).
 */
const resolveStudentForUser = async (user) => {
  if (!user) return null;

  let student = await Student.findOne({ userId: user._id }).populate('parentIds', 'name email phone');
  if (!student && user.email) {
    student = await Student.findOne({ email: user.email.toLowerCase() }).populate('parentIds', 'name email phone');
  }
  if (!student && user.name) {
    student = await Student.findOne({ name: user.name }).populate('parentIds', 'name email phone');
  }
  return student;
};

/**
 * Parse a YYYY-MM-DD or ISO date string into UTC midnight Date for deterministic day counting.
 */
const parseDateToUTC = (value) => {
  if (!value) return null;
  const str = String(value).trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]) - 1;
    const day = Number(ymd[3]);
    const dt = new Date(Date.UTC(year, month, day));
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
};

const calculateInclusiveDays = (fromUTC, toUTC) => {
  const diffMs = toUTC.getTime() - fromUTC.getTime();
  return Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
};

// @desc    Get auto-filled student profile details for the leave application form
// @route   GET /api/leave-applications/student-info
// @access  Private (Student)
export const getStudentLeaveProfile = async (req, res, next) => {
  try {
    const student = await resolveStudentForUser(req.user);

    const parentName =
      student?.parentIds?.find((p) => p?.name)?.name || '';

    res.status(200).json({
      success: true,
      data: {
        studentId: student?._id || null,
        studentName: student?.name || req.user.name || '',
        classGrade: student?.classGrade || 'Unassigned',
        section: student?.section || '',
        rollNumber: student?.rollNumber || '',
        admissionNumber: student?.admissionNumber || '',
        parentName
      }
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Submit a new student leave application
// @route   POST /api/leave-applications
// @access  Private (Student)
export const submitLeaveApplication = async (req, res, next) => {
  try {
    const {
      leaveType,
      fromDate,
      toDate,
      subject,
      description,
      parentName,
      documentUrl,
      documentName
    } = req.body;

    if (!leaveType || !LEAVE_TYPES.includes(leaveType)) {
      return res.status(400).json({
        success: false,
        message: 'Please select a valid Leave Type.'
      });
    }

    const fromUTC = parseDateToUTC(fromDate);
    const toUTC = parseDateToUTC(toDate);

    if (!fromUTC || !toUTC) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid Leave From and Leave To dates.'
      });
    }

    if (toUTC.getTime() < fromUTC.getTime()) {
      return res.status(400).json({
        success: false,
        message: 'Leave To Date cannot be earlier than Leave From Date.'
      });
    }

    const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
    const cleanDescription = typeof description === 'string' ? description.trim() : '';
    const cleanParentName = typeof parentName === 'string' ? parentName.trim() : '';

    if (!cleanSubject) {
      return res.status(400).json({
        success: false,
        message: 'Application Subject is required.'
      });
    }

    if (!cleanDescription) {
      return res.status(400).json({
        success: false,
        message: 'Application Description is required.'
      });
    }

    if (!cleanParentName) {
      return res.status(400).json({
        success: false,
        message: 'Parent/Guardian Name is required.'
      });
    }

    // Validate optional document URL so only safe local /uploads or http(s) URLs are stored
    let safeDocUrl = '';
    if (typeof documentUrl === 'string' && documentUrl.trim()) {
      const trimmedUrl = documentUrl.trim();
      if (trimmedUrl.startsWith('/uploads/') || /^https?:\/\//i.test(trimmedUrl)) {
        safeDocUrl = trimmedUrl;
      } else {
        return res.status(400).json({
          success: false,
          message: 'Invalid supporting document reference.'
        });
      }
    }

    const student = await resolveStudentForUser(req.user);
    const totalDays = calculateInclusiveDays(fromUTC, toUTC);

    const application = await LeaveApplication.create({
      userId: req.user._id,
      studentId: student?._id || null,
      studentName: student?.name || req.user.name || 'Student',
      classGrade: student?.classGrade || 'Unassigned',
      section: student?.section || '',
      leaveType,
      fromDate: fromUTC,
      toDate: toUTC,
      totalDays,
      subject: cleanSubject,
      description: cleanDescription,
      parentName: cleanParentName,
      documentUrl: safeDocUrl,
      documentName: typeof documentName === 'string' ? documentName.trim().slice(0, 200) : '',
      status: 'Pending'
    });

    try {
      const io = getIO();
      if (io) {
        io.emit('leave_application_submitted', application);
      }
    } catch {
      // Socket not initialized in unit tests
    }

    res.status(201).json({
      success: true,
      message: 'Your leave application has been submitted successfully.',
      data: application
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get leave applications (students see only their own applications)
// @route   GET /api/leave-applications
// @access  Private (Student / Staff)
export const getLeaveApplications = async (req, res, next) => {
  try {
    const query = {};
    const { status } = req.safeQuery || req.query || {};

    if (req.user.role === 'student') {
      const student = await resolveStudentForUser(req.user);
      query.$or = [
        { userId: req.user._id },
        ...(student ? [{ studentId: student._id }] : [])
      ];
    }

    if (status && LEAVE_STATUSES.includes(status)) {
      query.status = status;
    }

    const applications = await LeaveApplication.find(query)
      .populate('reviewedBy', 'name role')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: applications.length,
      data: applications
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update leave application status (for authorized school staff)
// @route   PUT /api/leave-applications/:id/status
// @access  Private (Super Admin / Admin / Principal / Teacher)
export const updateLeaveApplicationStatus = async (req, res, next) => {
  try {
    const { status, remarks } = req.body;

    if (!status || !LEAVE_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be Pending, Approved, or Rejected.'
      });
    }

    const application = await LeaveApplication.findById(req.params.id);
    if (!application) {
      return res.status(404).json({
        success: false,
        message: 'Leave application not found.'
      });
    }

    application.status = status;
    if (typeof remarks === 'string') {
      application.remarks = remarks.trim().slice(0, 500);
    }
    application.reviewedBy = req.user._id;
    application.reviewedAt = new Date();
    await application.save();

    const populated = await LeaveApplication.findById(application._id).populate(
      'reviewedBy',
      'name role'
    );

    try {
      const io = getIO();
      if (io && application.userId) {
        io.to(`user:${application.userId.toString()}`).emit('leave_application_updated', populated);
      }
    } catch {
      // Socket not initialized in unit tests
    }

    res.status(200).json({
      success: true,
      message: `Leave application marked as ${status}.`,
      data: populated
    });
  } catch (err) {
    next(err);
  }
};
