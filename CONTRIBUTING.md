# Contribuir

## Preparar el entorno

Node 24 (ver `.nvmrc`), pnpm 12, Bun (el CLI de Vue Native compila con él), Xcode con XcodeGen (`brew install xcodegen`), y Android SDK con JDK 17 o 21.

```sh
pnpm install
pnpm build                                   # compila el paquete y arma native/MetaGlasses.vue
pnpm --filter ./examples/demo setup:native   # copia el framework nativo y corre `vue-native-meta-glasses setup`
```

## Cómo está armado el módulo nativo

Vue Native compila los bloques `<native>` de los `.vue` de la app **dentro de VueNativeCore**, el framework que se copia en `native/` de cada app. Por eso:

- El código vive como archivos normales en `packages/meta-glasses/native/ios` y `native/android` (el mismo controlador que el resto de la familia: mantenlos iguales). `scripts/build-native.mjs` los junta en `native/MetaGlasses.vue` (la clase del módulo primero, los imports de Kotlin arriba).
- `setup` (en `bin/setup.mjs`) agrega el SDK de Meta a VueNativeCore, no a la app. Cada bloque va entre marcadores: correrlo otra vez actualiza, no duplica. Hay que volver a correrlo cuando `native/` se copia de nuevo.
- iOS: DAT **fijo en 1.1.0** (`exact:`): con 1.2.0 los lentes rechazan todas las sesiones pidiendo actualizar la app de los lentes.
- Android: DAT 1.1.1 trae `androidx.activity` 1.10, donde `onNewIntent` recibe un `Intent` no nulo; `setup` ajusta esa firma en `VueNativeActivity.kt`. También sube Kotlin a 2.2.20, apaga el lint de release (el de AGP 8.x truena con Kotlin 2.2) y agrega `-dontwarn` para MockDeviceKit, que solo va en debug.

## Correr la demo con lentes simulados

- **iOS** (simulador): `pnpm --filter ./examples/demo ios`.
- **Android** (emulador): vue-native 0.23.3 tapa la pantalla con un contenedor que se come toques y scroll. Para probar a mano, cambia a `false` el `isClickable = true` del `modalContainer` en `examples/demo/native/android/VueNativeCore/src/main/kotlin/com/vuenative/core/Bridge/NativeBridge.kt` (lo mismo en vue-native-social-login). Como `native/` no se versiona, el cambio se queda en tu máquina y `setup:native` lo deshace. Con `pnpm exec vue-native dev --platform android` y `adb reverse tcp:8174 tcp:8174` desaparece el aviso "Disconnected".
- En Android, el ancho de la página sigue al hijo más ancho si no se fija: por eso la demo usa `width: '100%'` en la página y `alignSelf: 'stretch'` en tarjetas y botones.

## Probar con lentes reales (iPhone)

Los lentes mandan el video por **su propia red Wi-Fi**: el teléfono deja de ver la Mac. Prueba con un build **Release** (el JavaScript va dentro y no depende del servidor de desarrollo):

```sh
cd examples/demo
pnpm exec vue-native run ios --bundle-only --mode production
(cd ios && xcodegen generate)
xcodebuild -project ios/demo.xcodeproj -scheme demo -configuration Release \
  -destination id=<UDID> -derivedDataPath ios/build/dd -allowProvisioningUpdates \
  DEVELOPMENT_TEAM=<tu team> CODE_SIGN_STYLE=Automatic build
xcrun devicectl device install app --device <UDID> ios/build/dd/Build/Products/Release-iphoneos/demo.app
```

Antes de probar:

- Activa **Developer Mode** en Meta AI → Ajustes → tus lentes (se apaga solo cuando los lentes actualizan su firmware).
- Meta deja **una sola app** usar los lentes a la vez: quita la autorización en las demos de las otras libs.
- Para leer los logs (`[glasses] …`): `DEVICECTL_CHILD_OS_ACTIVITY_DT_MODE=YES xcrun devicectl device process launch --console --terminate-existing --device <UDID> dev.franciscodlx.metaglasses.vndemo`. Se corta cuando el teléfono pasa al Wi-Fi de los lentes; la app sigue.

## Antes de enviar

```sh
pnpm lint && pnpm typecheck && pnpm test
pnpm changeset
```

- Commits con [Conventional Commits](https://www.conventionalcommits.org/): `feat(meta-glasses): …`.
- Código y comentarios en inglés; documentación en español.
