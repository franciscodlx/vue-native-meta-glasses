# Changelog

## Sin publicar

- Vista en vivo: `startPreview()` / `stopPreview()` / `addFrameListener()` (evento global `metaGlassesFrame`) mandan JPEG pequeños del stream de la cámara (fps acotados, frames descartados en vez de encolados, base64 opcional). Probada con lentes reales en iPhone y en el emulador de Android.

## 0.1.0 (sin publicar)

### Agregado

- `@franciscodlxdev/vue-native-meta-glasses`: la misma API que el resto de la familia (rn-meta-glasses, flutter_meta_glasses, capacitor-meta-glasses, nativescript-meta-glasses y nativephp-meta-glasses) sobre el Meta Wearables Device Access Toolkit (iOS 1.1.0 fijo, Android 1.1.1).
- Módulo nativo en `native/MetaGlasses.vue`, armado con el mismo controlador Swift y Kotlin de las otras libs. El estado llega como evento global; en iOS la vuelta de Meta AI la recibe el módulo directo, desde el `SceneDelegate`.
- `npx vue-native-meta-glasses setup`: copia el módulo y agrega el SDK de Meta a VueNativeCore y a la app (Info.plist, entitlements, SceneDelegate, manifest, Gradle). Idempotente, con pruebas.
- Documentación: README, guía con lentes reales, demo GIF e imagen social.

### Probado

- iPhone 17 Pro con Ray-Ban Meta reales (build release): registro, permiso, foto, 5 fotos (334 ms en promedio, p95 501 ms), ruta de audio, cerrar, desconectar, quitar y volver a autorizar.
- Emulador de Android 16 con lentes simulados: foto, 5 fotos, cerrar y reabrir, desconectar y reconectar, `NOT_REGISTERED` sin lentes.
