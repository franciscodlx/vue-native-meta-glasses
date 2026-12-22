import { describe, expect, it, vi } from 'vitest';
import { MetaGlassesError } from '../errors';
import { fromBridge, type Bridge, type BridgeCallback } from '../native';
import { photo, status } from '../__fixtures__/native';

function fakeBridge(reply: (method: string, args: object) => [string | null, string | null, string | null]) {
  let listener: ((json: string) => void) | null = null;
  let frameListener: ((json: string) => void) | null = null;
  const bridge = {
    call: vi.fn((method: string, args: string, callback: BridgeCallback) => {
      const [result, code, message] = reply(method, JSON.parse(args));
      callback(result, code, message);
    }),
    setStatusListener: vi.fn((l: ((json: string) => void) | null) => {
      listener = l;
    }),
    setFrameListener: vi.fn((l: ((json: string) => void) | null) => {
      frameListener = l;
    }),
    handleUrl: vi.fn(async () => true),
  } satisfies Bridge;
  return {
    bridge,
    emit: (json: string) => listener?.(json),
    emitFrame: (json: string) => frameListener?.(json),
  };
}

describe('fromBridge', () => {
  it('sends the options as JSON and parses the result', async () => {
    const { bridge } = fakeBridge(() => [JSON.stringify(photo()), null, null]);
    const spec = fromBridge(bridge);

    await expect(spec.capturePhoto(800, 0.5, true, 9000)).resolves.toEqual(photo());
    expect(bridge.call).toHaveBeenCalledWith(
      'capturePhoto',
      JSON.stringify({ maxSide: 800, jpegQuality: 0.5, includeBase64: true, timeoutMs: 9000 }),
      expect.any(Function)
    );
  });

  it('maps the arguments of every method', async () => {
    const seen: Array<[string, object]> = [];
    const { bridge } = fakeBridge((method, args) => {
      seen.push([method, args]);
      return [method === 'requestCameraPermission' ? '{"status":"granted"}' : 'null', null, null];
    });
    const spec = fromBridge(bridge);

    await spec.connect(5000);
    await spec.startCamera('high', 30, 7000);
    await expect(spec.requestCameraPermission()).resolves.toBe('granted');
    await spec.enableMock('file:///x.jpg');

    expect(seen).toEqual([
      ['connect', { timeoutMs: 5000 }],
      ['startCamera', { quality: 'high', frameRate: 30, timeoutMs: 7000 }],
      ['requestCameraPermission', {}],
      ['enableMock', { imageUri: 'file:///x.jpg' }],
    ]);
  });

  it('rejects with the native code and message', async () => {
    const { bridge } = fakeBridge(() => [null, 'NO_DEVICE', 'Despliégalos y póntelos.']);
    const error = await fromBridge(bridge).connect(1000).catch((e) => e);

    expect(error).toBeInstanceOf(MetaGlassesError);
    expect(error).toMatchObject({ code: 'NO_DEVICE', message: 'Despliégalos y póntelos.' });
  });

  it('turns an unknown native code into UNKNOWN', async () => {
    const { bridge } = fakeBridge(() => [null, 'WHATEVER', 'raro']);
    await expect(fromBridge(bridge).getStatus()).rejects.toMatchObject({ code: 'UNKNOWN', message: 'raro' });
  });

  it('rejects when the result is not JSON', async () => {
    const { bridge } = fakeBridge(() => ['{', null, null]);
    await expect(fromBridge(bridge).getStatus()).rejects.toMatchObject({ code: 'UNKNOWN' });
  });

  it('shares one native status listener and detaches it with the last one', () => {
    const { bridge, emit } = fakeBridge(() => ['null', null, null]);
    const spec = fromBridge(bridge);
    const a = vi.fn();
    const b = vi.fn();

    const subA = spec.onStatusChange(a);
    const subB = spec.onStatusChange(b);
    emit(JSON.stringify(status({ session: 'started' })));
    emit('not json');

    expect(bridge.setStatusListener).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledWith(status({ session: 'started' }));
    expect(b).toHaveBeenCalledTimes(1);

    subA.remove();
    expect(bridge.setStatusListener).toHaveBeenCalledTimes(1);
    subB.remove();
    expect(bridge.setStatusListener).toHaveBeenLastCalledWith(null);
  });

  it('forwards Meta AI URLs to the bridge', async () => {
    const { bridge } = fakeBridge(() => ['null', null, null]);
    await expect(fromBridge(bridge).handleUrl('app://?metaWearablesAction=x')).resolves.toBe(true);
    expect(bridge.handleUrl).toHaveBeenCalledWith('app://?metaWearablesAction=x');
  });

  it('starts the preview and delivers frames until the last listener leaves', async () => {
    const { bridge, emitFrame } = fakeBridge(() => ['null', null, null]);
    const spec = fromBridge(bridge);
    await spec.startPreview(8, 480, 0.5, false, 1000);
    expect(bridge.call).toHaveBeenCalledWith(
      'startPreview',
      JSON.stringify({ fps: 8, maxSide: 480, jpegQuality: 0.5, includeBase64: false, timeoutMs: 1000 }),
      expect.any(Function)
    );
    const seen: number[] = [];
    const sub = spec.onFrame((f) => seen.push(f.seq));
    emitFrame(JSON.stringify({ uri: 'file:///f.jpg', base64: '', width: 1, height: 1, bytes: 1, seq: 7, timestamp: 1 }));
    emitFrame('not json');
    expect(seen).toEqual([7]);
    sub.remove();
    expect(bridge.setFrameListener).toHaveBeenLastCalledWith(null);
  });
});
