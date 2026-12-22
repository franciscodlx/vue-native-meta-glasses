# vue-native-meta-glasses

<p align="center">
  <img src=".github/assets/demo.gif" width="280" alt="Demo en Android: lentes simulados, estado LISTO y una foto">
</p>

<p align="center">

[![npm](https://img.shields.io/npm/v/@franciscodlxdev/vue-native-meta-glasses?label=npm&color=cb3837)](https://www.npmjs.com/package/@franciscodlxdev/vue-native-meta-glasses) [![CI](https://github.com/franciscodlx/vue-native-meta-glasses/actions/workflows/ci.yml/badge.svg)](https://github.com/franciscodlx/vue-native-meta-glasses/actions/workflows/ci.yml) [![Licencia MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

</p>

**Lentes Ray-Ban Meta en tu app de [Vue Native](https://vue-native.dev) (vue-native.dev) con una sola API tipada: autoriza con Meta AI, pide la cámara y toma fotos de lo que ve la persona, en iOS y Android.**

Envuelve el [Meta Wearables Device Access Toolkit](https://wearables.developer.meta.com/docs/develop/dat) de iOS y Android. Se encarga de lo que el SDK deja de tu lado: abrir y cerrar sesión y cámara en el orden correcto, recuperarse cuando los lentes se desconectan, se pliegan o se pausan, explicar qué falta en una frase que la persona entiende y no dejar ninguna llamada esperando para siempre.

## Instalación

```sh
pnpm add @franciscodlxdev/vue-native-meta-glasses
npx vue-native-meta-glasses setup --scheme miapp
```

Vue Native compila el código nativo de tu app dentro de su framework (`native/`), así que `setup` copia el módulo a `app/native/MetaGlasses.vue` y agrega ahí el SDK de Meta (iOS fijo en 1.1.0), además de `Info.plist`, entitlements, `SceneDelegate`, manifest y Gradle. Todo está en [`packages/meta-glasses`](packages/meta-glasses).

## Ejemplo mínimo

```ts
import { MetaGlasses, MetaGlassesError } from '@franciscodlxdev/vue-native-meta-glasses';

const status = await MetaGlasses.configure();
if (status.registration !== 'registered') await MetaGlasses.register();
else if (status.cameraPermission !== 'granted') await MetaGlasses.requestCameraPermission();
else {
  try {
    const photo = await MetaGlasses.capturePhoto({ maxSide: 1024 });
    // <VImage :source="{ uri: photo.uri }" />
  } catch (e) {
    if (e instanceof MetaGlassesError) console.warn(e.code, (await MetaGlasses.getStatus()).detail);
  }
}
```

Sin lentes: `MetaGlasses.enableMock()` empareja unos Ray-Ban Meta simulados en builds debug, en el simulador de iOS o el emulador de Android.

<sub>El GIF: `examples/demo` en el emulador de Android con lentes simulados. También probado con Ray-Ban Meta reales en un iPhone 17 Pro. Android con lentes reales aún sin probar.</sub>

## Qué hay aquí

| Carpeta | Qué es |
| --- | --- |
| [`packages/meta-glasses`](packages/meta-glasses) | La librería: API en TypeScript, el módulo nativo (Swift sobre DAT 1.1.0 y Kotlin sobre DAT 1.1.1, en `native/`) y el comando `setup` |
| [`examples/demo`](examples/demo) | App de Vue Native para probar con lentes reales o simulados |

El código nativo es el mismo de [rn-meta-glasses](https://github.com/franciscodlx/rn-meta-glasses) y del resto de la familia; `scripts/build-native.mjs` lo junta en el bloque `<native>` que lee el codegen de Vue Native.

## Desarrollo

Requiere Node 24, pnpm 12, Bun, Xcode con XcodeGen y Android SDK con JDK 17 o 21.

```sh
pnpm install
pnpm build         # compila la librería y arma native/MetaGlasses.vue
pnpm test          # pruebas unitarias (vitest), incluido setup
pnpm typecheck
pnpm lint
```

Correr la demo, probar con lentes reales (build release: al transmitir, los lentes pasan el teléfono a su Wi-Fi) y qué ajusta `setup` en el framework de Vue Native: [CONTRIBUTING.md](CONTRIBUTING.md). Vulnerabilidades: [SECURITY.md](SECURITY.md).

## La familia

La misma API y los mismos códigos de error en cada plataforma:

| Plataforma | Repositorio |
| ---------- | ----------- |
| React Native (y Expo) | [rn-meta-glasses](https://github.com/franciscodlx/rn-meta-glasses) |
| Flutter | [flutter_meta_glasses](https://github.com/franciscodlx/flutter_meta_glasses) |
| Capacitor / Ionic | [capacitor-meta-glasses](https://github.com/franciscodlx/capacitor-meta-glasses) |
| NativeScript (Angular y Vue) | [nativescript-meta-glasses](https://github.com/franciscodlx/nativescript-meta-glasses) |
| NativePHP Mobile | [nativephp-meta-glasses](https://github.com/franciscodlx/nativephp-meta-glasses) |
| Vue Native (vue-native.dev) | **este repo** |

## Licencia

MIT. El SDK de Meta tiene su propia licencia y no se redistribuye aquí.

Proyecto independiente: no está afiliado a Meta ni respaldado por Meta. "Ray-Ban Meta" y "Meta AI" son marcas de sus dueños.
