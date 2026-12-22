import type { Spec } from './native';
import { cameraArgs, captureArgs, previewArgs, withRetries } from './capture';
import { MetaGlassesError, toMetaGlassesError } from './errors';
import { UNSUPPORTED_STATUS, isMetaAiCallback, parseStatus } from './status';
import type {
  AudioRoute,
  CameraOptions,
  CaptureOptions,
  GlassesFrame,
  GlassesPhoto,
  GlassesStatus,
  PreviewOptions,
} from './types';

/** The slice of React Native's Linking the library uses (injectable for tests). */
export interface LinkingLike {
  getInitialURL(): Promise<string | null | undefined>;
  addEventListener(
    type: 'url',
    handler: (event: { url: string }) => void
  ): { remove(): void };
}

export interface MetaGlasses {
  /** Whether the native module and the Meta SDK are linked on this platform. */
  readonly supported: boolean;
  /**
   * Sets up the SDK once (Android asks for Bluetooth first), forwards Meta AI callback
   * URLs to it and returns the current status. Safe to call more than once.
   */
  configure(): Promise<GlassesStatus>;
  getStatus(): Promise<GlassesStatus>;
  /** Called with every status change. Returns the unsubscribe function. */
  addStatusListener(listener: (status: GlassesStatus) => void): () => void;
  /** Opens Meta AI to authorize this app. Resolves when Meta AI opens, not when it returns. */
  register(): Promise<void>;
  unregister(): Promise<void>;
  /** true when granted. */
  requestCameraPermission(): Promise<boolean>;
  /** Starts the device session. capturePhoto() does it for you; call it to warm up. */
  connect(options?: { timeoutMs?: number }): Promise<void>;
  /** Opens the camera stream. capturePhoto() does it for you; call it to warm up. */
  startCamera(options?: CameraOptions): Promise<void>;
  /**
   * A JPEG of what the person sees. Opens session and camera if they are not open (they stay
   * open until stopCamera/disconnect: opening costs 1–3 s), and retries a dropped capture.
   */
  capturePhoto(options?: CaptureOptions): Promise<GlassesPhoto>;
  /**
   * Live preview: opens session and camera if needed and sends small JPEG frames to
   * addFrameListener `fps` times per second until stopPreview, stopCamera or disconnect. It keeps
   * going when the camera reopens (e.g. after a capturePhoto that had to reconnect).
   */
  startPreview(options?: PreviewOptions): Promise<void>;
  /** Stops the frames; the camera stays open (stopCamera closes it). */
  stopPreview(): Promise<void>;
  /** Called with every preview frame. Returns the unsubscribe function. */
  addFrameListener(listener: (frame: GlassesFrame) => void): () => void;
  /** Closes the camera (saves battery and heat on the glasses). The session stays. */
  stopCamera(): Promise<void>;
  /** Closes camera and session. */
  disconnect(): Promise<void>;
  /** Where call audio goes. With the glasses as headset: Bluetooth + their name. */
  getAudioRoute(): Promise<AudioRoute | null>;
  /** Debug builds only: simulated Ray-Ban Meta, already registered and with camera permission. */
  enableMock(options?: { imageUri?: string }): Promise<void>;
  disableMock(): Promise<void>;
}

/**
 * Last-resort deadlines (ms) for each native call, on top of the native timeouts: a call that
 * never settles would leave the app waiting forever (seen on the iPhone after re-authorizing).
 * register/permission wait for the person inside Meta AI, so they get minutes.
 */
export const JS_DEADLINES = {
  configure: 120_000,
  meta: 180_000,
  quick: 15_000,
  overhead: 15_000,
} as const;

