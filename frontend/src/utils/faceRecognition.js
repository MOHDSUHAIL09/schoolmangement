let faceApiModulePromise = null;
let modelsLoadedPromise = null;

/**
 * Lazy-load @vladmandic/face-api and its local neural weights from /face-models.
 */
export const loadFaceModels = async () => {
  if (!faceApiModulePromise) {
    faceApiModulePromise = import('@vladmandic/face-api');
  }
  const faceapi = await faceApiModulePromise;

  if (!modelsLoadedPromise) {
    modelsLoadedPromise = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri('/face-models'),
      faceapi.nets.ssdMobilenetv1.loadFromUri('/face-models'),
      faceapi.nets.faceLandmark68Net.loadFromUri('/face-models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('/face-models')
    ]).catch((err) => {
      modelsLoadedPromise = null;
      throw err;
    });
  }

  await modelsLoadedPromise;
  return faceapi;
};

/**
 * Inspect navigator.mediaDevices to list connected webcams & mobile cameras.
 */
export const detectVideoDevices = async () => {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    const isSecure = typeof window !== 'undefined' && window.isSecureContext;
    return {
      supported: false,
      cameras: [],
      code: isSecure ? 'UNSUPPORTED_BROWSER' : 'HTTPS_REQUIRED',
      error: isSecure
        ? 'Camera API is unavailable in this browser.'
        : 'Camera access requires HTTPS or localhost. Use Manual Attendance or open via HTTPS.'
    };
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras = devices
      .filter((d) => d.kind === 'videoinput')
      .map((d, index) => {
        const lower = (d.label || '').toLowerCase();
        let facingGuess = 'unknown';
        if (lower.includes('front') || lower.includes('user') || lower.includes('facetime')) {
          facingGuess = 'user';
        } else if (lower.includes('back') || lower.includes('rear') || lower.includes('environment')) {
          facingGuess = 'environment';
        }
        return {
          deviceId: d.deviceId,
          label: d.label || `Camera ${index + 1}`,
          facingGuess
        };
      });

    return { supported: true, cameras, error: null, code: null };
  } catch (err) {
    return {
      supported: false,
      cameras: [],
      code: 'ENUMERATION_FAILED',
      error: err?.message || 'Unable to inspect attached video devices.'
    };
  }
};

/**
 * Derive device metadata (Desktop / Mobile / Tablet + Browser) for attendance audit records.
 */
export const detectClientDeviceMeta = (selectedCamera = null, facingMode = 'user') => {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  let deviceType = 'Desktop';
  if (/iPad|Tablet/i.test(ua)) deviceType = 'Tablet';
  else if (/Android|iPhone|iPod|Mobile/i.test(ua)) deviceType = 'Mobile';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  return {
    deviceId: selectedCamera?.deviceId || '',
    label: selectedCamera?.label || (facingMode === 'environment' ? 'Back Camera' : 'Front Camera'),
    facingMode,
    deviceType,
    browser
  };
};

/**
 * Format DOM camera errors cleanly for non-technical school staff.
 */
export const mapCameraError = (err) => {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      code: 'PERMISSION_DENIED',
      message:
        'Camera permission was denied. Allow camera access in your browser site settings or switch immediately to Manual Attendance.'
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return {
      code: 'NO_CAMERA',
      message:
        'No usable camera was detected on this device or the requested camera lens is unavailable. Use Manual Attendance anytime.'
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      code: 'CAMERA_IN_USE',
      message:
        'Your camera is currently occupied by another application (Zoom, Meet, or another tab). Close the other app or use Manual Attendance.'
    };
  }
  if (name === 'SecurityError') {
    return {
      code: 'HTTPS_REQUIRED',
      message: 'Browser blocked camera access on this origin. Use HTTPS/localhost or switch to Manual Attendance.'
    };
  }
  return {
    code: 'CAMERA_ERROR',
    message: err?.message || 'Unable to initialize camera. You can always mark attendance using Manual Mode.'
  };
};

/**
 * Start a webcam/mobile camera stream with graceful constraint fallback.
 */
