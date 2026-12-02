import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Search,
  Lock,
  Sparkles,
  AlertTriangle
} from 'lucide-react';
import {
  loadFaceModels,
  startCameraStream,
  stopCameraStream,
  computeFrameBrightness,
  detectFacesAndDescriptors,
  drawFaceHudOverlay
} from '../../utils/faceRecognition.js';
import { faceAttendanceAPI } from '../../services/api.js';

const ANGLE_PROMPTS = ['Center Front', 'Slight Left', 'Slight Right'];

/**
 * Admin / Principal Biometric Face Enrollment & Consent Vault panel.
 * Captures multi-angle 128-D descriptors via webcam or uploaded portrait photo
 * and submits only numeric descriptors (encrypted AES-256-GCM server-side).
 */
export const FaceEnrollmentPanel = ({ isDark, students = [], teachers = [], onProfilesChanged }) => {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const uploadInputRef = useRef(null);

  const [filterType, setFilterType] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPerson, setSelectedPerson] = useState(null);

  const [consentGranted, setConsentGranted] = useState(false);
  const [retentionDays, setRetentionDays] = useState(365);
  const [capturedSamples, setCapturedSamples] = useState([]); // { descriptor, angle, brightness, score }
  const [isStreaming, setIsStreaming] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const [saving, setSaving] = useState(false);

  const stopStream = useCallback(() => {
    stopCameraStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setIsStreaming(false);
  }, []);

  useEffect(() => () => stopStream(), [stopStream]);

  const combinedRoster = [
    ...students.map((s) => ({ ...s, roleLabel: 'Student' })),
    ...teachers.map((t) => ({ ...t, roleLabel: 'Teacher' }))
  ].filter((item) => {
    if (filterType === 'students' && item.personType !== 'student') return false;
    if (filterType === 'teachers' && item.personType !== 'teacher') return false;
    if (filterType === 'enrolled' && !item.enrolled) return false;
    if (filterType === 'pending' && item.enrolled) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      item.name?.toLowerCase().includes(q) ||
      item.code?.toLowerCase().includes(q) ||
      item.subLabel?.toLowerCase().includes(q)
    );
  });

  const handleSelectPerson = (person) => {
    setSelectedPerson(person);
    setCapturedSamples([]);
    setConsentGranted(false);
    setStatusMsg(null);
  };

  const handleStartEnrollCamera = async () => {
    setStatusMsg(null);
    stopStream();
    try {
      await loadFaceModels();
      const stream = await startCameraStream({ facingMode: 'user' });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setIsStreaming(true);
    } catch (err) {
      setStatusMsg({
        type: 'warning',
        text: err?.message || 'Camera unavailable on this device. Upload clear portrait photos instead!'
      });
    }
  };

  const handleCaptureAngleFromVideo = async () => {
    if (!videoRef.current || !isStreaming) return;
    if (capturedSamples.length >= 5) {
      setStatusMsg({ type: 'info', text: 'Maximum 5 angle embeddings reached. Ready to save!' });
      return;
    }

    const brightness = computeFrameBrightness(videoRef.current);
    const { count, detections, primaryDescriptor, primaryScore } = await detectFacesAndDescriptors(videoRef.current, {
      accurate: true
    });

    if (count !== 1 || !primaryDescriptor) {
      setStatusMsg({
        type: 'error',
        text: count > 1 ? 'Multiple faces in frame. Capture one person at a time.' : 'No face detected in frame.'
      });
      return;
    }

    drawFaceHudOverlay(canvasRef.current, videoRef.current, detections, {
      status: 'verified',
      label: `Captured ${ANGLE_PROMPTS[capturedSamples.length] || `Angle ${capturedSamples.length + 1}`}`,
      mirrored: true
    });

    const angle = ANGLE_PROMPTS[capturedSamples.length] || `Angle ${capturedSamples.length + 1}`;
    setCapturedSamples((prev) => [
      ...prev,
      { descriptor: primaryDescriptor, angle, brightness, score: primaryScore }
    ]);
    setStatusMsg({
      type: 'success',
      text: `Captured "${angle}" (Confidence score: ${Math.round(primaryScore * 100)}%, Light: ${brightness}).`
    });
  };

  const handleUploadPhotoForEnrollment = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setStatusMsg({ type: 'info', text: 'Extracting 128-D face signature from photo...' });

    try {
      await loadFaceModels();
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = async () => {
        try {
          const brightness = computeFrameBrightness(img);
          const { count, primaryDescriptor, primaryScore } = await detectFacesAndDescriptors(img, { accurate: true });
          if (count !== 1 || !primaryDescriptor) {
            setStatusMsg({
              type: 'error',
              text:
                count > 1
                  ? 'Multiple faces found in photo. Upload a solo portrait.'
                  : 'No clear face detected in uploaded photo.'
            });
            return;
          }
          const angle = ANGLE_PROMPTS[capturedSamples.length] || `Photo ${capturedSamples.length + 1}`;
          setCapturedSamples((prev) => [
            ...prev,
            { descriptor: primaryDescriptor, angle, brightness, score: primaryScore }
          ]);
          setStatusMsg({
            type: 'success',
            text: `Extracted 128-D descriptor from portrait (${Math.round(primaryScore * 100)}% detection score).`
          });
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      img.src = objectUrl;
    } catch (err) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to inspect portrait image.' });
    }
  };

  const handleSaveBiometricProfile = async () => {
    if (!selectedPerson) return;
    if (!consentGranted) {
      setStatusMsg({ type: 'warning', text: 'Biometric consent checkbox must be confirmed before saving.' });
      return;
    }
    if (capturedSamples.length === 0) {
      setStatusMsg({ type: 'warning', text: 'Capture at least 1 face embedding via camera or portrait upload.' });
      return;
    }

    setSaving(true);
    try {
      const avgBrightness =
        capturedSamples.reduce((acc, s) => acc + s.brightness, 0) / Math.max(1, capturedSamples.length);
      const avgDetectionScore =
        capturedSamples.reduce((acc, s) => acc + s.score, 0) / Math.max(1, capturedSamples.length);

      const res = await faceAttendanceAPI.enroll({
        personType: selectedPerson.personType,
        personId: selectedPerson.personId,
        embeddings: capturedSamples.map((s) => s.descriptor),
        captureAngles: capturedSamples.map((s) => s.angle),
        qualityMetrics: {
          avgBrightness: Math.round(avgBrightness),
          avgDetectionScore: Math.round(avgDetectionScore * 100) / 100,
          livenessVerified: isStreaming
        },
        consentGranted: true,
        retentionDays: Number(retentionDays)
      });

      setStatusMsg({ type: 'success', text: res.data.message });
      setCapturedSamples([]);
      stopStream();
      await onProfilesChanged?.();
    } catch (err) {
      setStatusMsg({ type: 'error', text: err.response?.data?.message || 'Enrollment failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeProfile = async (person) => {
    try {
      const res = await faceAttendanceAPI.deleteProfile(person.personType, person.personId);
      setStatusMsg({ type: 'info', text: res.data.message });
      await onProfilesChanged?.();
    } catch (err) {
      setStatusMsg({ type: 'error', text: err.response?.data?.message || 'Unable to delete biometric record.' });
    }
  };

  const cardBg = isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-orange-100 text-slate-900';
  const inputCls = isDark
    ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder-slate-500'
    : 'bg-white border-slate-200 text-slate-800 placeholder-slate-400';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 5 Cols: Directory */}
      <div className={`lg:col-span-5 rounded-2xl border p-4 shadow-sm flex flex-col max-h-[680px] ${cardBg}`}>
        <div className="space-y-3 mb-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm sm:text-base flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-brand-coral" />
              Select Student or Teacher
            </h3>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
              {combinedRoster.filter((r) => r.enrolled).length}/{combinedRoster.length} Enrolled
            </span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, ID, class..."
              className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs sm:text-sm outline-none ${inputCls}`}
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              ['all', 'All'],
              ['students', 'Students'],
              ['teachers', 'Teachers'],
              ['enrolled', 'Enrolled'],
              ['pending', 'Unenrolled']
            ].map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFilterType(val)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                  filterType === val
                    ? 'bg-brand-coral text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-y-auto space-y-2 pr-1 flex-1">
          {combinedRoster.map((item) => {
            const active = selectedPerson?.personId === item.personId && selectedPerson?.personType === item.personType;
            return (
              <div
                key={`${item.personType}-${item.personId}`}
                onClick={() => handleSelectPerson(item)}
                className={`p-3 rounded-xl border cursor-pointer transition flex items-center justify-between gap-2 ${
                  active
                    ? 'border-brand-coral bg-brand-coral/10'
                    : isDark
                      ? 'border-slate-800 hover:border-slate-700 bg-slate-800/40'
                      : 'border-slate-100 hover:border-orange-200 bg-slate-50/70'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.profileImage ? (
                    <img src={item.profileImage} alt={item.name} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-brand-coral/15 text-brand-coral font-bold flex items-center justify-center shrink-0">
                      {item.name?.charAt(0)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-bold text-xs sm:text-sm truncate">{item.name}</p>
                    <p className={`text-[11px] truncate ${mutedText}`}>
                      {item.roleLabel} • {item.subLabel}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {item.enrolled ? (
                    <>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 text-[10px] font-bold flex items-center gap-1">
                        <Lock className="w-2.5 h-2.5" />
                        {item.faceProfile?.embeddingCount || 1}x AES
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRevokeProfile(item);
                        }}
                        title="Delete biometric profile (consent withdrawal)"
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-200 text-slate-600'}`}>
                      Not Enrolled
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right 7 Cols: Capture & Consent Vault */}
      <div className={`lg:col-span-7 rounded-2xl border p-5 shadow-sm space-y-4 ${cardBg}`}>
        {!selectedPerson ? (
          <div className="py-20 text-center space-y-3">
            <ShieldCheck className="w-12 h-12 mx-auto text-brand-coral opacity-80" />
            <h4 className="font-bold text-base">Encrypted Biometric Enrollment</h4>
            <p className={`text-xs sm:text-sm max-w-md mx-auto ${mutedText}`}>
              Select any student or teacher on the left to enroll multi-angle facial descriptors with explicit consent and AES-256-GCM encryption.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/20">
              <div>
                <h4 className="font-bold text-base">Enrolling: {selectedPerson.name}</h4>
                <p className={`text-xs ${mutedText}`}>
                  {selectedPerson.roleLabel} • {selectedPerson.subLabel}
                </p>
              </div>
              <span className="px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-500 text-xs font-bold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                {capturedSamples.length} / 3 Recommended Angles
              </span>
            </div>

            {/* Camera / Preview Box */}
            <div className="relative rounded-2xl bg-slate-950 aspect-video max-h-64 w-full overflow-hidden flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover scale-x-[-1] ${isStreaming ? 'opacity-100' : 'opacity-0'}`}
              />
              <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover pointer-events-none" />
              {!isStreaming && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4">
                  <Camera className="w-9 h-9 text-cyan-400 mb-2" />
                  <p className="text-slate-300 text-xs sm:text-sm mb-3">
                    Next prompt: <span className="font-bold text-white">{ANGLE_PROMPTS[capturedSamples.length] || 'Additional Angle'}</span>
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleStartEnrollCamera}
                      className="px-4 py-2 rounded-xl bg-brand-coral hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Start Enrollment Camera
                    </button>
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload Portrait Photo
                    </button>
                  </div>
                </div>
              )}
            </div>

            <input ref={uploadInputRef} type="file" accept="image/*" onChange={handleUploadPhotoForEnrollment} className="hidden" />

            <div className="flex flex-wrap gap-2">
              {isStreaming && (
                <>
                  <button
                    type="button"
                    onClick={handleCaptureAngleFromVideo}
                    className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Capture ({ANGLE_PROMPTS[capturedSamples.length] || `Sample ${capturedSamples.length + 1}`})
                  </button>
                  <button
                    type="button"
                    onClick={stopStream}
                    className="px-3.5 py-2 rounded-xl bg-rose-600/15 text-rose-500 text-xs font-bold flex items-center gap-1.5"
                  >
                    <CameraOff className="w-3.5 h-3.5" />
                    Stop Camera
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`}
              >
                <Upload className="w-3.5 h-3.5" />
                Add Photo Descriptor
              </button>
            </div>

            {/* Captured Angle Pills */}
            {capturedSamples.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {capturedSamples.map((s, idx) => (
                  <span
                    key={`${s.angle}-${idx}`}
                    className="px-3 py-1 rounded-xl bg-emerald-500/15 text-emerald-500 text-xs font-bold flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {s.angle} ({Math.round(s.score * 100)}%)
                  </span>
                ))}
              </div>
            )}

            {/* Consent & Retention Policy */}
            <div className={`p-3.5 rounded-xl border space-y-3 ${isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-orange-50/70 border-orange-100'}`}>
              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentGranted}
                  onChange={(e) => setConsentGranted(e.target.checked)}
                  className="mt-0.5 rounded text-brand-coral focus:ring-brand-coral"
                />
                <span>
                  I confirm verified institutional/guardian biometric consent for <strong>{selectedPerson.name}</strong>. Only encrypted 128-D numeric descriptors are stored (never raw photographs on biometric endpoints) and can be permanently erased anytime.
                </span>
              </label>

              <div className="flex items-center justify-between gap-3">
                <span className={`text-xs font-semibold ${mutedText}`}>Auto-Deletion Retention Policy</span>
                <select
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(e.target.value)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold outline-none ${inputCls}`}
                >
                  <option value={90}>90 Days</option>
                  <option value={180}>180 Days</option>
                  <option value={365}>365 Days (1 Academic Year)</option>
                  <option value={730}>730 Days (2 Years)</option>
                </select>
              </div>
            </div>

            {statusMsg && (
              <div
                className={`p-3 rounded-xl text-xs font-medium flex items-center gap-2 ${
                  statusMsg.type === 'success'
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : statusMsg.type === 'error'
                      ? 'bg-rose-500/15 text-rose-500'
                      : 'bg-amber-500/15 text-amber-500'
                }`}
              >
                {statusMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                {statusMsg.text}
              </div>
            )}

            <button
              type="button"
              onClick={handleSaveBiometricProfile}
              disabled={saving || capturedSamples.length === 0 || !consentGranted}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white font-bold text-sm transition flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {saving ? 'Encrypting & Saving...' : 'Save Encrypted Face Profile'}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
