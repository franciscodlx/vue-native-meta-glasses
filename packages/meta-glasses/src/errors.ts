export type MetaGlassesErrorCode =
  /** The native module is not linked, or this platform has no Meta SDK. */
  | 'NOT_SUPPORTED'
  /** The SDK could not be set up (iOS: MWDAT block missing in Info.plist). */
  | 'NOT_CONFIGURED'
  /** Android: the person denied Bluetooth (BLUETOOTH_CONNECT). */
  | 'BLUETOOTH_DENIED'
  /** The app is not authorized in Meta AI yet: call register(). */
  | 'NOT_REGISTERED'
  | 'REGISTRATION_FAILED'
  /** Camera permission for the glasses denied in Meta AI. */
  | 'PERMISSION_DENIED'
  /** No glasses connected, powered on and unfolded. */
  | 'NO_DEVICE'
  /** Firmware, glasses app or SDK update required (see status.updateRequired). */
  | 'UPDATE_REQUIRED'
  | 'SESSION_FAILED'
  | 'CAMERA_FAILED'
  | 'CAPTURE_FAILED'
  /** Another capture is in flight. */
  | 'BUSY'
  | 'TIMEOUT'
  /** The glasses refused because they are too hot or low on battery. */
  | 'DEVICE_HEALTH'
  /** Android: there is no foreground Activity to start the flow from. */
  | 'NO_ACTIVITY'
  /** enableMock() in a release build. */
  | 'MOCK_UNAVAILABLE'
  | 'UNKNOWN';

const KNOWN = new Set<MetaGlassesErrorCode>([
  'NOT_SUPPORTED',
  'NOT_CONFIGURED',
  'BLUETOOTH_DENIED',
  'NOT_REGISTERED',
  'REGISTRATION_FAILED',
  'PERMISSION_DENIED',
  'NO_DEVICE',
  'UPDATE_REQUIRED',
  'SESSION_FAILED',
  'CAMERA_FAILED',
  'CAPTURE_FAILED',
  'BUSY',
  'TIMEOUT',
  'DEVICE_HEALTH',
  'NO_ACTIVITY',
  'MOCK_UNAVAILABLE',
]);

/** Failures a new attempt can fix: the glasses dropped the photo or answered late. */
export const RETRYABLE: ReadonlySet<MetaGlassesErrorCode> = new Set([
  'CAPTURE_FAILED',
  'TIMEOUT',
]);

export class MetaGlassesError extends Error {
  readonly code: MetaGlassesErrorCode;

  constructor(
    code: MetaGlassesErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'MetaGlassesError';
    this.code = code;
  }
}

/** Turns a native promise rejection ({ code, message }) into a MetaGlassesError. */
export function toMetaGlassesError(error: unknown): MetaGlassesError {
  if (error instanceof MetaGlassesError) return error;
  const raw = (error ?? {}) as { code?: unknown; message?: unknown };
  const code =
    typeof raw.code === 'string' && KNOWN.has(raw.code as MetaGlassesErrorCode)
      ? (raw.code as MetaGlassesErrorCode)
      : 'UNKNOWN';
  const message =
    typeof raw.message === 'string' && raw.message.length > 0
      ? raw.message
      : String(error);
  return new MetaGlassesError(code, message, { cause: error });
}
