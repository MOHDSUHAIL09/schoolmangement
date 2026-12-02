import mongoose from 'mongoose';

const teacherAuditEntrySchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    previousStatus: { type: String, default: '' },
    newStatus: { type: String, default: '' },
    method: { type: String, default: 'manual' },
    confidence: { type: Number, default: null },
    reason: { type: String, default: '' },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    changedByName: { type: String, default: '' },
    changedByRole: { type: String, default: '' },
    changedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const teacherAttendanceSchema = new mongoose.Schema(
  {
    teacherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    date: {
      type: Date,
      required: true
    },
    session: {
      type: String,
      enum: ['Daily', 'Morning', 'Afternoon'],
      default: 'Daily'
    },
    status: {
      type: String,
      enum: ['Present', 'Absent', 'Late', 'Half Day', 'On Leave'],
      default: 'Present'
    },
    checkInTime: {
      type: String,
      default: '08:00 AM'
    },
    checkOutTime: {
      type: String,
      default: '03:30 PM'
    },
    recognitionMethod: {
      type: String,
      enum: ['manual', 'face_ai', 'face_mobile', 'bulk'],
      default: 'manual'
    },
    recognitionConfidence: {
      type: Number,
      default: null
    },
    livenessVerified: {
      type: Boolean,
      default: false
    },
    deviceInfo: {
      label: { type: String, default: '' },
      deviceId: { type: String, default: '' },
      facingMode: { type: String, default: '' },
      deviceType: { type: String, default: '' },
      browser: { type: String, default: '' }
    },
    markedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    remarks: {
      type: String,
      default: ''
    },
    auditHistory: [teacherAuditEntrySchema]
  },
  {
    timestamps: true
  }
);

teacherAttendanceSchema.index({ teacherId: 1, date: 1, session: 1 }, { unique: true });

export default mongoose.model('TeacherAttendance', teacherAttendanceSchema);
