import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Camera,
  CameraOff,
  RefreshCw,
  SwitchCamera,
  Smartphone,
  ScanFace,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Sun,
  Users,
  Upload,
  Sparkles,
  Hand
} from 'lucide-react';
import {
  loadFaceModels,
  detectVideoDevices,
  detectClientDeviceMeta,
  mapCameraError,
  startCameraStream,
  stopCameraStream,
  computeFrameBrightness,
  createLivenessTracker,
  detectFacesAndDescriptors,
  drawFaceHudOverlay
} from '../../utils/faceRecognition.js';
import { faceAttendanceAPI } from '../../services/api.js';

/**
 * Multi-device AI Face Recognition Camera HUD & verification scanner.
 * Supports Desktop/USB webcams, Android/iPhone front & back cameras,
 * photo fallback upload, anti-spoofing liveness, and instant manual fallback.
 */
export const CameraKioskPanel = ({
  isDark,
  mode = 'face_ai',
  canRecognizeTeachers = false,
  cameraSettings = {},
  localDate,
  onAttendanceMarked,
  onSwitchToManual
}) => {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const livenessRef = useRef(createLivenessTracker());
  const loopTimerRef = useRef(null);
  const isDetectingRef = useRef(false);
  const lastVerifiedMapRef = useRef(new Map());
  const fileInputRef = useRef(null);

  const [modelsReady, setModelsReady] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState('');

  const [cameras, setCameras] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [facingMode, setFacingMode] = useState(mode === 'face_mobile' ? 'environment' : 'user');
  const [isStreaming, setIsStreaming] = useState(false);
  const [cameraError, setCameraError] = useState(null);

  const [session, setSession] = useState('Daily');
  const [targetType, setTargetType] = useState(canRecognizeTeachers ? 'auto' : 'student');
  const [statusOverride, setStatusOverride] = useState('auto');
  const [autoMarkEnabled, setAutoMarkEnabled] = useState(true);

  const [frameMetrics, setFrameMetrics] = useState({
    facesCount: 0,
    brightness: 128,
    livenessVerified: false,
    blinkDetected: false,
    motionScore: 0
  });
  const [hudStatus, setHudStatus] = useState('idle'); // idle | scanning | verified | warning | error
  const [statusBanner, setStatusBanner] = useState(null);
  const [verifiedMatch, setVerifiedMatch] = useState(null);
  const [pendingCapture, setPendingCapture] = useState(null);
  const [submittingMark, setSubmittingMark] = useState(false);

  const refreshDevices = useCallback(async () => {
    const res = await detectVideoDevices();
    setCameras(res.cameras || []);
    if (res.cameras?.length > 0 && !selectedDeviceId) {
      setSelectedDeviceId(res.cameras[0].deviceId);
    }
    return res;
  }, [selectedDeviceId]);

  useEffect(() => {
    let active = true;
    setModelsLoading(true);
    loadFaceModels()
      .then(() => {
        if (!active) return;
        setModelsReady(true);
        setModelsLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setModelsError(err?.message || 'Failed to load neural face recognition models.');
        setModelsLoading(false);
      });

    refreshDevices();
    return () => {
      active = false;
    };
  }, [refreshDevices]);

  const stopCamera = useCallback(() => {
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    stopCameraStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx && canvasRef.current) {
      ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    livenessRef.current.reset();
    setIsStreaming(false);
    setHudStatus('idle');
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const submitDescriptorVerification = useCallback(
    async ({ descriptor, livenessState, brightness, autoMark }) => {
      const activeCam = cameras.find((c) => c.deviceId === selectedDeviceId) || null;
      const deviceInfo = detectClientDeviceMeta(activeCam, facingMode);
      const effectiveLiveness =
        cameraSettings?.requireLiveness === false ? { ...livenessState, verified: true } : livenessState;

      try {
        const res = await faceAttendanceAPI.recognize({
          descriptor,
          targetType,
          session,
          mode,
          localDate,
          statusOverride,
          liveness: {
            verified: effectiveLiveness.verified,
            blinkDetected: effectiveLiveness.blinkDetected,
            motionScore: effectiveLiveness.motionScore,
            brightness
          },
          deviceInfo,
          autoMark
        });

        const data = res.data;
        if (data.recognized && data.person) {
          setHudStatus('verified');
          setVerifiedMatch({
            ...data.person,
            confidence: data.confidence,
            status: data.record?.status || (statusOverride === 'auto' ? 'Present' : statusOverride),
            alreadyMarked: Boolean(data.alreadyMarked),
            marked: Boolean(data.marked),
            checkInTime: data.record?.checkInTime || '',
            matchedAngle: data.matchedAngle || 'Center'
          });
          setStatusBanner({
            type: data.alreadyMarked ? 'info' : 'success',
            title: data.marked ? 'Attendance Marked Automatically' : 'Identity Verified',
            text: data.message
          });

          if (!autoMark && !data.alreadyMarked && !data.marked) {
            setPendingCapture({ descriptor, livenessState: effectiveLiveness, brightness });
          } else {
            setPendingCapture(null);
          }

          if (data.marked) {
            lastVerifiedMapRef.current.set(String(data.person._id), Date.now());
            onAttendanceMarked?.(data.record);
          }
          return data;
        }

        // Handle rejection codes cleanly
        setHudStatus(data.code === 'POOR_LIGHTING' || data.code === 'LIVENESS_FAILED' ? 'warning' : 'error');
        setStatusBanner({
          type: data.code === 'LIVENESS_FAILED' || data.code === 'POOR_LIGHTING' ? 'warning' : 'error',
          title:
            data.code === 'LIVENESS_FAILED'
              ? 'Anti-Spoofing Liveness Required'
              : data.code === 'POOR_LIGHTING'
                ? 'Low Lighting Warning'
                : data.code === 'AMBIGUOUS_MATCH'
                  ? 'Uncertain Face Match'
                  : 'Face Not Recognized',
          text: data.message
        });
        return data;
      } catch (err) {
        const msg = err.response?.data?.message || err.message || 'Verification request failed.';
        setHudStatus('error');
        setStatusBanner({ type: 'error', title: 'Verification Error', text: msg });
        return null;
      }
    },
    [cameras, selectedDeviceId, facingMode, cameraSettings, targetType, session, mode, localDate, statusOverride, onAttendanceMarked]
  );

  const runDetectionTick = useCallback(async () => {
    const videoEl = videoRef.current;
    if (!videoEl || !streamRef.current || videoEl.readyState < 2 || !modelsReady) return;
    if (isDetectingRef.current) return;

    isDetectingRef.current = true;
    try {
      const brightness = computeFrameBrightness(videoEl);
      const { count, detections, primaryFace, primaryDescriptor } = await detectFacesAndDescriptors(videoEl);

      let liveness = livenessRef.current.getStatus();
      if (count === 1 && primaryFace) {
        liveness = livenessRef.current.update(primaryFace);
      }

      setFrameMetrics({
        facesCount: count,
        brightness,
        livenessVerified: liveness.verified,
        blinkDetected: liveness.blinkDetected,
        motionScore: liveness.motionScore
      });

      const isMirrored = facingMode === 'user';

      if (count === 0) {
        setHudStatus('scanning');
        drawFaceHudOverlay(canvasRef.current, videoEl, [], { mirrored: isMirrored });
      } else if (count > 1) {
        setHudStatus('warning');
        drawFaceHudOverlay(canvasRef.current, videoEl, detections, {
          status: 'warning',
          label: 'Multiple Faces Detected',
          mirrored: isMirrored
        });
        setStatusBanner({
          type: 'warning',
          title: 'Multiple Faces in Frame',
          text: `${count} faces detected simultaneously. Please ensure only one person stands in front of the camera.`
        });
      } else if (brightness < 35) {
        setHudStatus('warning');
        drawFaceHudOverlay(canvasRef.current, videoEl, detections, {
          status: 'warning',
          label: 'Poor Lighting',
          mirrored: isMirrored
        });
        setStatusBanner({
          type: 'warning',
          title: 'Poor Lighting Detected',
          text: 'Move toward better light so facial landmarks can be verified accurately.'
        });
      } else {
        const needsLiveness = cameraSettings?.requireLiveness !== false;
        const hudLabel = verifiedMatch
          ? `${verifiedMatch.name} (${verifiedMatch.confidence}%)`
          : needsLiveness && !liveness.verified
            ? 'Blink or slightly move head...'
            : 'Analyzing face...';

        drawFaceHudOverlay(canvasRef.current, videoEl, detections, {
          status: verifiedMatch ? 'verified' : needsLiveness && !liveness.verified ? 'warning' : 'scanning',
          label: hudLabel,
          mirrored: isMirrored
        });

        if (autoMarkEnabled && primaryDescriptor && (!needsLiveness || liveness.verified)) {
          const cooldownPassed =
            !verifiedMatch || Date.now() - (lastVerifiedMapRef.current.get(String(verifiedMatch._id)) || 0) > 4500;
          if (cooldownPassed) {
            await submitDescriptorVerification({
              descriptor: primaryDescriptor,
              livenessState: liveness,
              brightness,
              autoMark: true
            });
          }
        }
      }
    } catch {
      // Skip occasional frame decode drops
    } finally {
      isDetectingRef.current = false;
    }
  }, [modelsReady, facingMode, cameraSettings, autoMarkEnabled, verifiedMatch, submitDescriptorVerification]);

  useEffect(() => {
    if (!isStreaming) return undefined;
    let cancelled = false;
    const scheduleNext = async () => {
      if (cancelled) return;
      await runDetectionTick();
      if (!cancelled) {
        loopTimerRef.current = setTimeout(scheduleNext, 650);
      }
    };
    scheduleNext();
    return () => {
      cancelled = true;
      if (loopTimerRef.current) clearTimeout(loopTimerRef.current);
    };
  }, [isStreaming, runDetectionTick]);

  const handleStartCamera = async (overrideDeviceId = selectedDeviceId, overrideFacing = facingMode) => {
    setCameraError(null);
    setStatusBanner(null);
    stopCamera();

    try {
      const stream = await startCameraStream({ deviceId: overrideDeviceId, facingMode: overrideFacing });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setIsStreaming(true);
      setHudStatus('scanning');
      livenessRef.current.reset();

      const updatedDevices = await refreshDevices();
      const activeTrack = stream.getVideoTracks()[0];
      const activeSettings = activeTrack?.getSettings?.() || {};
      if (activeSettings.deviceId) {
        setSelectedDeviceId(activeSettings.deviceId);
      } else if (updatedDevices.cameras?.length && !overrideDeviceId) {
        setSelectedDeviceId(updatedDevices.cameras[0].deviceId);
      }
    } catch (err) {
      const mapped = mapCameraError(err);
      setCameraError(mapped);
      setIsStreaming(false);
    }
  };

  const handleSwitchCamera = async () => {
    if (cameras.length > 1) {
      const currentIdx = cameras.findIndex((c) => c.deviceId === selectedDeviceId);
      const nextCam = cameras[(currentIdx + 1) % cameras.length];
      setSelectedDeviceId(nextCam.deviceId);
      const nextFacing = nextCam.facingGuess === 'environment' ? 'environment' : 'user';
      setFacingMode(nextFacing);
      if (isStreaming) {
        await handleStartCamera(nextCam.deviceId, nextFacing);
      }
      return;
    }
    const toggledFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(toggledFacing);
    if (isStreaming) {
      await handleStartCamera('', toggledFacing);
    }
  };

  const handleSetFacingCamera = async (targetFacing) => {
    setFacingMode(targetFacing);
    const matchingCam = cameras.find((c) => c.facingGuess === targetFacing);
    const nextDeviceId = matchingCam ? matchingCam.deviceId : '';
    setSelectedDeviceId(nextDeviceId);
    await handleStartCamera(nextDeviceId, targetFacing);
  };

  const handleCaptureFace = async () => {
    const videoEl = videoRef.current;
    if (!videoEl || !isStreaming) {
      setStatusBanner({
        type: 'warning',
        title: 'Camera Not Active',
        text: 'Click "Start Camera" first or upload a photo snapshot below.'
      });
      return;
    }
    setStatusBanner({ type: 'info', title: 'Capturing Frame...', text: 'Extracting 128-D facial signature...' });
    const brightness = computeFrameBrightness(videoEl);
    const { count, detections, primaryFace, primaryDescriptor } = await detectFacesAndDescriptors(videoEl, {
      accurate: true
    });

    if (count === 0 || !primaryDescriptor) {
      setStatusBanner({
        type: 'error',
        title: 'No Face Detected',
        text: 'Center a single face cleanly in the frame before capturing.'
      });
      return;
    }
    if (count > 1) {
      setStatusBanner({
        type: 'warning',
        title: 'Multiple Faces Detected',
        text: 'Ensure only one person is visible when capturing.'
      });
      return;
    }

    drawFaceHudOverlay(canvasRef.current, videoEl, detections, {
      status: 'scanning',
      label: 'Verifying Capture...',
      mirrored: facingMode === 'user'
    });
    const liveness = livenessRef.current.update(primaryFace);
    await submitDescriptorVerification({
      descriptor: primaryDescriptor,
      livenessState: { ...liveness, verified: liveness.verified || cameraSettings?.requireLiveness === false },
      brightness,
      autoMark: false
    });
  };

  const handleCommitManualOrCapturedMark = async () => {
    if (!pendingCapture?.descriptor) {
      if (isStreaming) {
        setStatusBanner({
          type: 'info',
          title: 'Capture Required',
          text: 'Capture a face first, then click Mark Attendance.'
        });
      }
      return;
    }
    setSubmittingMark(true);
    try {
      await submitDescriptorVerification({
        descriptor: pendingCapture.descriptor,
        livenessState: pendingCapture.livenessState,
        brightness: pendingCapture.brightness,
        autoMark: true
      });
    } finally {
      setSubmittingMark(false);
    }
  };

  const handlePhotoSnapshotUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setStatusBanner({ type: 'info', title: 'Scanning Snapshot...', text: 'Loading neural descriptors from photo...' });
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = async () => {
      try {
        const brightness = computeFrameBrightness(img);
        const { count, primaryDescriptor } = await detectFacesAndDescriptors(img, { accurate: true });
        if (count === 0 || !primaryDescriptor) {
          setStatusBanner({
            type: 'error',
            title: 'No Face Found in Snapshot',
            text: 'Upload a clear, front-facing portrait photograph.'
          });
          return;
        }
        await submitDescriptorVerification({
          descriptor: primaryDescriptor,
          livenessState: { verified: cameraSettings?.requireLiveness === false, blinkDetected: false, motionScore: 0 },
          brightness,
          autoMark: false
        });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.src = objectUrl;
  };

  const cardBg = isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-orange-100 text-slate-900';
  const subCardBg = isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-orange-50/50 border-orange-100';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';
  const selectCls = isDark
    ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-orange-500'
    : 'bg-white border-slate-200 text-slate-800 focus:border-brand-coral';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 7 Cols: Live AI Camera Preview & Controls */}
      <div className={`lg:col-span-7 rounded-2xl border shadow-sm overflow-hidden ${cardBg}`}>
        {/* Top Toolbar */}
        <div className={`p-4 border-b flex flex-wrap items-center justify-between gap-3 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${isStreaming ? 'bg-emerald-500/15 text-emerald-500' : 'bg-brand-coral/15 text-brand-coral'}`}>
              {mode === 'face_mobile' ? <Smartphone className="w-5 h-5" /> : <ScanFace className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base">
                {mode === 'face_mobile' ? 'Mobile Camera AI Scanner' : 'AI Face Recognition Kiosk'}
              </h3>
              <p className={`text-xs ${mutedText}`}>
                {modelsLoading
                  ? 'Loading local ResNet-34 face weights...'
                  : modelsError
                    ? 'AI Model Error'
                    : isStreaming
                      ? 'Live Neural Pipeline Active'
                      : `${cameras.length} camera device(s) detected`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Session"
              value={session}
              onChange={(e) => setSession(e.target.value)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${selectCls}`}
            >
              <option value="Daily">Daily Session</option>
              <option value="Morning">Morning Session</option>
              <option value="Afternoon">Afternoon Session</option>
            </select>

            {canRecognizeTeachers && (
              <select
                aria-label="Recognition Target"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${selectCls}`}
              >
                <option value="auto">Students + Teachers</option>
                <option value="student">Students Only</option>
                <option value="teacher">Teachers Only</option>
              </select>
            )}

            <select
              aria-label="Attendance Status Rule"
              value={statusOverride}
              onChange={(e) => setStatusOverride(e.target.value)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold outline-none ${selectCls}`}
            >
              <option value="auto">Auto Present / Late</option>
              <option value="Present">Force Present</option>
              <option value="Late">Force Late</option>
            </select>
          </div>
        </div>

        {/* Camera Viewport HUD */}
        <div className="relative bg-slate-950 aspect-[16/10] sm:aspect-video flex items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`w-full h-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''} ${isStreaming ? 'opacity-100' : 'opacity-0'}`}
          />
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          />

          {/* Futuristic Animated Radar Line while Streaming */}
          {isStreaming && (
            <div
              className="pointer-events-none absolute inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-cyan-400 to-transparent opacity-75 animate-pulse"
              style={{ top: '42%' }}
            />
          )}

          {/* Top Live Telemetry Pills */}
          <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold backdrop-blur-md border flex items-center gap-1.5 ${
                  modelsReady
                    ? 'bg-emerald-950/75 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-900/80 text-amber-300 border-amber-500/40'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                {modelsLoading ? 'Loading AI...' : modelsReady ? 'AI Models Ready' : 'AI Offline'}
              </span>

              {isStreaming && (
                <>
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-950/75 text-slate-200 border border-slate-700 backdrop-blur-md flex items-center gap-1">
                    <Users className="w-3 h-3 text-cyan-400" />
                    Faces: {frameMetrics.facesCount}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold backdrop-blur-md border flex items-center gap-1 ${
                      frameMetrics.brightness < 35
                        ? 'bg-amber-950/80 text-amber-300 border-amber-500/50'
                        : 'bg-slate-950/75 text-slate-200 border-slate-700'
                    }`}
                  >
                    <Sun className="w-3 h-3 text-amber-400" />
                    Light: {frameMetrics.brightness}
                  </span>
                </>
              )}
            </div>

            {isStreaming && (
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold backdrop-blur-md border flex items-center gap-1 ${
                  frameMetrics.livenessVerified || cameraSettings?.requireLiveness === false
                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/50'
                    : 'bg-amber-950/80 text-amber-300 border-amber-500/50'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                {cameraSettings?.requireLiveness === false
                  ? 'Liveness Optional'
                  : frameMetrics.livenessVerified
                    ? 'Liveness Verified'
                    : 'Blink / Move Slightly'}
              </span>
            )}
          </div>

          {/* Idle / Error Overlay when Camera Stopped */}
          {!isStreaming && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900">
              {cameraError ? (
                <div className="max-w-md space-y-3">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                    <AlertTriangle className="w-7 h-7" />
                  </div>
                  <h4 className="text-white font-bold text-base">Camera Unavailable on This Device</h4>
                  <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">{cameraError.message}</p>
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleStartCamera()}
                      className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"
                    >
                      Retry Camera
                    </button>
                    <button
                      type="button"
                      onClick={onSwitchToManual}
                      className="px-4 py-2 rounded-xl bg-brand-coral hover:bg-orange-600 text-white text-xs font-bold transition flex items-center gap-1.5"
                    >
                      <Hand className="w-3.5 h-3.5" />
                      Switch to Manual Attendance
                    </button>
                  </div>
                </div>
              ) : (
                <div className="max-w-md space-y-3">
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                    <Camera className="w-8 h-8" />
                  </div>
                  <h4 className="text-white font-bold text-lg">Ready for AI Biometric Check-In</h4>
                  <p className="text-slate-400 text-xs sm:text-sm">
                    Works seamlessly with laptop webcams, external USB cameras, and Android/iPhone front &amp; rear lenses.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleStartCamera()}
                      disabled={modelsLoading}
                      className="px-5 py-2.5 rounded-xl bg-brand-coral hover:bg-orange-600 disabled:opacity-60 text-white text-sm font-bold shadow-lg shadow-orange-500/25 transition flex items-center gap-2"
                    >
                      <Camera className="w-4 h-4" />
                      Start Camera
                    </button>
                    <button
                      type="button"
                      onClick={onSwitchToManual}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold border border-slate-700 transition"
                    >
                      Manual Fallback
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Camera Controls Bar */}
        <div className="p-4 space-y-3">
          {/* Device Selector Row */}
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <div className="flex-1 flex items-center gap-2">
              <select
                aria-label="Select Camera Device"
                value={selectedDeviceId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedDeviceId(id);
                  if (isStreaming) handleStartCamera(id, facingMode);
                }}
                className={`w-full px-3 py-2 rounded-xl border text-xs sm:text-sm font-medium outline-none ${selectCls}`}
              >
                {cameras.length === 0 ? (
                  <option value="">Default / Auto-Detect Camera</option>
                ) : (
                  cameras.map((cam) => (
                    <option key={cam.deviceId || cam.label} value={cam.deviceId}>
                      {cam.label}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={refreshDevices}
                title="Refresh connected cameras"
                className={`p-2 rounded-xl border transition ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`}
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer select-none px-2">
              <input
                type="checkbox"
                checked={autoMarkEnabled}
                onChange={(e) => setAutoMarkEnabled(e.target.checked)}
                className="rounded text-brand-coral focus:ring-brand-coral"
              />
              Auto-Mark Live Match
            </label>
          </div>

          {/* All Required Action Buttons */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleStartCamera()}
              disabled={modelsLoading}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition flex items-center gap-1.5"
            >
              <Camera className="w-3.5 h-3.5" />
              Start Camera
            </button>

            <button
              type="button"
              onClick={handleSwitchCamera}
              className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`}
            >
              <SwitchCamera className="w-3.5 h-3.5 text-cyan-500" />
              Switch Camera
            </button>

            <button
              type="button"
              onClick={() => handleSetFacingCamera('user')}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                facingMode === 'user'
                  ? 'border-brand-coral bg-brand-coral/10 text-brand-coral'
                  : isDark
                    ? 'border-slate-700 hover:bg-slate-800'
                    : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              Front Camera
            </button>

            <button
              type="button"
              onClick={() => handleSetFacingCamera('environment')}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                facingMode === 'environment'
                  ? 'border-brand-coral bg-brand-coral/10 text-brand-coral'
                  : isDark
                    ? 'border-slate-700 hover:bg-slate-800'
                    : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              Back Camera
            </button>

            <button
              type="button"
              onClick={stopCamera}
              disabled={!isStreaming}
              className="px-3 py-2 rounded-xl bg-rose-600/15 text-rose-500 hover:bg-rose-600/25 disabled:opacity-40 text-xs font-bold transition flex items-center gap-1.5"
            >
              <CameraOff className="w-3.5 h-3.5" />
              Stop Camera
            </button>

            <button
              type="button"
              onClick={handleCaptureFace}
              disabled={!modelsReady || !isStreaming}
              className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 disabled:opacity-40 text-white text-xs font-bold transition flex items-center gap-1.5"
            >
              <ScanFace className="w-3.5 h-3.5" />
              Capture Face
            </button>

            <button
              type="button"
              onClick={handleCommitManualOrCapturedMark}
              disabled={!pendingCapture || submittingMark}
              className="px-3.5 py-2 rounded-xl bg-brand-coral hover:bg-orange-600 disabled:opacity-40 text-white text-xs font-bold transition flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {submittingMark ? 'Marking...' : 'Mark Attendance'}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture={facingMode}
              onChange={handlePhotoSnapshotUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!modelsReady}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-slate-200 hover:bg-slate-50'}`}
            >
              <Upload className="w-3.5 h-3.5" />
              Snapshot / Photo Check-In
            </button>
          </div>
        </div>
      </div>

      {/* Right 5 Cols: Identity Verification Result & Live Status Card */}
      <div className="lg:col-span-5 space-y-5">
        {/* Green / Alert Verification Banner */}
        <div className={`rounded-2xl border p-5 shadow-sm ${cardBg}`}>
          <h4 className="font-bold text-sm uppercase tracking-wider mb-3 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            Live Face Verification Result
          </h4>

          {verifiedMatch ? (
            <div className="rounded-2xl border-2 border-emerald-500/60 bg-emerald-500/10 p-4 space-y-4">
              <div className="flex items-start gap-4">
                {verifiedMatch.profileImage ? (
                  <img
                    src={verifiedMatch.profileImage}
                    alt={verifiedMatch.name}
                    className="w-16 h-16 rounded-2xl object-cover border-2 border-emerald-400 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-emerald-600 text-white font-bold text-xl flex items-center justify-center shrink-0">
                    {verifiedMatch.name?.charAt(0)}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500 text-white text-[11px] font-bold uppercase">
                      {verifiedMatch.alreadyMarked ? 'Already Marked' : verifiedMatch.marked ? 'Verified & Marked' : 'Ready to Mark'}
                    </span>
                    <span className="text-emerald-500 font-extrabold text-sm">{verifiedMatch.confidence}% Match</span>
                  </div>
                  <h3 className="font-extrabold text-lg mt-1 truncate">{verifiedMatch.name}</h3>
                  <p className={`text-xs ${mutedText}`}>
                    ID: <span className="font-semibold">{verifiedMatch.code}</span> • {verifiedMatch.classGrade}
                    {verifiedMatch.section ? ` (${verifiedMatch.section})` : ''}
                  </p>
                </div>
              </div>

              <div className={`grid grid-cols-3 gap-2 pt-2 border-t text-center text-xs ${isDark ? 'border-emerald-500/20' : 'border-emerald-200'}`}>
                <div>
                  <span className={`block text-[10px] uppercase ${mutedText}`}>Status</span>
                  <span className="font-bold text-emerald-500">{verifiedMatch.status || 'Present'}</span>
                </div>
                <div>
                  <span className={`block text-[10px] uppercase ${mutedText}`}>Angle</span>
                  <span className="font-bold">{verifiedMatch.matchedAngle}</span>
                </div>
                <div>
                  <span className={`block text-[10px] uppercase ${mutedText}`}>Time</span>
                  <span className="font-bold">{verifiedMatch.checkInTime || 'Now'}</span>
                </div>
              </div>

              {pendingCapture && !verifiedMatch.marked && !verifiedMatch.alreadyMarked && (
                <button
                  type="button"
                  onClick={handleCommitManualOrCapturedMark}
                  disabled={submittingMark}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm transition flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Confirm &amp; Mark Attendance
                </button>
              )}
            </div>
          ) : (
            <div className={`rounded-2xl border p-6 text-center ${subCardBg}`}>
              <ScanFace className={`w-10 h-10 mx-auto mb-2 ${hudStatus === 'error' ? 'text-rose-500' : 'text-cyan-500'}`} />
              <p className="font-semibold text-sm">Awaiting Face Verification</p>
              <p className={`text-xs mt-1 ${mutedText}`}>
                Stand centered in good lighting and blink naturally. Verified identity cards appear here instantaneously.
              </p>
            </div>
          )}

          {statusBanner && (
            <div
              className={`mt-4 p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                statusBanner.type === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                  : statusBanner.type === 'warning'
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-600 dark:text-amber-300'
                    : statusBanner.type === 'error'
                      ? 'bg-rose-500/10 border-rose-500/40 text-rose-600 dark:text-rose-300'
                      : 'bg-cyan-500/10 border-cyan-500/40 text-cyan-600 dark:text-cyan-300'
              }`}
            >
              {statusBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-bold">{statusBanner.title}</p>
                <p className="opacity-90 mt-0.5">{statusBanner.text}</p>
              </div>
            </div>
          )}
        </div>

        {/* Security & Anti-Spoofing Checklist */}
        <div className={`rounded-2xl border p-5 shadow-sm space-y-3 ${cardBg}`}>
          <h4 className="font-bold text-sm">Active Safeguards</h4>
          <ul className={`text-xs space-y-2 ${mutedText}`}>
            <li className="flex items-center justify-between">
              <span>Match Confidence Threshold</span>
              <span className="font-bold text-emerald-500">{cameraSettings?.minConfidenceThreshold || 72}% min</span>
            </li>
            <li className="flex items-center justify-between">
              <span>Anti-Spoofing Liveness</span>
              <span className="font-bold">{cameraSettings?.requireLiveness === false ? 'Optional' : 'Blink + Motion Required'}</span>
            </li>
            <li className="flex items-center justify-between">
              <span>Duplicate Session Protection</span>
              <span className="font-bold text-cyan-500">Enforced ({session})</span>
            </li>
            <li className="flex items-center justify-between">
              <span>Unavailable Camera Fallback</span>
              <button type="button" onClick={onSwitchToManual} className="font-bold text-brand-coral hover:underline">
                Open Manual Mode →
              </button>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