export const startCameraStream = async ({ deviceId = '', facingMode = 'user' } = {}) => {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('Camera API unavailable'), { name: 'SecurityError' });
  }

  const attempts = [];
  if (deviceId) {
    attempts.push({
      video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
  }
  attempts.push({
    video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false
  });
  attempts.push({ video: true, audio: false });

  let lastError = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      return stream;
    } catch (err) {
      lastError = err;
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError' || err?.name === 'NotReadableError') {
        break;
      }
    }
  }
  throw lastError || new Error('Camera unavailable');
};

/**
 * Cleanly release all tracks on a MediaStream.
 */
export const stopCameraStream = (stream) => {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => track.stop());
  } catch {
    // Ignore already closed tracks
  }
};

let brightnessCanvas = null;

/**
 * Sample average luminance (0-255) from a video or image element for poor-lighting warnings.
 */
export const computeFrameBrightness = (sourceEl) => {
  if (!sourceEl || typeof document === 'undefined') return 128;
  const width = sourceEl.videoWidth || sourceEl.naturalWidth || sourceEl.width || 0;
  const height = sourceEl.videoHeight || sourceEl.naturalHeight || sourceEl.height || 0;
  if (!width || !height) return 128;

  if (!brightnessCanvas) {
    brightnessCanvas = document.createElement('canvas');
  }
  brightnessCanvas.width = 48;
  brightnessCanvas.height = 36;
  const ctx = brightnessCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 128;

  ctx.drawImage(sourceEl, 0, 0, 48, 36);
  const { data } = ctx.getImageData(0, 0, 48, 36);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    total += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return Math.round(total / (data.length / 4));
};

const ptDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

const computeEyeAspectRatio = (eyePts) => {
  if (!eyePts || eyePts.length < 6) return 0.3;
  const v1 = ptDist(eyePts[1], eyePts[5]);
  const v2 = ptDist(eyePts[2], eyePts[4]);
  const h = ptDist(eyePts[0], eyePts[3]) || 1;
  return (v1 + v2) / (2 * h);
};

/**
 * Stateful anti-spoofing liveness tracker checking eye blinks (EAR) & natural head micro-motion.
 */
export const createLivenessTracker = () => {
  let earBaseline = 0;
  let minEar = 1;
  let maxEar = 0;
  let blinkDetected = false;
  let motionScore = 0;
  let prevNose = null;
  let sampleCount = 0;

  const reset = () => {
    earBaseline = 0;
    minEar = 1;
    maxEar = 0;
    blinkDetected = false;
    motionScore = 0;
    prevNose = null;
    sampleCount = 0;
  };

  const update = (detection) => {
    if (!detection?.landmarks) return getStatus();
    const positions = detection.landmarks.positions;
    if (!positions || positions.length < 68) return getStatus();

    const leftEye = positions.slice(36, 42);
    const rightEye = positions.slice(42, 48);
    const ear = (computeEyeAspectRatio(leftEye) + computeEyeAspectRatio(rightEye)) / 2;

    sampleCount += 1;
    minEar = Math.min(minEar, ear);
    maxEar = Math.max(maxEar, ear);
    earBaseline = earBaseline ? earBaseline * 0.8 + ear * 0.2 : ear;

    if (ear < 0.225 || maxEar - minEar > 0.045) {
      blinkDetected = true;
    }

    const boxWidth = detection.detection?.box?.width || 120;
    const nose = positions[30];
    if (prevNose && nose) {
      const shift = Math.hypot(nose.x - prevNose.x, nose.y - prevNose.y) / Math.max(1, boxWidth);
      if (shift > 0.008 && shift < 0.28) {
        motionScore = Math.min(100, motionScore + shift * 140);
      }
    }
    prevNose = nose ? { x: nose.x, y: nose.y } : null;

    return getStatus();
  };

  const getStatus = () => {
    const verified = blinkDetected || (sampleCount >= 3 && motionScore >= 3.5);
    return {
      verified,
      blinkDetected,
      motionScore: Math.round(motionScore * 10) / 10,
      sampleCount
    };
  };

  return { reset, update, getStatus };
};

/**
 * Run face detection + 68 landmarks + 128-D embedding extraction on a video or image element.
 */
