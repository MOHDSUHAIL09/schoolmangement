import mongoose from 'mongoose';

export const PARENT_NOTIFICATION_CATEGORIES = [
  'arrival_present',
  'school_exit',
  'exam_notice',
  'fee_due_notice',
  'result_notice',
  'attendance_absent'
];

const parentNotificationSchema = new mongoose.Schema(
  {
    parentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      required: true
    },
    studentName: {
      type: String,
      required: true,
      trim: true
    },
    classGrade: {
      type: String,
      default: '',
      trim: true
    },
    section: {
      type: String,
      default: '',
      trim: true
    },
    category: {
      type: String,
      enum: PARENT_NOTIFICATION_CATEGORIES,
      required: true
    },
    title: {
      type: String,
      required: true,
      trim: true
    },
    message: {
      type: String,
      required: true,
      trim: true
    },
    eventTime: {
      type: String,
      default: '',
      trim: true
    },
    dueDate: {
      type: Date,
      default: null
    },
    referenceKey: {
      type: String,
      default: '',
      trim: true
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    isRead: {
      type: Boolean,
      default: false
    },
    readAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

parentNotificationSchema.index({ parentId: 1, createdAt: -1 });
parentNotificationSchema.index({ parentId: 1, isRead: 1 });
parentNotificationSchema.index({ parentId: 1, referenceKey: 1 });

export default mongoose.model('ParentNotification', parentNotificationSchema);
