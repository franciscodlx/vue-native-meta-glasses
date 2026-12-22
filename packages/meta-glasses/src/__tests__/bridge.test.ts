import { NativeBridge } from '@thelacanians/vue-native-runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_TIMEOUT_MS,
  FRAME_EVENT,
  NATIVE_MODULE,
  STATUS_EVENT,
  createBridge,
  toBridgeError,
} from '../bridge';
import { fromBridge } from '../native';
import { status } from '../__fixtures__/native';

const invoke = vi.mocked(NativeBridge.invokeNativeModule);
const onGlobalEvent = vi.mocked(NativeBridge.onGlobalEvent);

beforeEach(() => {
  invoke.mockReset();
  onGlobalEvent.mockReset();
});

describe('createBridge', () => {
  it('calls the generated module with the method and its JSON arguments', async () => {
    invoke.mockResolvedValue(JSON.stringify({ status: 'granted' }));
    const spec = fromBridge(createBridge());
    await expect(spec.requestCameraPermission()).resolves.toBe('granted');
    expect(invoke).toHaveBeenCalledWith(
      NATIVE_MODULE,
      'call',
      ['requestCameraPermission', '{}'],
      BRIDGE_TIMEOUT_MS
    );
  });

  it('turns "CODE: message" rejections into MetaGlassesError', async () => {
    invoke.mockRejectedValue(new Error('NO_DEVICE: Despliégalos y póntelos.'));
    await expect(fromBridge(createBridge()).connect(1000)).rejects.toMatchObject({
      code: 'NO_DEVICE',
      message: 'Despliégalos y póntelos.',
    });
  });

  it('reports a build without the module as NOT_CONFIGURED with the setup hint', async () => {
    invoke.mockRejectedValue(new Error('Module MetaGlasses not found'));
    const error = await fromBridge(createBridge()).getStatus().catch((e) => e);
    expect(error.code).toBe('NOT_CONFIGURED');
    expect(error.message).toContain('vue-native-meta-glasses setup');
  });

  it('delivers status events to listeners and unsubscribes with the last one', () => {
    const off = vi.fn();
    let handler: ((payload: unknown) => void) | undefined;
    onGlobalEvent.mockImplementation((_name, h) => {
      handler = h;
      return off;
    });
    const spec = fromBridge(createBridge());
    const seen: string[] = [];
    const sub = spec.onStatusChange((s) => seen.push(s.registration));
    expect(onGlobalEvent).toHaveBeenCalledWith(STATUS_EVENT, expect.any(Function));
    handler?.({ status: JSON.stringify(status({ registration: 'available' })) });
    handler?.({ nothing: true });
    expect(seen).toEqual(['available']);
    sub.remove();
    expect(off).toHaveBeenCalled();
  });

  it('handleUrl answers false when the module rejects', async () => {
    invoke.mockRejectedValue(new Error('UNKNOWN: boom'));
    await expect(createBridge().handleUrl('x://y')).resolves.toBe(false);
    invoke.mockResolvedValue('true');
    await expect(createBridge().handleUrl('x://y')).resolves.toBe(true);
  });
});

describe('live preview over the bridge', () => {
  it('starts with JSON options and delivers frame events', async () => {
    invoke.mockResolvedValue('null');
    let handler: ((payload: unknown) => void) | undefined;
    const off = vi.fn();
    onGlobalEvent.mockImplementation((_name, h) => {
      handler = h;
      return off;
    });
    const spec = fromBridge(createBridge());
    await spec.startPreview(8, 480, 0.5, false, 1000);
    expect(invoke).toHaveBeenCalledWith(
      NATIVE_MODULE,
      'call',
      ['startPreview', JSON.stringify({ fps: 8, maxSide: 480, jpegQuality: 0.5, includeBase64: false, timeoutMs: 1000 })],
      BRIDGE_TIMEOUT_MS
    );
    const seen: number[] = [];
    const sub = spec.onFrame((f) => seen.push(f.seq));
    expect(onGlobalEvent).toHaveBeenCalledWith(FRAME_EVENT, expect.any(Function));
    handler?.({ frame: JSON.stringify({ uri: 'file:///f.jpg', base64: '', width: 1, height: 1, bytes: 1, seq: 3, timestamp: 1 }) });
    handler?.({});
    expect(seen).toEqual([3]);
    sub.remove();
    expect(off).toHaveBeenCalled();
  });
});

describe('toBridgeError', () => {
  it('maps bridge timeouts to TIMEOUT', () => {
    expect(toBridgeError(new Error('call timed out after 600000ms')).code).toBe('TIMEOUT');
    expect(toBridgeError('raro').code).toBe('UNKNOWN');
  });
});