export const detectFacesAndDescriptors = async (sourceEl, { accurate = false } = {}) => {
  const faceapi = await loadFaceModels();
  const options = accurate
    ? new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45 })
    : new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.48 });

  let rawDetections = await faceapi
    .detectAllFaces(sourceEl, options)
    .withFaceLandmarks()
    .withFaceDescriptors();

  // Retry once with SSD MobileNet for static uploaded images if TinyFaceDetector missed small faces
  if ((!rawDetections || rawDetections.length === 0) && !accurate) {
    rawDetections = await faceapi
      .detectAllFaces(sourceEl, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }))
      .withFaceLandmarks()
      .withFaceDescriptors();
  }

  const detections = (rawDetections || []).sort(
    (a, b) => (b.detection?.box?.width || 0) * (b.detection?.box?.height || 0) - (a.detection?.box?.width || 0) * (a.detection?.box?.height || 0)
  );

  return {
    count: detections.length,
    detections,
    primaryFace: detections[0] || null,
    primaryDescriptor: detections[0]?.descriptor ? Array.from(detections[0].descriptor) : null,
    primaryScore: detections[0]?.detection?.score ? Math.round(detections[0].detection.score * 100) / 100 : 0
  };
};

/**
 * Render HUD bounding brackets, landmarks, and confidence label onto an overlay canvas.
 */
export const drawFaceHudOverlay = (
  canvasEl,
  sourceEl,
  detections = [],
  { status = 'scanning', label = '', mirrored = false } = {}
) => {
  if (!canvasEl || !sourceEl) return;
  const width = sourceEl.videoWidth || sourceEl.naturalWidth || sourceEl.clientWidth || 640;
  const height = sourceEl.videoHeight || sourceEl.naturalHeight || sourceEl.clientHeight || 480;
  if (!width || !height) return;

  if (canvasEl.width !== width) canvasEl.width = width;
  if (canvasEl.height !== height) canvasEl.height = height;

  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  if (!detections || detections.length === 0) return;

  const palette =
    status === 'verified'
      ? { stroke: '#10B981', glow: 'rgba(16, 185, 129, 0.35)', textBg: '#065F46' }
      : status === 'warning' || detections.length > 1
        ? { stroke: '#F59E0B', glow: 'rgba(245, 158, 11, 0.35)', textBg: '#78350F' }
        : status === 'error'
          ? { stroke: '#FF5E3A', glow: 'rgba(255, 94, 58, 0.35)', textBg: '#7F1D1D' }
          : { stroke: '#38BDF8', glow: 'rgba(56, 189, 248, 0.32)', textBg: '#0F172A' };

  detections.forEach((det, idx) => {
    const rawBox = det.detection?.box;
    if (!rawBox) return;

    const x = mirrored ? width - (rawBox.x + rawBox.width) : rawBox.x;
    const y = rawBox.y;
    const w = rawBox.width;
    const h = rawBox.height;
    const corner = Math.min(28, Math.max(14, w * 0.18));

    ctx.save();
    ctx.strokeStyle = palette.stroke;
    ctx.lineWidth = 3;
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = 12;

    // Draw sleek corner brackets instead of full noisy rectangle
    const drawCorner = (cx, cy, dx, dy) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * corner);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * corner, cy);
      ctx.stroke();
    };
    drawCorner(x, y, 1, 1);
    drawCorner(x + w, y, -1, 1);
    drawCorner(x, y + h, 1, -1);
    drawCorner(x + w, y + h, -1, -1);

    // Subtle 68-point facial landmark mesh dots
    const pts = det.landmarks?.positions || [];
    ctx.fillStyle = palette.stroke;
    ctx.shadowBlur = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const px = mirrored ? width - pts[i].x : pts[i].x;
      const py = pts[i].y;
      ctx.beginPath();
      ctx.arc(px, py, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Label pill above primary bounding box
    const badgeText = idx === 0 && label ? label : `Face #${idx + 1}`;
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    const textW = ctx.measureText(badgeText).width + 18;
    const badgeY = Math.max(8, y - 30);
    ctx.fillStyle = palette.textBg;
    ctx.beginPath();
    ctx.roundRect(x, badgeY, textW, 24, 6);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(badgeText, x + 9, badgeY + 16);
    ctx.restore();
  });
};
