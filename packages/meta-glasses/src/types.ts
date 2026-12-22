export type RegistrationState =
  'unavailable' | 'available' | 'registering' | 'registered' | 'unregistering';
export type SessionState =
  'idle' | 'starting' | 'started' | 'paused' | 'stopping' | 'stopped';
export type CameraState =
  | 'stopped'
  | 'waitingForDevice'
  | 'starting'
  | 'streaming'
  | 'paused'
  | 'stopping';
export type PermissionState = 'granted' | 'denied' | 'unknown';
export type UpdateRequired = 'none' | 'firmware' | 'glassesApp' | 'sdk';

export interface GlassesStatus {
  configured: boolean;
  registration: RegistrationState;
  devices: number;
  activeDevice: boolean;
  session: SessionState;
  camera: CameraState;
  cameraPermission: PermissionState;
  updateRequired: UpdateRequired;
  /** Actionable explanation of what is missing, in Spanish. */
  detail: string;
  mock: boolean;
  /** Derived: registered, permission granted and a pair of glasses ready. */
  ready: boolean;
}

export interface GlassesPhoto {
  uri: string;
  /** Only when `includeBase64` was requested. */
  base64?: string;
  width: number;
  height: number;
  bytes: number;
  originalWidth: number;
  originalHeight: number;
  latencyMs: number;
  timestamp: number;
  /** Captures it took (1 = first try). */
  attempts: number;
}

export type VideoQuality = 'low' | 'medium' | 'high';
export type FrameRate = 2 | 7 | 15 | 24 | 30;

export interface CameraOptions {
  /** low 360×640 · medium 504×896 · high 720×1280. Default medium. */
  quality?: VideoQuality;
  /** Default 15. */
  frameRate?: FrameRate;
  /** Default 20 000 ms. */
  timeoutMs?: number;
}

export interface CaptureOptions extends CameraOptions {
  /** Longest side of the returned JPEG in px; the original is kept if smaller. Default 1024. */
  maxSide?: number;
  /** JPEG quality 0–1. Default 0.7. */
  jpegQuality?: number;
  /** Also return the JPEG as base64 (for an upload or a vision model). Default false. */
  includeBase64?: boolean;
  /** Extra tries when the glasses drop a capture (Meta recommends a bounded retry). Default 1. */
  retries?: number;
}

export interface AudioRoute {
  output: string;
  outputName: string;
  input: string;
  inputName: string;
  bluetooth: boolean;
}
