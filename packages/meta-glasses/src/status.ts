import type { NativeStatus } from './native';
import type {
  CameraState,
  GlassesStatus,
  PermissionState,
  RegistrationState,
  SessionState,
  UpdateRequired,
} from './types';

const pick = <T extends string>(
  value: string,
  allowed: readonly T[],
  fallback: T
): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

const REGISTRATION = [
  'unavailable',
  'available',
  'registering',
  'registered',
  'unregistering',
] as const;
const SESSION = [
  'idle',
  'starting',
  'started',
  'paused',
  'stopping',
  'stopped',
] as const;
const CAMERA = [
  'stopped',
  'waitingForDevice',
  'starting',
  'streaming',
  'paused',
  'stopping',
] as const;
const PERMISSION = ['granted', 'denied', 'unknown'] as const;
const UPDATE = ['none', 'firmware', 'glassesApp', 'sdk'] as const;

/** Narrows the native snapshot to typed states; unknown values fall back to the safe one. */
export function parseStatus(raw: NativeStatus): GlassesStatus {
  const registration: RegistrationState = pick(
    raw.registration,
    REGISTRATION,
    'unavailable'
  );
  const cameraPermission: PermissionState = pick(
    raw.cameraPermission,
    PERMISSION,
    'unknown'
  );
  const updateRequired: UpdateRequired = pick(
    raw.updateRequired,
    UPDATE,
    'none'
  );
  return {
    configured: raw.configured,
    registration,
    devices: raw.devices,
    activeDevice: raw.activeDevice,
    session: pick<SessionState>(raw.session, SESSION, 'idle'),
    camera: pick<CameraState>(raw.camera, CAMERA, 'stopped'),
    cameraPermission,
    updateRequired,
    detail: raw.detail,
    mock: raw.mock,
    ready:
      raw.configured &&
      registration === 'registered' &&
      cameraPermission === 'granted' &&
      raw.activeDevice &&
      updateRequired === 'none',
  };
}

/** A status for platforms without the native module. */
export const UNSUPPORTED_STATUS: GlassesStatus = {
  configured: false,
  registration: 'unavailable',
  devices: 0,
  activeDevice: false,
  session: 'idle',
  camera: 'stopped',
  cameraPermission: 'unknown',
  updateRequired: 'none',
  detail: 'Esta app no tiene la integración nativa con los lentes Meta.',
  mock: false,
  ready: false,
};

/** Meta AI's registration and permission callbacks carry this query parameter. */
export const isMetaAiCallback = (url: string): boolean =>
  /[?&]metaWearablesAction=/.test(url);
