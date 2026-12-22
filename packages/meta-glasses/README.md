# @franciscodlxdev/vue-native-meta-glasses

<p align="center"><img src="https://raw.githubusercontent.com/franciscodlx/vue-native-meta-glasses/main/.github/assets/demo.gif" width="260" alt="Demo: lentes simulados, estado LISTO y una foto"></p>

Lentes Ray-Ban Meta en [Vue Native](https://vue-native.dev) (vue-native.dev), en iOS y Android, con una sola API tipada sobre el [Meta Wearables Device Access Toolkit](https://wearables.developer.meta.com/docs/develop/dat): autorizar la app en Meta AI, permiso de cámara, fotos de lo que ve la persona, ruta de audio y lentes simulados para probar sin hardware.

```vue
<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef } from 'vue';
import { MetaGlasses, type GlassesPhoto, type GlassesStatus } from '@franciscodlxdev/vue-native-meta-glasses';

const status = shallowRef<GlassesStatus | null>(null);
const photo = shallowRef<GlassesPhoto | null>(null);
let stop: (() => void) | undefined;

onMounted(async () => {
  stop = MetaGlasses.addStatusListener((s) => (status.value = s));
  status.value = await MetaGlasses.configure();
});
onUnmounted(() => stop?.());

async function shoot() {
  if (!status.value?.ready) {
    await MetaGlasses.register();                // abre Meta AI y vuelve a tu app
    await MetaGlasses.requestCameraPermission(); // se concede dentro de Meta AI
  }
  photo.value = await MetaGlasses.capturePhoto({ maxSide: 1024 });
}
</script>

<template>
  <VView>
    <VText>{{ status?.detail }}</VText>
    <VButton :onPress="shoot"><VText>Tomar foto</VText></VButton>
    <VImage v-if="photo" :source="{ uri: photo.uri }" :style="{ height: 260 }" resizeMode="contain" />
  </VView>
</template>
```

`capturePhoto()` abre la sesión y la cámara si no lo están, las deja abiertas para la siguiente foto y se recupera sola si los lentes se desconectan, se pliegan o se pausan.

## Compatibilidad

| Paquete | Vue Native | iOS | Android |
| ------- | ---------- | --- | ------- |
| 0.1.x | 0.23.x (probado con 0.23.3) | ≥ 17.2 | ≥ 12 (API 31) |

SDK de Meta: iOS 1.1.0 (fijo, ver abajo) y Android 1.1.1. Necesitas la app **Meta AI** con los lentes vinculados.

Probado:

- **iOS**: iPhone 17 Pro con Ray-Ban Meta reales (build release): registro, permiso, fotos (334 ms de promedio con la cámara abierta, p95 501 ms; la primera, unos 15 s), ruta de audio, desconectar, quitar y volver a autorizar.
- **Android**: emulador con Android 16 y lentes simulados: foto, 5 fotos, cerrar y reabrir la cámara, desconectar y reconectar, y `NOT_REGISTERED` sin lentes. Aún no se ha probado con lentes reales en Android.

El código nativo es el mismo de [rn-meta-glasses](https://github.com/franciscodlx/rn-meta-glasses) y del resto de la familia.

## Instalación

```sh
pnpm add @franciscodlxdev/vue-native-meta-glasses
npx vue-native-meta-glasses setup --scheme miapp
```

Después recompila la app (`vue-native run ios` / `android`).

### Qué hace `setup`

Vue Native compila los bloques `<native>` de los `.vue` de **tu app** (nunca de `node_modules`) **dentro de VueNativeCore**, el framework que `vue-native create` copió en `native/`. Por eso el SDK de Meta tiene que ser dependencia de VueNativeCore, y `setup` hace todo eso por ti:

- Copia `app/native/MetaGlasses.vue`, el módulo nativo (Swift y Kotlin). No lo edites: `setup` lo reescribe al actualizar.
- **iOS**: agrega Meta Wearables DAT **1.1.0 exacto** a `native/ios/VueNativeCore/Package.swift` y sube los paquetes nativos a iOS 17; en `ios/project.yml`, iOS 17.2 y los entitlements de Wi-Fi (`ios/Sources/MetaGlasses.entitlements`); en `Info.plist`, el bloque `MWDAT`, tu esquema, Bluetooth, red local y modos en segundo plano (respeta los textos que ya tengas); en `SceneDelegate.swift`, las líneas que pasan al módulo la URL con la que Meta AI regresa.
- **Android**: DAT 1.1.1 en VueNativeCore (MockDeviceKit solo para compilar) y en debug de tu app; minSdk 31; Kotlin 2.2.20 (el SDK trae metadatos de Kotlin 2.2); el `meta-data` de Meta y los permisos de Bluetooth en el manifest; la foto y el video de los lentes simulados en `src/debug/assets`.
- Tres ajustes que pide el SDK de Android con vue-native 0.23: `onNewIntent(Intent)` en `VueNativeActivity.kt` (el SDK trae `androidx.activity` 1.10), el lint de release apagado (el de AGP 8.x truena con código de Kotlin 2.2) y un `-dontwarn` de MockDeviceKit en `proguard-rules.pro`.

Cada bloque va entre marcadores `vue-native-meta-glasses`: correrlo otra vez actualiza en vez de duplicar. **Vuelve a correrlo** si `native/` se copia de nuevo (al actualizar `@thelacanians/vue-native-cli`).

Opciones: `--meta-app-id` y `--client-token` para producción (sin ellas, modo desarrollador: vacíos en iOS, `"0"` en Android, como dice Meta) y `--root` si no lo corres desde la app.

Si tu `SceneDelegate` ya implementa `scene(_:openURLContexts:)`, `setup` se detiene: llama tú a `SceneDelegate.postMetaGlassesUrl(url)` desde el tuyo.

### Modo desarrollador y producción

Para desarrollar basta el **modo desarrollador**: Meta AI → Ajustes → tus lentes → Developer Mode. Se activa por cada par de lentes y se apaga solo cuando los lentes actualizan su firmware. Para publicar, registra la app en el [Wearables Developer Center](https://wearables.developer.meta.com/) y corre `setup` con su `--meta-app-id` y `--client-token`.

## API

| Método | Qué hace |
| --- | --- |
| `configure()` | Inicia el SDK una vez y devuelve el estado. En Android pide Bluetooth primero. |
| `getStatus()` / `addStatusListener(fn)` | Estado actual / aviso con cada cambio; devuelve la función para dejar de escuchar. |
| `register()` / `unregister()` | Abre Meta AI para autorizar (o quitar la autorización de) tu app. |
| `requestCameraPermission()` | `true` si la persona concede la cámara en Meta AI. |
| `capturePhoto(options?)` | JPEG de lo que ve la persona. Abre sesión y cámara si hace falta. |
| `connect()` / `startCamera(options?)` | Abrir antes de tiempo (la primera foto tarda menos). Opcional. |
| `startPreview(opciones)` / `stopPreview()` | Vista en vivo: JPEG pequeños del stream de la cámara (ver abajo). |
| `addFrameListener(fn)` | Cada frame de la vista en vivo; devuelve la función para desuscribirse. |
| `stopCamera()` / `disconnect()` | Cerrar la cámara (ahorra batería y calor en los lentes) / la sesión. También detienen la vista en vivo. |
| `getAudioRoute()` | Por dónde suena y escucha el teléfono. |
| `enableMock(options?)` / `disableMock()` | Lentes simulados, solo en builds debug. |
| `supported` | `false` fuera de iOS y Android. |

El estado llega como evento global del puente de Vue Native (`metaGlassesStatus`); `addStatusListener` lo envuelve.

### Opciones y resultados

Opciones de `capturePhoto` (todas opcionales):

| Opción | Por defecto | |
| --- | --- | --- |
| `maxSide` | `1024` | Lado mayor del JPEG devuelto en px; los lentes entregan 1080×1440. |
| `jpegQuality` | `0.7` | 0–1. |
| `includeBase64` | `false` | Devuelve también `base64` (para mandarlo a un modelo de visión). |
| `retries` | `1` | Reintentos si los lentes pierden la foto. |
| `quality` / `frameRate` | `'medium'` / `15` | Del stream de la cámara (lo usa la vista previa, no la foto). |
| `timeoutMs` | `20000` | Por paso (sesión, cámara). |

`GlassesPhoto` trae `uri` (`file://`, sirve directo en `<VImage :source="{ uri }">`), `width`, `height`, `bytes`, `originalWidth`, `originalHeight`, `latencyMs` (medido en nativo, incluye abrir la cámara), `timestamp`, `attempts` y `base64` si lo pediste.

`GlassesStatus` trae `ready` (registrada + permiso + lentes listos + sin actualizaciones), `registration`, `devices`, `activeDevice`, `session`, `camera`, `cameraPermission`, `updateRequired`, `mock` y `detail`: qué falta, en una frase que la persona puede resolver.

`getAudioRoute()` solo informa: con los lentes conectados verás `BluetoothA2DPOutput` (sonido por las bocinas de los lentes) o `BluetoothHFP` en una llamada o app de voz, cuando también se usa su micrófono.

### Vista en vivo

```ts
const stop = MetaGlasses.addFrameListener((f) => (frame.value = f));
await MetaGlasses.startPreview({ fps: 8 });
// <VImage :source="{ uri: frame.uri }" resizeMode="contain" />
await MetaGlasses.stopPreview();
```

Los frames llegan como el evento global `metaGlassesFrame` del puente de Vue Native.

Los frames se descartan, nunca se encolan: si tu app no alcanza a pintarlos, recibes menos, no con retraso. Puedes tomar fotos sin detenerla, y si la cámara se reabre (por ejemplo, tras reconectar) sigue sola. Cada frame trae `uri` (archivo temporal; se conservan los últimos 30), `width`, `height`, `bytes`, `seq` y `timestamp` (y `base64` si lo pediste). Con lentes reales en un iPhone 17 Pro, 8 fps pedidos llegan como 6.5–7 fps de 270×480 y ~15–17 KB. Es una vista previa en JPEG, no video: para grabar o mostrar video a 30 fps hace falta decodificar el stream nativo.

Opciones: `fps` (1–15, por defecto 5), `maxSide` (480), `jpegQuality` (0.5), `includeBase64` (false), y las del stream de `capturePhoto` (`quality`, `frameRate`, `timeout`).

### Errores

Todo rechaza con `MetaGlassesError` y su `code`:

| Código | Cuándo | Qué hacer |
| --- | --- | --- |
| `NOT_SUPPORTED` | Fuera de iOS y Android (`configure()` y `getStatus()` no fallan: devuelven un estado sin soporte) | Revisa `MetaGlasses.supported` |
| `NOT_CONFIGURED` | Falta el bloque `MWDAT`, o el módulo nativo no está en el build | Corre `npx vue-native-meta-glasses setup` y recompila |
| `BLUETOOTH_DENIED` | Android: negaron Dispositivos cercanos | Vuelve a llamar `configure()` |
| `NOT_REGISTERED` / `REGISTRATION_FAILED` | La app no está autorizada en Meta AI | `register()` |
| `PERMISSION_DENIED` | Sin permiso de cámara | `requestCameraPermission()` |
| `NO_DEVICE` | Lentes apagados, plegados, sin enlace o usados por otra app | Muestra `status.detail` |
| `UPDATE_REQUIRED` | Firmware, app de los lentes o SDK desactualizado | Ver `status.updateRequired` |
| `DEVICE_HEALTH` | Lentes calientes o sin batería | Espera y reintenta |
| `SESSION_FAILED` / `CAMERA_FAILED` / `CAPTURE_FAILED` | El SDK no pudo abrir o entregar | Reintenta; `message` trae el detalle del SDK |
| `TIMEOUT` | No hubo respuesta a tiempo | Reintenta |
| `BUSY` | Ya hay una foto o una solicitud de permiso en curso | Espera |
| `NO_ACTIVITY` | Android sin pantalla en primer plano | Llama desde la UI |
| `MOCK_UNAVAILABLE` | `enableMock()` fuera de debug | Solo en debug |

Ninguna llamada se queda esperando para siempre: además de los límites nativos, cada una tiene un tope en JavaScript que rechaza con `TIMEOUT`.

## Lentes simulados

En builds debug, `enableMock()` empareja unos Ray-Ban Meta virtuales del MockDeviceKit de Meta, ya registrados y con permiso de cámara. La foto es una imagen de muestra (o la tuya: `enableMock({ imageUri: 'file:///…' })`). Funciona en el simulador de iOS y en el emulador de Android. En release, `enableMock()` rechaza con `MOCK_UNAVAILABLE`.

Cómo queda fuera de release: en **Android**, MockDeviceKit es `debugImplementation` de tu app y sus archivos de muestra van en `src/debug/assets`; el módulo comprueba en tiempo de ejecución que la app sea debug y que el kit exista. En **iOS**, el código que lo usa se compila solo en debug, pero el framework `MWDATMockDevice` sigue embebido en el build release, como en las otras librerías.

## Cosas que conviene saber

Lo aprendido al probar con lentes reales:

- **Una sola app a la vez.** Solo una app que use el toolkit puede usar los lentes ([documentado por Meta](https://github.com/meta/meta-wearables-dat-ios/tree/main/samples/BirdSpotter)). Si otra está autorizada o abierta, la tuya verá 0 lentes y el permiso no se podrá pedir: `requestCameraPermission()` espera hasta 5 s a que aparezcan y, si no, falla con `NO_DEVICE` y `detail` lo explica. Cierra la otra app o quítale la autorización.
- **Tras autorizar, Meta AI tarda unos segundos en mostrar los lentes.** Por eso `requestCameraPermission()` espera hasta 5 s a que `status.devices` sea mayor que 0 antes de fallar con `NO_DEVICE`.
- **La cámara usa la red Wi-Fi de los lentes.** Al transmitir, el teléfono se cambia a esa red: un build debug pierde el servidor de desarrollo de tu Mac (`vue-native dev`). Prueba con lentes reales en **release** (o con lentes simulados en debug).
- **La primera foto tarda**: abre sesión, cámara y la red de los lentes. Llama `startCamera()` antes si sabes que vas a necesitar fotos.
- **Cierra la cámara** cuando no la uses (`stopCamera()`): mantenerla abierta gasta batería y calienta los lentes.
- **Quitar la autorización también quita el permiso de cámara**: tras `register()` hay que volver a `requestCameraPermission()`.
- **Si algo no cuadra, mira la consola.** La librería registra cada error (con el detalle del SDK) y cada cambio de registro, sesión y cámara: en iOS con el subsistema `dev.franciscodlx.meta-glasses` (Console.app, o `xcrun devicectl device process launch --console` con `DEVICECTL_CHILD_OS_ACTIVITY_DT_MODE=YES`), en Android con la etiqueta `MetaGlasses` de Logcat.

- **Por qué el SDK de iOS va fijo en 1.1.0.** Con DAT 1.2.0 los lentes rechazan todas las sesiones pidiendo actualizar la app de los lentes, aunque no haya actualización en Meta AI (lo encontramos en nativephp-meta-glasses). `setup` lo fija con `exact:`; se subirá cuando 1.2 funcione con lentes reales.
- **En Android, vue-native 0.23.3 tapa la pantalla** con un contenedor que se come toques y scroll en algunas apps (`modalContainer` en `NativeBridge.kt`). No es de esta librería; ver el CONTRIBUTING del repo para probar la demo.

## Licencia

MIT. Los frameworks y artefactos de Meta Wearables DAT tienen su propia licencia ([iOS](https://github.com/meta/meta-wearables-dat-ios/blob/main/LICENSE), [Android](https://github.com/meta/meta-wearables-dat-android/blob/main/LICENSE)); este paquete no los redistribuye.

Proyecto independiente: no está afiliado a Meta ni respaldado por Meta. "Ray-Ban Meta" y "Meta AI" son marcas de sus dueños.
