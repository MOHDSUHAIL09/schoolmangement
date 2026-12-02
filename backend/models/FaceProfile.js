import mongoose from 'mongoose';

const faceProfileSchema = new mongoose.Schema(
  {
    personType: {
      type: String,
      enum: ['student', 'teacher'],
      required: true,
      index: true
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      default: null,
      index: true
    },
    teacherUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    encryptedBiometrics: {
      ciphertext: { type: String, required: true },
      iv: { type: String, required: true },
      authTag: { type: String, required: true },
      keyVersion: { type: String, default: 'v1-aes-256-gcm' }
    },
    embeddingCount: {
      type: Number,
      default: 1,
      min: 1,
      max: 10
    },
    captureAngles: {
      type: [String],
      default: ['Center']
    },
    qualityMetrics: {
      avgBrightness: { type: Number, default: 128 },
      avgDetectionScore: { type: Number, default: 0.9 },
      livenessVerified: { type: Boolean, default: false }
    },
    consent: {
      granted: { type: Boolean, required: true },
      grantedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      grantedByName: { type: String, default: '' },
      grantedAt: { type: Date, default: Date.now },
      policyVersion: { type: String, default: '2026.1' },
      retentionDays: { type: Number, default: 365 },
      expiresAt: { type: Date, required: true }
    },
    status: {
      type: String,
      enum: ['Active', 'Revoked', 'Expired'],
      default: 'Active',
      index: true
    },
    enrolledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    lastMatchedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

faceProfileSchema.index(
  { personType: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { personType: 'student', studentId: { $type: 'objectId' } } }
);

faceProfileSchema.index(
  { personType: 1, teacherUserId: 1 },
  { unique: true, partialFilterExpression: { personType: 'teacher', teacherUserId: { $type: 'objectId' } } }
);

// Strictly strip encrypted biometric blob from any default JSON serialization
faceProfileSchema.set('toJSON', {
  transform: (_, ret) => {
    delete ret.encryptedBiometrics;
    return ret;
  }
});

export default mongoose.model('FaceProfile', faceProfileSchema);
