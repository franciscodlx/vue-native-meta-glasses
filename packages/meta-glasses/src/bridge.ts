import { NativeBridge } from '@thelacanians/vue-native-runtime';
import type { Bridge } from './native';

/** Name of the module generated from native/MetaGlasses.vue. */
export const NATIVE_MODULE = 'MetaGlasses';
/** Global event the native module fires on every status change (payload `{ status: json }`). */
export const STATUS_EVENT = 'metaGlassesStatus';
/** Global event with each live preview frame (payload `{ frame: json }`). */
export const FRAME_EVENT = 'metaGlassesFrame';
/**
 * Bridge-level timeout. The API already puts its own deadline on every call (minutes for the
 * ones that wait for the person in Meta AI), so this only has to be longer. Not 0 ("no
 * timeout"): with 0 the runtime (0.23.x) calls clearTimeout(undefined) when the answer arrives,
 * which throws on Android and the answer is lost (found in vue-native-social-login).
 */
export const BRIDGE_TIMEOUT_MS = 10 * 60 * 1000;

const SETUP_HINT =
  'Corre `npx vue-native-meta-glasses setup` y vuelve a compilar la app: agrega el módulo nativo a app/native/ y el SDK de Meta al proyecto.';

/** Splits a native error ("CODE: message") or names what the bridge itself reported. */
export function toBridgeError(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const match = /^([A-Z_]+): ([\s\S]*)$/.exec(message);
  if (match) return { code: match[1]!, message: match[2] ?? '' };
  if (/not found|No module registered/i.test(message)) {
    return {
      code: 'NOT_CONFIGURED',
      message: `El módulo nativo ${NATIVE_MODULE} no está en este build. ${SETUP_HINT}`,
    };
  }
  if (/timed out/i.test(message)) return { code: 'TIMEOUT', message };
  return { code: 'UNKNOWN', message };
}

/**
 * The module from native/MetaGlasses.vue, seen from JavaScript: `call(method, argsJson)`
 * answers a JSON string, errors come as "CODE: message", and status changes arrive as a
 * global event. Meta AI's callback URL never passes through here on iOS: the app's
 * SceneDelegate posts it and the native module hands it to the SDK directly.
 */
export function createBridge(): Bridge {
  let unsubscribe: (() => void) | null = null;
  let unsubscribeFrames: (() => void) | null = null;
  const invoke = (method: string, args: string) =>
    NativeBridge.invokeNativeModule<string>(
      NATIVE_MODULE,
      'call',
      [method, args],
      BRIDGE_TIMEOUT_MS
    );
  return {
    call(method, args, callback) {
      invoke(method, args).then(
        (result) =>
          callback(
            typeof result === 'string' ? result : JSON.stringify(result ?? null),
            null,
            null
          ),
        (error: unknown) => {
          const { code, message } = toBridgeError(error);
          callback(null, code, message);
        }
      );
    },
    setStatusListener(listener) {
      unsubscribe?.();
      unsubscribe = null;
      if (listener) {
        unsubscribe = NativeBridge.onGlobalEvent<{ status?: string }>(
          STATUS_EVENT,
          (payload) => {
            if (typeof payload?.status === 'string') listener(payload.status);
          }
        );
      }
    },
    setFrameListener(listener) {
      unsubscribeFrames?.();
      unsubscribeFrames = null;
      if (listener) {
        unsubscribeFrames = NativeBridge.onGlobalEvent<{ frame?: string }>(
          FRAME_EVENT,
          (payload) => {
            if (typeof payload?.frame === 'string') listener(payload.frame);
          }
        );
      }
    },
    async handleUrl(url) {
      try {
        return JSON.parse(await invoke('handleUrl', JSON.stringify({ url }))) === true;
      } catch {
        return false;
      }
    },
  };
}
