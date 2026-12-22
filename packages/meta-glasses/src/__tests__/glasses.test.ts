import { describe, expect, it, vi, afterEach } from 'vitest';
import { fakeLinking, fakeNative, photo, status } from '../__fixtures__/native';
import { createMetaGlasses, withDeadline } from '../glasses';
import { UNSUPPORTED_STATUS } from '../status';

const flush = () => new Promise((r) => setImmediate(r));

describe('createMetaGlasses without the native module', () => {
  const glasses = createMetaGlasses(null, fakeLinking().linking);

  it('reports unsupported instead of crashing', async () => {
    expect(glasses.supported).toBe(false);
    await expect(glasses.configure()).resolves.toBe(UNSUPPORTED_STATUS);
    await expect(glasses.getStatus()).resolves.toBe(UNSUPPORTED_STATUS);
    await expect(glasses.getAudioRoute()).resolves.toBeNull();
    expect(glasses.addStatusListener(vi.fn())).toEqual(expect.any(Function));
  });

  it('rejects actions with NOT_SUPPORTED', async () => {
    await expect(glasses.capturePhoto()).rejects.toMatchObject({
      code: 'NOT_SUPPORTED',
    });
    await expect(glasses.register()).rejects.toMatchObject({
      code: 'NOT_SUPPORTED',
    });
  });
});

describe('configure', () => {
  it('configures once and forwards Meta AI callbacks only', async () => {
    const { native } = fakeNative();
    const { linking, open } = fakeLinking(
      'myapp://?metaWearablesAction=register'
    );
    const glasses = createMetaGlasses(native, linking);

    const first = await glasses.configure();
    await glasses.configure();
    await flush();

    expect(first.ready).toBe(true);
    expect(native.configure).toHaveBeenCalledTimes(1);
    expect(native.handleUrl).toHaveBeenCalledWith(
      'myapp://?metaWearablesAction=register'
    );

    open('myapp://level/2');
    open('myapp://?metaWearablesAction=permission');
    expect(native.handleUrl).toHaveBeenCalledTimes(2);
    expect(native.handleUrl).toHaveBeenLastCalledWith(
      'myapp://?metaWearablesAction=permission'
    );
  });

  it('lets the app try again after a failure (e.g. Bluetooth denied)', async () => {
    const { native } = fakeNative({
      configure: vi
        .fn()
        .mockRejectedValueOnce({ code: 'BLUETOOTH_DENIED', message: 'no' })
        .mockResolvedValueOnce(status()),
    });
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await expect(glasses.configure()).rejects.toMatchObject({
      code: 'BLUETOOTH_DENIED',
    });
    await flush();
    await expect(glasses.configure()).resolves.toMatchObject({ ready: true });
  });
});

describe('status listener', () => {
  it('delivers parsed statuses and unsubscribes', () => {
    const { native, emit, listeners } = fakeNative();
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    const listener = vi.fn();
    const off = glasses.addStatusListener(listener);
    emit(status({ camera: 'streaming' }));
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ camera: 'streaming', ready: true })
    );
    off();
    expect(listeners.size).toBe(0);
  });
});

describe('capturePhoto', () => {
  it('passes the options and hides base64 unless asked', async () => {
    const { native } = fakeNative();
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    const result = await glasses.capturePhoto({
      maxSide: 512,
      jpegQuality: 0.5,
      timeoutMs: 5000,
    });
    expect(native.capturePhoto).toHaveBeenCalledWith(512, 0.5, false, 5000);
    expect(result).not.toHaveProperty('base64');
    expect(result).toMatchObject({
      uri: 'file:///tmp/meta-glasses-1.jpg',
      attempts: 1,
    });
  });

  it('returns base64 when requested', async () => {
    const { native } = fakeNative({
      capturePhoto: vi.fn(async () => photo({ base64: 'AAA' })),
    });
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await expect(
      glasses.capturePhoto({ includeBase64: true })
    ).resolves.toMatchObject({ base64: 'AAA' });
  });

  it('retries a dropped capture', async () => {
    const { native } = fakeNative({
      capturePhoto: vi
        .fn()
        .mockRejectedValueOnce({ code: 'CAPTURE_FAILED', message: 'dropped' })
        .mockResolvedValueOnce(photo()),
    });
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await expect(glasses.capturePhoto()).resolves.toMatchObject({
      attempts: 2,
    });
  });

  it('surfaces actionable errors as MetaGlassesError', async () => {
    const { native } = fakeNative({
      capturePhoto: vi.fn().mockRejectedValue({
        code: 'NO_DEVICE',
        message: 'Despliega los lentes.',
      }),
    });
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await expect(glasses.capturePhoto()).rejects.toMatchObject({
      name: 'MetaGlassesError',
      code: 'NO_DEVICE',
      message: 'Despliega los lentes.',
    });
  });
});

