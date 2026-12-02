import crypto from 'crypto';
import { ENV } from '../config/env.js';

const KEY_VERSION = 'v1-aes-256-gcm';

const getBiometricKey = () => {
  const secret =
    ENV.BIOMETRIC_ENCRYPTION_KEY ||
    process.env.BIOMETRIC_ENCRYPTION_KEY ||
    `${ENV.JWT_SECRET}:schoolsphere-biometric-vault`;
  return crypto.createHash('sha256').update(String(secret)).digest();
};

export const isValidDescriptor = (arr) =>
  Array.isArray(arr) &&
  arr.length === 128 &&
  arr.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 10);

export const encryptEmbeddings = (payload) => {
  const key = getBiometricKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const serialized = JSON.stringify(payload);
  let encrypted = cipher.update(serialized, 'utf8', 'base64');
  encrypted += cipher.final('base64');
  const authTag = cipher.getAuthTag().toString('base64');

  return {
    ciphertext: encrypted,
    iv: iv.toString('base64'),
    authTag,
    keyVersion: KEY_VERSION
  };
};

export const decryptEmbeddings = (enc) => {
  if (!enc?.ciphertext || !enc?.iv || !enc?.authTag) {
    throw new Error('Malformed encrypted biometric record');
  }
  const key = getBiometricKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(enc.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(enc.authTag, 'base64'));
  let decrypted = decipher.update(enc.ciphertext, 'base64', 'utf8');
  decrypted += decipher.final('utf8');
  return JSON.parse(decrypted);
};

export const euclideanDistance = (a, b) => {
  let sum = 0;
  for (let i = 0; i < 128; i += 1) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
};

export const cosineSimilarity = (a, b) => {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 128; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

export const distanceToConfidence = (dist) => {
  if (!Number.isFinite(dist)) return 0;
  const score = Math.max(0, Math.min(99.9, 100 - dist * 60));
  return Math.round(score * 10) / 10;
};

/**
 * Matches a 128-D probe descriptor against decrypted registered profiles.
 * Rejects weak or ambiguous matches cleanly to avoid false attendance marks.
 */
export const findBestFaceMatch = (probeDescriptor, cachedProfiles = [], minConfidencePct = 70) => {
  if (!isValidDescriptor(probeDescriptor) || cachedProfiles.length === 0) {
    return { matched: false, reason: cachedProfiles.length === 0 ? 'NO_PROFILES' : 'INVALID_DESCRIPTOR' };
  }

  let best = null;
  let secondBest = null;

  for (const item of cachedProfiles) {
    const embeddings = item.embeddings || [];
    let minPersonDist = Infinity;
    let maxPersonCosine = -1;
    let matchedAngle = 'Center';

    for (let idx = 0; idx < embeddings.length; idx += 1) {
      const refVec = embeddings[idx];
      if (!isValidDescriptor(refVec)) continue;
      const d = euclideanDistance(probeDescriptor, refVec);
      if (d < minPersonDist) {
        minPersonDist = d;
        maxPersonCosine = cosineSimilarity(probeDescriptor, refVec);
        matchedAngle = item.captureAngles?.[idx] || `Sample ${idx + 1}`;
      }
    }

    if (!Number.isFinite(minPersonDist)) continue;

    const candidate = {
      profile: item,
      distance: minPersonDist,
      cosine: maxPersonCosine,
      confidence: distanceToConfidence(minPersonDist),
      matchedAngle
    };

    if (!best || candidate.distance < best.distance) {
      secondBest = best;
      best = candidate;
    } else if (!secondBest || candidate.distance < secondBest.distance) {
      secondBest = candidate;
    }
  }

  if (!best) {
    return { matched: false, reason: 'NO_VALID_EMBEDDINGS' };
  }

  const maxAllowedDistance = Math.min(0.54, (100 - Math.max(60, Math.min(92, minConfidencePct))) / 60);
  if (best.distance > maxAllowedDistance || best.confidence < minConfidencePct || best.cosine < 0.7) {
    return {
      matched: false,
      reason: 'BELOW_THRESHOLD',
      bestDistance: Math.round(best.distance * 1000) / 1000,
      bestConfidence: best.confidence
    };
  }

  if (secondBest && best.distance > 0.35 && secondBest.distance - best.distance < 0.045) {
    return {
      matched: false,
      reason: 'AMBIGUOUS_MATCH',
      bestConfidence: best.confidence,
      secondConfidence: secondBest.confidence
    };
  }

  return {
    matched: true,
    profile: best.profile,
    distance: Math.round(best.distance * 1000) / 1000,
    cosine: Math.round(best.cosine * 1000) / 1000,
    confidence: best.confidence,
    matchedAngle: best.matchedAngle
  };
};
