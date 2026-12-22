import type { LinkingLike } from '../glasses';
import { vi } from 'vitest';
import type { NativeFrame, NativePhoto, NativeStatus, Spec } from '../native';

export const status = (
  overrides: Partial<NativeStatus> = {}
): NativeStatus => ({
  configured: true,
  registration: 'registered',
  devices: 1,
  activeDevice: true,
  session: 'idle',
  camera: 'stopped',
  cameraPermission: 'granted',
  updateRequired: 'none',
  detail: 'Lentes: listos.',
  mock: false,
  ...overrides,
});

export const photo = (overrides: Partial<NativePhoto> = {}): NativePhoto => ({
  uri: 'file:///tmp/meta-glasses-1.jpg',
  base64: '',
  width: 1024,
  height: 768,
  bytes: 120000,
  originalWidth: 3024,
  originalHeight: 4032,
  latencyMs: 480,
  timestamp: 1765800000000,
  ...overrides,
});

type Listener = (s: NativeStatus) => void;
type FrameListener = (f: NativeFrame) => void;

/** A fake native Spec: every method is a vi.fn with a sensible default. */
export function fakeNative(
  overrides: Partial<Record<keyof Spec, unknown>> = {}
) {
  const listeners = new Set<Listener>();
  const frameListeners = new Set<FrameListener>();
  const native = {
    isSupported: vi.fn(() => true),
    configure: vi.fn(async () => status()),
    getStatus: vi.fn(async () => status()),
    register: vi.fn(async () => undefined),
    unregister: vi.fn(async () => undefined),
    handleUrl: vi.fn(async () => true),
    requestCameraPermission: vi.fn(async () => 'granted'),
    connect: vi.fn(async () => undefined),
    startCamera: vi.fn(async () => undefined),
    capturePhoto: vi.fn(async () => photo()),
    startPreview: vi.fn(async () => undefined),
    stopPreview: vi.fn(async () => undefined),
    stopCamera: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    getAudioRoute: vi.fn(async () => ({
      output: 'BluetoothHFP',
      outputName: 'Ray-Ban Meta',
      input: 'BluetoothHFP',
      inputName: 'Ray-Ban Meta',
      bluetooth: true,
    })),
    enableMock: vi.fn(async () => undefined),
    disableMock: vi.fn(async () => undefined),
    onFrame: (listener: FrameListener) => {
      frameListeners.add(listener);
      return { remove: () => frameListeners.delete(listener) };
    },
    onStatusChange: (listener: Listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    ...overrides,
  };
  const emit = (s: NativeStatus) => listeners.forEach((l) => l(s));
  const emitFrame = (f: NativeFrame) => frameListeners.forEach((l) => l(f));

  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- fakes are jest-style mocks
    native: native as unknown as Spec & Record<keyof Spec, any>,
    emit,
    emitFrame,
    listeners,
    frameListeners,
  };
}

export function fakeLinking(initialUrl: string | null = null): {
  linking: LinkingLike;
  open(url: string): void;
} {
  const handlers: Array<(e: { url: string }) => void> = [];
  return {
    linking: {
      getInitialURL: vi.fn(async () => initialUrl),
      addEventListener: vi.fn(
        (_type: 'url', handler: (e: { url: string }) => void) => {
          handlers.push(handler);
          return { remove: vi.fn() };
        }
      ),
    },
    open: (url: string) => handlers.forEach((h) => h({ url })),
  };
}
