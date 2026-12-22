import { MetaGlassesError, RETRYABLE, toMetaGlassesError } from './errors';
import type { CameraOptions, CaptureOptions, PreviewOptions } from './types';

export const DEFAULTS = {
  quality: 'medium',
  frameRate: 15,
  timeoutMs: 20_000,
  maxSide: 1024,
  jpegQuality: 0.7,
  includeBase64: false,
  retries: 1,
} as const;

export const PREVIEW_DEFAULTS = {
  fps: 5,
  maxSide: 480,
  jpegQuality: 0.5,
  includeBase64: false,
} as const;

const FRAME_RATES = [2, 7, 15, 24, 30];

export function cameraArgs(options: CameraOptions = {}) {
  const quality = options.quality ?? DEFAULTS.quality;
  const frameRate = options.frameRate ?? DEFAULTS.frameRate;
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
  if (!['low', 'medium', 'high'].includes(quality)) {
    throw new MetaGlassesError(
      'CAMERA_FAILED',
      `quality must be low, medium or high (got "${quality}").`
    );
  }
  if (!FRAME_RATES.includes(frameRate)) {
    throw new MetaGlassesError(
      'CAMERA_FAILED',
      `frameRate must be one of ${FRAME_RATES.join(', ')} (got ${frameRate}).`
    );
  }
  if (!(timeoutMs > 0)) {
    throw new MetaGlassesError(
      'CAMERA_FAILED',
      'timeoutMs must be greater than 0.'
    );
  }
  return { quality, frameRate, timeoutMs };
}

export function captureArgs(options: CaptureOptions = {}) {
  const maxSide = Math.round(options.maxSide ?? DEFAULTS.maxSide);
  const jpegQuality = options.jpegQuality ?? DEFAULTS.jpegQuality;
  const retries = options.retries ?? DEFAULTS.retries;
  if (!(maxSide >= 64)) {
    throw new MetaGlassesError(
      'CAPTURE_FAILED',
      'maxSide must be at least 64 px.'
    );
  }
  if (!(jpegQuality > 0 && jpegQuality <= 1)) {
    throw new MetaGlassesError(
      'CAPTURE_FAILED',
      'jpegQuality must be in (0, 1].'
    );
  }
  if (!Number.isInteger(retries) || retries < 0 || retries > 5) {
    throw new MetaGlassesError(
      'CAPTURE_FAILED',
      'retries must be an integer from 0 to 5.'
    );
  }
  return {
    ...cameraArgs(options),
    maxSide,
    jpegQuality,
    includeBase64: options.includeBase64 ?? DEFAULTS.includeBase64,
    retries,
  };
}

/**
 * Runs `attempt` up to 1 + retries times while it fails with a retryable code
 * (the glasses dropped the photo or answered late). Other errors surface at once.
 */
export async function withRetries<T>(
  retries: number,
  attempt: (n: number) => Promise<T>
): Promise<{ value: T; attempts: number }> {
  for (let n = 1; ; n++) {
    try {
      return { value: await attempt(n), attempts: n };
    } catch (e) {
      const error = toMetaGlassesError(e);
      if (n > retries || !RETRYABLE.has(error.code)) throw error;
    }
  }
}

export function previewArgs(options: PreviewOptions = {}) {
  const camera = cameraArgs(options);
  const fps = options.fps ?? PREVIEW_DEFAULTS.fps;
  const maxSide = options.maxSide ?? PREVIEW_DEFAULTS.maxSide;
  const jpegQuality = options.jpegQuality ?? PREVIEW_DEFAULTS.jpegQuality;
  if (!(fps >= 1 && fps <= 15)) {
    throw new MetaGlassesError(
      'CAMERA_FAILED',
      `fps must be between 1 and 15 (got ${fps}).`
    );
  }
  if (!(maxSide >= 64)) {
    throw new MetaGlassesError(
      'CAMERA_FAILED',
      `maxSide must be at least 64 (got ${maxSide}).`
    );
  }
  if (!(jpegQuality > 0 && jpegQuality <= 1)) {
    throw new MetaGlassesError(
      'CAMERA_FAILED',
      `jpegQuality must be in (0, 1] (got ${jpegQuality}).`
    );
  }
  return {
    ...camera,
    fps,
    maxSide,
    jpegQuality,
    includeBase64: options.includeBase64 ?? PREVIEW_DEFAULTS.includeBase64,
  };
}