describe('other actions', () => {
  it('maps the camera permission to a boolean', async () => {
    const { native } = fakeNative({
      requestCameraPermission: vi.fn(async () => 'denied'),
    });
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await expect(glasses.requestCameraPermission()).resolves.toBe(false);
  });

  it('opens the camera with validated options', async () => {
    const { native } = fakeNative();
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await glasses.startCamera({ quality: 'high', frameRate: 24 });
    expect(native.startCamera).toHaveBeenCalledWith('high', 24, 20000);
    await glasses.connect({ timeoutMs: 3000 });
    expect(native.connect).toHaveBeenCalledWith(3000);
  });

  it('passes the mock image or an empty string for the bundled one', async () => {
    const { native } = fakeNative({
      enableMock: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce({
          code: 'MOCK_UNAVAILABLE',
          message: 'release',
        }),
    });
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await glasses.enableMock();
    expect(native.enableMock).toHaveBeenCalledWith('');
    await expect(
      glasses.enableMock({ imageUri: 'file:///x.jpg' })
    ).rejects.toMatchObject({ code: 'MOCK_UNAVAILABLE' });
    expect(native.enableMock).toHaveBeenLastCalledWith('file:///x.jpg');
  });
});

describe('deadlines', () => {
  afterEach(() => vi.useRealTimers());

  it('rejects with TIMEOUT when a native call never settles', async () => {
    vi.useFakeTimers();
    const pending = withDeadline(
      new Promise(() => undefined),
      1000,
      'capturePhoto'
    );
    vi.advanceTimersByTime(1000);
    await expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('a hung disconnect does not hang the app', async () => {
    vi.useFakeTimers();
    const { native } = fakeNative({
      disconnect: vi.fn(() => new Promise(() => undefined)),
    });
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    const pending = glasses.disconnect();
    vi.advanceTimersByTime(15_000);
    await expect(pending).rejects.toMatchObject({
      code: 'TIMEOUT',
      name: 'MetaGlassesError',
    });
  });

  it('passes the result through when it arrives in time', async () => {
    await expect(withDeadline(Promise.resolve(7), 1000, 'x')).resolves.toBe(7);
  });
});

describe('live preview', () => {
  const frame = {
    uri: 'file:///tmp/meta-glasses-preview-3.jpg',
    base64: '',
    width: 480,
    height: 360,
    bytes: 18000,
    seq: 3,
    timestamp: 1765800000000,
  };

  it('starts with validated defaults and stops', async () => {
    const { native } = fakeNative();
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    await glasses.startPreview();
    expect(native.startPreview).toHaveBeenCalledWith(5, 480, 0.5, false, 20000);
    await glasses.startPreview({ fps: 10, maxSide: 320, includeBase64: true });
    expect(native.startPreview).toHaveBeenLastCalledWith(
      10,
      320,
      0.5,
      true,
      20000
    );
    await glasses.stopPreview();
    expect(native.stopPreview).toHaveBeenCalled();
  });

  it('rejects out-of-range options before calling native', async () => {
    const { native } = fakeNative();
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    expect(() => glasses.startPreview({ fps: 30 })).toThrow(/fps/);
    expect(native.startPreview).not.toHaveBeenCalled();
  });

  it('delivers frames, without base64 unless sent, and unsubscribes', () => {
    const { native, emitFrame, frameListeners } = fakeNative();
    const glasses = createMetaGlasses(native, fakeLinking().linking);
    const seen: unknown[] = [];
    const stop = glasses.addFrameListener((f) => seen.push(f));
    emitFrame(frame);
    emitFrame({ ...frame, seq: 4, base64: 'AAAA' });
    expect(seen[0]).not.toHaveProperty('base64');
    expect(seen[1]).toMatchObject({ seq: 4, base64: 'AAAA' });
    stop();
    expect(frameListeners.size).toBe(0);
  });
});
