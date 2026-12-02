import mongoose from 'mongoose';

const cameraDeviceConfigSchema = new mongoose.Schema(
  {
    singletonKey: {
      type: String,
      default: 'default',
      unique: true
    },
    minConfidenceThreshold: {
      type: Number,
      default: 72,
      min: 60,
      max: 95
    },
    requireLiveness: {
      type: Boolean,
      default: true
    },
    allowMobileCamera: {
      type: Boolean,
      default: true
    },
    allowKioskAutoMark: {
      type: Boolean,
      default: true
    },
    lateThresholdTime: {
      type: String,
      default: '08:45 AM'
    },
    defaultSession: {
      type: String,
      enum: ['Daily', 'Morning', 'Afternoon'],
      default: 'Daily'
    },
    retentionDays: {
      type: Number,
      default: 365,
      min: 30,
      max: 1825
    },
    registeredCameras: [
      {
        label: { type: String, trim: true },
        deviceType: { type: String, default: 'Webcam' },
        location: { type: String, default: 'Main Gate' },
        isActive: { type: Boolean, default: true }
      }
    ],
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true
  }
);

export default mongoose.model('CameraDeviceConfig', cameraDeviceConfigSchema);
