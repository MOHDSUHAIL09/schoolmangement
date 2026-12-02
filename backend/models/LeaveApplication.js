import mongoose from 'mongoose';

export const LEAVE_TYPES = [
  'Sick Leave',
  'Personal Leave',
  'Family Function',
  'Emergency Leave',
  'Other'
];

export const LEAVE_STATUSES = ['Pending', 'Approved', 'Rejected'];

const leaveApplicationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      default: null
    },
    studentName: {
      type: String,
      required: true,
      trim: true
    },
    classGrade: {
      type: String,
      required: true,
      trim: true
    },
    section: {
      type: String,
      default: '',
      trim: true
    },
    leaveType: {
      type: String,
      enum: LEAVE_TYPES,
      required: true
    },
    fromDate: {
      type: Date,
      required: true
    },
    toDate: {
      type: Date,
      required: true
    },
    totalDays: {
      type: Number,
      required: true,
      min: 1
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000
    },
    parentName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150
    },
    documentUrl: {
      type: String,
      default: '',
      trim: true
    },
    documentName: {
      type: String,
      default: '',
      trim: true
    },
    status: {
      type: String,
      enum: LEAVE_STATUSES,
      default: 'Pending'
    },
    remarks: {
      type: String,
      default: '',
      trim: true
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    reviewedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

leaveApplicationSchema.index({ userId: 1, createdAt: -1 });
leaveApplicationSchema.index({ studentId: 1, createdAt: -1 });
leaveApplicationSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model('LeaveApplication', leaveApplicationSchema);