export function withDeadline<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new MetaGlassesError(
            'TIMEOUT',
            `${label}: los lentes no respondieron en ${Math.round(ms / 1000)} s.`
          )
        ),
      ms
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function createMetaGlasses(
  native: Spec | null,
  linking: LinkingLike
): MetaGlasses {
  let configured: Promise<GlassesStatus> | null = null;

  const module = (): Spec => {
    if (native === null || !native.isSupported()) {
      throw new MetaGlassesError(
        'NOT_SUPPORTED',
        'vue-native-meta-glasses is not available on this platform (it runs on iOS and Android).'
      );
    }
    return native;
  };

  const call = async <T>(
    label: string,
    deadlineMs: number,
    fn: (m: Spec) => Promise<T>
  ): Promise<T> => {
    const m = module();
    try {
      return await withDeadline(fn(m), deadlineMs, label);
    } catch (e) {
      throw toMetaGlassesError(e);
    }
  };

  const forwardUrl = (url: string | null | undefined) => {
    if (!url || !isMetaAiCallback(url) || native === null) return;
    native.handleUrl(url).catch(() => undefined);
  };

  const supported = native !== null && native.isSupported();

  return {
    supported,

    configure() {
      if (!supported) return Promise.resolve(UNSUPPORTED_STATUS);
      if (configured === null) {
        configured = call('configure', JS_DEADLINES.configure, (m) =>
          m.configure()
        ).then(parseStatus);
        configured.catch(() => {
          configured = null; // e.g. Bluetooth denied: let the app ask again
        });
        // Meta AI returns through the app's URL scheme (iOS needs it forwarded; Android ignores it).
        linking.addEventListener('url', ({ url }) => forwardUrl(url));
        linking.getInitialURL().then(forwardUrl, () => undefined);
      }
      return configured;
    },

    async getStatus() {
      if (!supported) return UNSUPPORTED_STATUS;
      return parseStatus(
        await call('getStatus', JS_DEADLINES.quick, (m) => m.getStatus())
      );
    },

    addStatusListener(listener) {
      if (!supported || native === null) return () => undefined;
      const sub = native.onStatusChange((raw) => listener(parseStatus(raw)));
      return () => sub.remove();
    },

    register: () => call('register', JS_DEADLINES.meta, (m) => m.register()),
    unregister: () =>
      call('unregister', JS_DEADLINES.meta, (m) => m.unregister()),

    async requestCameraPermission() {
      return (
        (await call('requestCameraPermission', JS_DEADLINES.meta, (m) =>
          m.requestCameraPermission()
        )) === 'granted'
      );
    },

    connect: (options = {}) => {
      const { timeoutMs } = cameraArgs({ timeoutMs: options.timeoutMs });
      return call('connect', timeoutMs + JS_DEADLINES.overhead, (m) =>
        m.connect(timeoutMs)
      );
    },

    startCamera(options) {
      const a = cameraArgs(options);
      // Native may need a session (timeoutMs) and then the stream (timeoutMs).
      return call('startCamera', 2 * a.timeoutMs + JS_DEADLINES.overhead, (m) =>
        m.startCamera(a.quality, a.frameRate, a.timeoutMs)
      );
    },

    async capturePhoto(options) {
      const a = captureArgs(options);
      const m = module();
      // Per attempt: session + stream (2 × timeoutMs) and the photo itself.
      const { value, attempts } = await withRetries(a.retries, () =>
        withDeadline(
          m.capturePhoto(
            a.maxSide,
            a.jpegQuality,
            a.includeBase64,
            a.timeoutMs
          ),
          2 * a.timeoutMs + JS_DEADLINES.overhead,
          'capturePhoto'
        ).catch((e) => {
          throw toMetaGlassesError(e);
        })
      );
      const { base64, ...photo } = value;
      return { ...photo, ...(a.includeBase64 ? { base64 } : {}), attempts };
    },

    startPreview(options) {
      const a = previewArgs(options);
      // Native may need a session (timeoutMs) and then the stream (timeoutMs).
      return call(
        'startPreview',
        2 * a.timeoutMs + JS_DEADLINES.overhead,
        (m) =>
          m.startPreview(
            a.fps,
            a.maxSide,
            a.jpegQuality,
            a.includeBase64,
            a.timeoutMs
          )
      );
    },
    stopPreview: () =>
      call('stopPreview', JS_DEADLINES.quick, (m) => m.stopPreview()),

    addFrameListener(listener) {
      if (!supported || native === null) return () => undefined;
      const sub = native.onFrame(({ base64, ...frame }) =>
        listener(base64 ? { ...frame, base64 } : frame)
      );
      return () => sub.remove();
    },

    stopCamera: () =>
      call('stopCamera', JS_DEADLINES.quick, (m) => m.stopCamera()),
    disconnect: () =>
      call('disconnect', JS_DEADLINES.quick, (m) => m.disconnect()),

    async getAudioRoute() {
      if (!supported) return null;
      return call('getAudioRoute', JS_DEADLINES.quick, (m) =>
        m.getAudioRoute()
      );
    },

    enableMock: (options = {}) =>
      call('enableMock', JS_DEADLINES.quick, (m) =>
        m.enableMock(options.imageUri ?? '')
      ),
    disableMock: () =>
      call('disableMock', JS_DEADLINES.quick, (m) => m.disableMock()),
  };
}
