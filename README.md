# vue-native-meta-glasses

Lentes Ray-Ban Meta para [Vue Native](https://vue-native.dev) (vue-native.dev) con el **Meta Wearables Device Access Toolkit (DAT)**: autorización con Meta AI, permiso de cámara, sesión, fotos, ruta de audio y lentes simulados para probar sin hardware.

> Proyecto independiente: no está afiliado a Meta ni respaldado por Meta.

```sh
pnpm add @franciscodlxdev/vue-native-meta-glasses
npx vue-native-meta-glasses setup --scheme miapp
```

```ts
import { MetaGlasses } from '@franciscodlxdev/vue-native-meta-glasses';

await MetaGlasses.configure();
await MetaGlasses.register();                // abre Meta AI
await MetaGlasses.requestCameraPermission(); // también en Meta AI
const photo = await MetaGlasses.capturePhoto({ maxSide: 1024 });
```

`setup` copia el módulo nativo a `app/native/` y agrega el SDK de Meta al framework de Vue Native de tu app (en iOS fijo en 1.1.0). Detalles en [packages/meta-glasses](packages/meta-glasses).

## La familia

| Plataforma | Repo |
| --- | --- |
| React Native / Expo | [rn-meta-glasses](https://github.com/franciscodlx/rn-meta-glasses) |
| Flutter | [flutter_meta_glasses](https://github.com/franciscodlx/flutter_meta_glasses) |
| Capacitor / Ionic | [capacitor-meta-glasses](https://github.com/franciscodlx/capacitor-meta-glasses) |
| NativeScript (Angular, Vue) | [nativescript-meta-glasses](https://github.com/franciscodlx/nativescript-meta-glasses) |
| NativePHP Mobile | [nativephp-meta-glasses](https://github.com/franciscodlx/nativephp-meta-glasses) |
| Vue Native (vue-native.dev) | **este repo** |

## Licencia

MIT
