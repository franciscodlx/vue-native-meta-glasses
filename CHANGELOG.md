# Changelog

## 0.1.0 (sin publicar)

### Agregado

- `@franciscodlxdev/vue-native-meta-glasses`: la misma API que el resto de la familia sobre el Meta Wearables Device Access Toolkit (iOS 1.1.0, Android 1.1.1).
- Módulo nativo en `native/MetaGlasses.vue`, armado con el controlador Swift y Kotlin de las otras libs.
- `npx vue-native-meta-glasses setup`: agrega el módulo y el SDK de Meta a la app y al framework de Vue Native que se copia en ella.
- App de ejemplo "Glasses VN" y CI.

### Probado

- iPhone 17 Pro con Ray-Ban Meta reales (build Release): registro, permiso, foto, 5 fotos (334 ms en promedio, p95 501 ms), ruta de audio, cerrar, desconectar, quitar y volver a autorizar.
- Android: compila en debug y release. Falta correrlo.
