import { MetaGlassesError, toMetaGlassesError } from './errors';

/** Snapshot of everything the app needs to know before using the glasses (wire format). */
export interface NativeStatus {
  configured: boolean;
  /** unavailable · available · registering · registered · unregistering */
  registration: string;
  devices: number;
  activeDevice: boolean;
  /** idle · starting · started · paused · stopping · stopped */
  session: string;
  /** stopped · waitingForDevice · starting · streaming · paused · stopping */
  camera: string;
  /** granted · denied · unknown */
  cameraPermission: string;
  /** none · firmware · glassesApp · sdk */
  updateRequired: string;
  detail: string;
  mock: boolean;
}

export interface NativePhoto {
  uri: string;
  base64: string;
  width: number;
  height: number;
  bytes: number;
  originalWidth: number;
  originalHeight: number;
  latencyMs: number;
  timestamp: number;
}

export interface NativeFrame {
  /** file:// JPEG in the app's temporary directory (the last 30 are kept). */
  uri: string;
  /** Same JPEG as base64, only when requested (empty string otherwise). */
  base64: string;
  width: number;
  height: number;
  bytes: number;
  seq: number;
  timestamp: number;
}

export interface NativeAudioRoute {
  output: string;
  outputName: string;
  input: string;
  inputName: string;
  bluetooth: boolean;
}

/**
 * What the TypeScript API needs from the platform: the same shape as the React
 * Native TurboModule, so `glasses.ts` is identical in every framework of the
 * family and easy to fake in tests.
 */
export interface Spec {
  isSupported(): boolean;
  configure(): Promise<NativeStatus>;
  getStatus(): Promise<NativeStatus>;
  register(): Promise<void>;
  unregister(): Promise<void>;
  handleUrl(url: string): Promise<boolean>;
  requestCameraPermission(): Promise<string>;
  connect(timeoutMs: number): Promise<void>;
  startCamera(
    quality: string,
    frameRate: number,
    timeoutMs: number
  ): Promise<void>;
  capturePhoto(
    maxSide: number,
    jpegQuality: number,
    includeBase64: boolean,
    timeoutMs: number
  ): Promise<NativePhoto>;
  startPreview(
    fps: number,
    maxSide: number,
    jpegQuality: number,
    includeBase64: boolean,
    timeoutMs: number
  ): Promise<void>;
  stopPreview(): Promise<void>;
  stopCamera(): Promise<void>;
  disconnect(): Promise<void>;
  getAudioRoute(): Promise<NativeAudioRoute>;
  enableMock(imageUri: string): Promise<void>;
  disableMock(): Promise<void>;
  onStatusChange(listener: (status: NativeStatus) => void): { remove(): void };
  onFrame(listener: (frame: NativeFrame) => void): { remove(): void };
}

/** `(resultJson, errorCode, errorMessage)`: a result, or a code and a message. */
export type BridgeCallback = (
  result: string | null,
  code: string | null,
  message: string | null
) => void;

/**
 * The native classes in platforms/ios/src (Swift) and platforms/android/java (Kotlin), seen from
 * JavaScript: one call with JSON in and out, a status listener and Meta AI's callback URL.
 */
export interface Bridge {
  call(method: string, args: string, callback: BridgeCallback): void;
  setStatusListener(listener: ((statusJson: string) => void) | null): void;
  /** Live preview frames (JSON), while startPreview runs. */
  setFrameListener(listener: ((frameJson: string) => void) | null): void;
  handleUrl(url: string): Promise<boolean>;
}

/** Adapts the JSON bridge to [Spec]. */
export function fromBridge(bridge: Bridge): Spec {
  const invoke = <T>(method: string, args: object = {}): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      bridge.call(method, JSON.stringify(args), (result, code, message) => {
        if (code) {
          // Same shape as a React Native / Capacitor rejection; unknown codes become UNKNOWN.
          reject(toMetaGlassesError({ code, message: message ?? code }));
          return;
        }
        try {
          resolve(JSON.parse(result ?? 'null') as T);
        } catch {
          reject(
            new MetaGlassesError('UNKNOWN', `Respuesta inválida de ${method}`)
          );
        }
      });
    });

  const listeners = new Set<(status: NativeStatus) => void>();
  const onNative = (json: string) => {
    let status: NativeStatus;
    try {
      status = JSON.parse(json) as NativeStatus;
    } catch {
      return;
    }
    listeners.forEach((listener) => listener(status));
  };

  const frameListeners = new Set<(frame: NativeFrame) => void>();
  const onFrame = (json: string) => {
    let frame: NativeFrame;
    try {
      frame = JSON.parse(json) as NativeFrame;
    } catch {
      return;
    }
    frameListeners.forEach((listener) => listener(frame));
  };

  return {
    isSupported: () => true,
    configure: () => invoke('configure'),
    getStatus: () => invoke('getStatus'),
    register: () => invoke('register'),
    unregister: () => invoke('unregister'),
    handleUrl: (url) => bridge.handleUrl(url),
    requestCameraPermission: async () =>
      (await invoke<{ status: string }>('requestCameraPermission')).status,
    connect: (timeoutMs) => invoke('connect', { timeoutMs }),
    startCamera: (quality, frameRate, timeoutMs) =>
      invoke('startCamera', { quality, frameRate, timeoutMs }),
    capturePhoto: (maxSide, jpegQuality, includeBase64, timeoutMs) =>
      invoke('capturePhoto', { maxSide, jpegQuality, includeBase64, timeoutMs }),
    startPreview: (fps, maxSide, jpegQuality, includeBase64, timeoutMs) =>
      invoke('startPreview', { fps, maxSide, jpegQuality, includeBase64, timeoutMs }),
    stopPreview: () => invoke('stopPreview'),
    stopCamera: () => invoke('stopCamera'),
    disconnect: () => invoke('disconnect'),
    getAudioRoute: () => invoke('getAudioRoute'),
    enableMock: (imageUri) => invoke('enableMock', { imageUri }),
    disableMock: () => invoke('disableMock'),
    onFrame(listener) {
      if (frameListeners.size === 0) bridge.setFrameListener(onFrame);
      frameListeners.add(listener);
      return {
        remove() {
          frameListeners.delete(listener);
          if (frameListeners.size === 0) bridge.setFrameListener(null);
        },
      };
    },
    onStatusChange(listener) {
      if (listeners.size === 0) bridge.setStatusListener(onNative);
      listeners.add(listener);
      return {
        remove() {
          listeners.delete(listener);
          if (listeners.size === 0) bridge.setStatusListener(null);
        },
      };
    },
  };
}
