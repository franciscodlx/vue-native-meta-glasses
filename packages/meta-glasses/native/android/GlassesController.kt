package dev.franciscodlx.nsmetaglasses

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.exifinterface.media.ExifInterface
import com.meta.wearable.dat.camera.Camera
import com.meta.wearable.dat.camera.addCamera
import com.meta.wearable.dat.camera.types.PhotoData
import com.meta.wearable.dat.camera.types.StreamConfiguration
import com.meta.wearable.dat.camera.types.StreamError
import com.meta.wearable.dat.camera.types.StreamState
import com.meta.wearable.dat.camera.types.VideoQuality
import com.meta.wearable.dat.core.Wearables
import com.meta.wearable.dat.core.selectors.AutoDeviceSelector
import com.meta.wearable.dat.core.session.DeviceSession
import com.meta.wearable.dat.core.session.DeviceSessionState
import com.meta.wearable.dat.core.types.DeviceCompatibility
import com.meta.wearable.dat.core.types.DeviceSessionError
import com.meta.wearable.dat.core.types.LinkState
import com.meta.wearable.dat.core.types.Permission
import com.meta.wearable.dat.core.types.PermissionError
import com.meta.wearable.dat.core.types.PermissionStatus
import com.meta.wearable.dat.core.types.RegistrationState
import com.meta.wearable.dat.core.types.WearablesError
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Diagnostics in Logcat (tag MetaGlasses): every error and every session/camera transition. */
internal fun glassesLog(message: String) = android.util.Log.i("MetaGlasses", message)

class GlassesException(val code: String, message: String) : Exception(message) {
  init {
    android.util.Log.e("MetaGlasses", "$code: $message")
  }
}

data class CameraConfig(val quality: String = "medium", val frameRate: Int = 15) {
  val videoQuality: VideoQuality
    get() = when (quality) {
      "low" -> VideoQuality.LOW
      "high" -> VideoQuality.HIGH
      else -> VideoQuality.MEDIUM
    }
}

/**
 * Copy of rn-meta-glasses' GlassesController.kt (tested on the emulator with simulated glasses),
 * through [ActivityHost] like flutter_meta_glasses and capacitor-meta-glasses. Keep them in sync.
 *
 * Same contract and lessons as the iOS controller (RnMetaGlassesImpl.swift), on the Android DAT:
 * - Wearables.initialize needs BLUETOOTH_CONNECT granted first (Meta's CameraAccess sample).
 * - Registration and the camera permission run from an Activity: startRegistration(activity) and
 *   Wearables.RequestPermissionContract through the activity's result registry. Meta AI returns
 *   through the app's scheme and the SDK picks it up by itself (no handleUrl on Android).
 * - One AutoDeviceSelector for the life of the process; the camera opens lazily with the first
 *   photo and stays open; a dropped stream is reopened by the next photo.
 */
class GlassesController(
  private val context: Context,
  private val host: ActivityHost,
  private val mock: MockSupport,
  private val emit: (Map<String, Any>) -> Unit,
  onFrame: (Map<String, Any>) -> Unit = {},
) {
  /** Live preview frames (startPreview); fed by every camera stream this controller opens. */
  val frames = FrameSampler(context, onFrame)

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val lock = Mutex()

  private var configured = false
  private var selector: AutoDeviceSelector? = null
  private var hasActiveDevice = false
  private val observers = mutableListOf<Job>()

  private var session: DeviceSession? = null
  private var sessionState = DeviceSessionState.IDLE
  private var sessionJobs = mutableListOf<Job>()
  private var glassesAppUpdate = false

  private var camera: Camera? = null
  private var cameraConfig = CameraConfig()
  private var streamState = StreamState.STOPPED
  private var streamJobs = mutableListOf<Job>()
  private var lastStreamError: GlassesException? = null

  private var capturing = false
  private var cameraPermission = "unknown"

  fun destroy() {
    frames.set(null)
    releaseCamera()
    session?.stop()
    scope.cancel()
  }

  // region setup

  suspend fun configure(): Map<String, Any> {
    configureIfNeeded()
    return snapshot()
  }

  private suspend fun configureIfNeeded() {
    if (configured) return
    ensureBluetoothPermission()
    Wearables.initialize(context).onFailure { error, _ ->
      if (error != WearablesError.ALREADY_INITIALIZED) {
        throw GlassesException("NOT_CONFIGURED", "No se pudo inicializar el SDK de Meta: ${error.description}")
      }
    }
    configured = true
    var lastRegistration = Wearables.registrationState.value
    observers += scope.launch {
      Wearables.registrationState.collect { state ->
        // Unregistering stops every session; after authorizing again the camera never opened on
        // the iPhone. A stale selector is one suspect: each new registration gets a fresh one.
        glassesLog("registration → $state, devices: ${Wearables.devices.value.size}")
        if (state == RegistrationState.REGISTERED && lastRegistration != RegistrationState.REGISTERED) renewSelector()
        lastRegistration = state
        refreshPermission()
        publish()
      }
    }
    observers += scope.launch { Wearables.devices.collect { publish() } }
    renewSelector()
  }

  private var selectorJob: Job? = null

  private fun renewSelector() {
    if (session != null) return
    val newSelector = AutoDeviceSelector()
    selector = newSelector
    hasActiveDevice = false
    selectorJob?.cancel()
    selectorJob = scope.launch {
      newSelector.activeDeviceFlow().collect { id ->
        hasActiveDevice = id != null
        publish()
      }
    }
  }

  private suspend fun ensureBluetoothPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val permission = Manifest.permission.BLUETOOTH_CONNECT
    if (ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED) return
    if (!host.requestPermission(permission)) {
      throw GlassesException("BLUETOOTH_DENIED", "Sin el permiso de Bluetooth la app no puede hablar con los lentes.")
    }
  }

  private fun requireConfigured() {
    if (!configured) throw GlassesException("NOT_CONFIGURED", "Llama a configure() primero.")
  }

  fun publish() {
    scope.launch { emit(snapshot()) }
  }

  private suspend fun refreshPermission() {
    if (!configured || Wearables.registrationState.value != RegistrationState.REGISTERED) {
      cameraPermission = "unknown"
      return
    }
    // Bounded: an SDK call that never returns would hang every action behind it.
    withTimeoutOrNull(5_000) { Wearables.checkPermissionStatus(Permission.CAMERA) }?.onSuccess { status ->
      cameraPermission = if (status is PermissionStatus.Granted) "granted" else "denied"
    }
  }

  fun snapshot(): Map<String, Any> = mapOf(
    "configured" to configured,
    "registration" to if (configured) registrationName(Wearables.registrationState.value) else "unavailable",
    "devices" to if (configured) Wearables.devices.value.size else 0,
    "activeDevice" to hasActiveDevice,
    "session" to sessionState.name.lowercase(),
    "camera" to streamName(streamState),
    "cameraPermission" to cameraPermission,
    "updateRequired" to updateRequired(),
    "detail" to if (configured) diagnose() else "El SDK de Meta no está configurado: llama a configure().",
    "mock" to mock.enabled,
  )

  // endregion
  // region registration

  fun register() {
    requireConfigured()
    if (Wearables.registrationState.value == RegistrationState.REGISTERED) return publish()
    val activity = host.activity ?: throw GlassesException("NO_ACTIVITY", "No hay una pantalla activa para abrir Meta AI.")
    try {
      Wearables.startRegistration(activity)
    } catch (e: Exception) {
      throw GlassesException("REGISTRATION_FAILED", "No se pudo abrir Meta AI: ${e.message}")
    }
  }

  suspend fun unregister() {
    requireConfigured()
    disconnect()
    cameraPermission = "unknown"
    val activity = host.activity ?: throw GlassesException("NO_ACTIVITY", "No hay una pantalla activa para abrir Meta AI.")
    Wearables.startUnregistration(activity)
  }

  suspend fun requestCameraPermission(): String {
    requireConfigured()
    if (Wearables.registrationState.value != RegistrationState.REGISTERED) {
      throw GlassesException("NOT_REGISTERED", "Primero autoriza la app en Meta AI (register()).")
    }
    // Meta AI asks the glasses for the permission: with none linked to this app the SDK waits and
    // ends in REQUEST_TIMEOUT (found on the iPhone). Fail with the reason instead, after a short
    // wait: right after register() Meta AI takes a few seconds to list the glasses again (seen on
    // the iPhone: six NO_DEVICE in a row, then it worked).
    if (Wearables.devices.value.isEmpty()) {
      withTimeoutOrNull(5_000) { Wearables.devices.first { it.isNotEmpty() } }
    }
    if (Wearables.devices.value.isEmpty()) {
      throw GlassesException("NO_DEVICE", "No se puede pedir el permiso: ${diagnose()}")
    }
    val result = lock.withLock { host.launchForResult(Wearables.RequestPermissionContract(), Permission.CAMERA) }
    val status = result?.getOrNull() ?: throw permissionError(result?.errorOrNull())
    cameraPermission = if (status is PermissionStatus.Granted) "granted" else "denied"
    publish()
    return cameraPermission
  }

  // endregion
  // region session

  /**
   * Ensures a started session. The SDK allows one session per device and keeps it until it
   * reports STOPPED, so the controller holds on to it until then (found on the iPhone: dropping
   * it early made the next connect fail with SESSION_ALREADY_EXISTS).
   */
  suspend fun connect(timeoutMs: Long) {
    requireConfigured()
    if (Wearables.registrationState.value != RegistrationState.REGISTERED) {
      throw GlassesException("NOT_REGISTERED", "La app no está autorizada en Meta AI: llama a register().")
    }
    val current = session
    if (current != null) {
      when (sessionState) {
        DeviceSessionState.STARTED -> return
        DeviceSessionState.PAUSED -> {
          // Taken off or link dropped for a moment: the same session comes back.
          current.resume()
          if (waitFor(timeoutMs) { sessionState == DeviceSessionState.STARTED || session == null } && session != null) return
          stopSession()
        }
        DeviceSessionState.IDLE, DeviceSessionState.STARTING -> {
          if (waitFor(timeoutMs) { sessionState == DeviceSessionState.STARTED || session == null } && session != null) return
          stopSession()
        }
        else -> stopSession()
      }
    }
    val currentSelector = selector ?: throw GlassesException("NOT_CONFIGURED", "Llama a configure() primero.")
    if (!waitFor(timeoutMs) { hasActiveDevice }) {
      throw GlassesException("NO_DEVICE", "No hay lentes listos. ${diagnose()}")
    }
    val newSession = createSession(currentSelector)
    session = newSession
    sessionState = DeviceSessionState.IDLE
    sessionJobs.forEach { it.cancel() }
    sessionJobs = mutableListOf(
      // Subscribe before start() so no transition is missed (CameraAccess sample).
      scope.launch {
        newSession.state.collect { state ->
          if (session !== newSession) return@collect
          glassesLog("session → $state")
          sessionState = state
          if (state == DeviceSessionState.STOPPED) {
            releaseCamera()
            session = null
          }
          publish()
        }
      },
      scope.launch {
        newSession.errors.collect { error ->
          if (error == DeviceSessionError.DAT_APP_ON_THE_GLASSES_UPDATE_REQUIRED) glassesAppUpdate = true
          publish()
        }
      },
    )
    newSession.start()
    val started = waitFor(timeoutMs) { sessionState == DeviceSessionState.STARTED || session == null }
    if (!started || session == null || sessionState != DeviceSessionState.STARTED) {
      stopSession()
      throw GlassesException(if (started) "SESSION_FAILED" else "TIMEOUT", "Los lentes no abrieron la sesión. ${diagnose()}")
    }
  }

  /** createSession, retried once when the SDK still has a session for the device. */
  private suspend fun createSession(selector: AutoDeviceSelector): DeviceSession {
    repeat(2) { attempt ->
      val created = Wearables.createSession(selector)
      created.getOrNull()?.let { return it }
      val error = created.errorOrNull()
      if (error == DeviceSessionError.DAT_APP_ON_THE_GLASSES_UPDATE_REQUIRED) {
        glassesAppUpdate = true
        publish()
      }
      if (error != DeviceSessionError.SESSION_ALREADY_EXISTS || attempt == 1) throw sessionError(error)
      stopSession()
      kotlinx.coroutines.delay(1_500)
    }
    throw GlassesException("SESSION_FAILED", "Los lentes siguen con una sesión abierta: reinicia la app.")
  }

  /** Stops camera and session and waits (up to 5 s) until the SDK reports the session stopped. */
  private suspend fun stopSession() {
    stopCamera()
    val current = session ?: return
    current.stop()
    waitFor(5_000) { session !== current }
    if (session === current) {
      session = null
      sessionJobs.forEach { it.cancel() }
      sessionJobs.clear()
    }
    sessionState = DeviceSessionState.STOPPED
  }

  suspend fun disconnect() {
    stopPreview()
    stopSession()
    publish()
  }

  // endregion
  // region camera

  suspend fun startCamera(config: CameraConfig, timeoutMs: Long) {
    if (camera != null && streamState == StreamState.STREAMING && config == cameraConfig) return
    if (camera != null) stopCamera()
    connect(timeoutMs)
    val current = session ?: throw GlassesException("SESSION_FAILED", "No hay sesión con los lentes.")

    refreshPermission()
    if (cameraPermission != "granted") {
      throw GlassesException("PERMISSION_DENIED", "Falta el permiso de cámara de los lentes: llama a requestCameraPermission().")
    }

    if (mock.enabled) mock.prepareStream(context)
    val configuration = StreamConfiguration(videoQuality = config.videoQuality, frameRate = config.frameRate, compressVideo = false)
    var added = current.addCamera(configuration)
    if (added.errorOrNull() == DeviceSessionError.CAPABILITY_ALREADY_ADDED) {
      // A camera the controller no longer holds is still attached: only a fresh session clears it.
      stopSession()
      connect(timeoutMs)
      val fresh = session ?: throw GlassesException("SESSION_FAILED", "No hay sesión con los lentes.")
      added = fresh.addCamera(configuration)
    }
    val newCamera = added.getOrNull() ?: throw sessionError(added.errorOrNull())
    camera = newCamera
    cameraConfig = config
    lastStreamError = null
    val stream = newCamera.stream
    var wasActive = false
    streamJobs = mutableListOf(
      scope.launch {
        stream.state.collect { state ->
          if (camera !== newCamera) return@collect
          glassesLog("camera → $state")
          streamState = state
          if (state == StreamState.STARTING || state == StreamState.STARTED || state == StreamState.STREAMING) {
            wasActive = true
          }
          // A stream that stopped on its own still holds the camera capability: release it, or
          // the next addCamera fails with CAPABILITY_ALREADY_ADDED (found on the iPhone). Only
          // after it was active: the StateFlow replays STOPPED on subscribe, and releasing then
          // closed the new camera before start() (found on the emulator).
          if (wasActive && (state == StreamState.STOPPED || state == StreamState.CLOSED)) releaseCamera()
          publish()
        }
      },
      // Off the main thread: up to 30 decoded frames per second, nearly all dropped.
      scope.launch(Dispatchers.Default) { stream.videoStream.collect { frames.offer(it) } },
      scope.launch {
        stream.errorStream.collect { error ->
          // STREAM_ERROR is a warning ("the stream can continue regardless"): treating it as fatal
          // closed the camera on the emulator. Only errors that end the stream abort it.
          if (error == StreamError.STREAM_ERROR) {
            android.util.Log.w("RnMetaGlasses", "Stream warning: ${error.description}")
          } else {
            lastStreamError = streamError(error)
          }
        }
      },
    )
    stream.start().onFailure { error, _ ->
      stopCamera()
      throw streamError(error)
    }
    val streaming = waitFor(timeoutMs) {
      streamState == StreamState.STREAMING || camera == null || lastStreamError != null
    }
    if (!streaming || camera == null || streamState != StreamState.STREAMING) {
      val error = lastStreamError
      stopCamera()
      throw error ?: GlassesException("TIMEOUT", "La cámara de los lentes no arrancó. ${diagnose()}")
    }
  }

  // region live preview

  /**
   * Opens session and camera if needed and sends `config.fps` JPEG frames per second to
   * `onFrame` until stopPreview(), stopCamera() or disconnect(). Survives the camera reopening.
   */
  suspend fun startPreview(config: PreviewConfig, timeoutMs: Long) {
    frames.set(config)
    try {
      if (camera == null || streamState != StreamState.STREAMING) startCamera(cameraConfig, timeoutMs)
    } catch (e: Exception) {
      frames.set(null)
      throw e
    }
    glassesLog("preview on: ${config.fps} fps, ${config.maxSide} px")
  }

  fun stopPreview() {
    if (frames.active) glassesLog("preview off")
    frames.set(null)
  }

  // endregion

  fun stopCamera() {
    stopPreview()
    releaseCamera()
    publish()
  }

  /** Forgets the camera AND detaches it from the session (a stopped camera cannot be reused). */
  private fun releaseCamera() {
    val current = camera
    streamJobs.forEach { it.cancel() }
    streamJobs.clear()
    camera = null
    streamState = StreamState.STOPPED
    current?.stop()
  }

  // endregion
  // region photo

  suspend fun capturePhoto(maxSide: Int, jpegQuality: Int, includeBase64: Boolean, timeoutMs: Long): Map<String, Any> {
    val start = System.nanoTime()
    if (camera == null || streamState != StreamState.STREAMING) startCamera(cameraConfig, timeoutMs)
    val stream = camera?.stream ?: throw GlassesException("CAMERA_FAILED", "La cámara de los lentes no quedó abierta.")
    if (capturing) throw GlassesException("BUSY", "Ya hay una foto en curso.")
    capturing = true
    try {
      // The SDK gives up after 10 s on its own; this is the backstop.
      val result = withTimeoutOrNull(minOf(timeoutMs, 12_000L)) { stream.capturePhoto() }
        ?: throw GlassesException("TIMEOUT", "Los lentes no entregaron la foto a tiempo.")
      val photo = result.getOrNull()
        ?: throw GlassesException("CAPTURE_FAILED", "Los lentes no entregaron la foto: ${result.errorOrNull()?.description}")
      return withContext(Dispatchers.Default) {
        encode(photo, maxSide, jpegQuality, includeBase64, (System.nanoTime() - start) / 1_000_000)
      }
    } finally {
      capturing = false
    }
  }

  private fun encode(photo: PhotoData, maxSide: Int, jpegQuality: Int, includeBase64: Boolean, latencyMs: Long): Map<String, Any> {
    val original = when (photo) {
      is PhotoData.Bitmap -> photo.bitmap
      is PhotoData.HEIC -> decodeWithOrientation(photo.data)
    } ?: throw GlassesException("CAPTURE_FAILED", "No se pudo decodificar la foto de los lentes.")
    val longest = maxOf(original.width, original.height)
    val resized = if (longest > maxSide) {
      val ratio = maxSide.toFloat() / longest
      Bitmap.createScaledBitmap(original, Math.round(original.width * ratio), Math.round(original.height * ratio), true)
    } else original
    val bytes = ByteArrayOutputStream().use { out ->
      resized.compress(Bitmap.CompressFormat.JPEG, jpegQuality, out)
      out.toByteArray()
    }
    glassesLog("photo ${resized.width}×${resized.height} in $latencyMs ms")
    val timestamp = System.currentTimeMillis()
    val file = File(context.cacheDir, "meta-glasses-$timestamp.jpg").apply { writeBytes(bytes) }
    return mapOf(
      "uri" to "file://${file.absolutePath}",
      "base64" to if (includeBase64) Base64.encodeToString(bytes, Base64.NO_WRAP) else "",
      "width" to resized.width,
      "height" to resized.height,
      "bytes" to bytes.size,
      "originalWidth" to original.width,
      "originalHeight" to original.height,
      "latencyMs" to latencyMs.toDouble(),
      "timestamp" to timestamp.toDouble(),
    )
  }

  // The glasses store orientation in EXIF, which BitmapFactory does not apply (CameraAccess sample).
  private fun decodeWithOrientation(data: java.nio.ByteBuffer): Bitmap? {
    val buffer = data.duplicate().apply { rewind() }
    val bytes = ByteArray(buffer.remaining()).also { buffer.get(it) }
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
    val orientation = ExifInterface(bytes.inputStream())
      .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    val degrees = when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90f
      ExifInterface.ORIENTATION_ROTATE_180 -> 180f
      ExifInterface.ORIENTATION_ROTATE_270 -> 270f
      else -> return bitmap
    }
    val matrix = Matrix().apply { postRotate(degrees) }
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
  }

  // endregion
  // region audio and mock

  fun audioRoute(): Map<String, Any> {
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val output = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.communicationDevice else null
    val bluetoothTypes = setOf(
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_BLE_HEADSET,
    )
    val input = audio.getDevices(AudioManager.GET_DEVICES_INPUTS).firstOrNull { it.type in bluetoothTypes }
    return mapOf(
      "output" to (output?.let { typeName(it.type) } ?: ""),
      "outputName" to (output?.productName?.toString() ?: ""),
      "input" to (input?.let { typeName(it.type) } ?: ""),
      "inputName" to (input?.productName?.toString() ?: ""),
      "bluetooth" to (output?.type in bluetoothTypes),
    )
  }

  private fun typeName(type: Int): String = when (type) {
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth_sco"
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetooth_a2dp"
    AudioDeviceInfo.TYPE_BLE_HEADSET -> "ble_headset"
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
    AudioDeviceInfo.TYPE_WIRED_HEADSET -> "wired_headset"
    else -> "type_$type"
  }

  suspend fun enableMock(imageUri: String) {
    // MockDeviceKit replaces the SDK's device layer: enable it before initialize, then configure.
    mock.enable(context, imageUri)
    configureIfNeeded()
    refreshPermission()
    publish()
  }

  suspend fun disableMock() {
    if (!mock.enabled) return
    disconnect()
    mock.disable(context)
    publish()
  }

  // endregion
  // region helpers

  private suspend fun waitFor(timeoutMs: Long, done: () -> Boolean): Boolean {
    val deadline = System.currentTimeMillis() + timeoutMs
    while (!done()) {
      if (System.currentTimeMillis() > deadline) return false
      kotlinx.coroutines.delay(100)
    }
    return true
  }

  private fun devices() = Wearables.devices.value.mapNotNull { Wearables.devicesMetadata[it]?.value }

  private fun updateRequired(): String {
    if (!configured) return "none"
    for (device in devices()) {
      when (device.compatibility) {
        DeviceCompatibility.DEVICE_UPDATE_REQUIRED -> return "firmware"
        DeviceCompatibility.SDK_UPDATE_REQUIRED -> return "sdk"
        else -> Unit
      }
    }
    return if (glassesAppUpdate) "glassesApp" else "none"
  }

  private fun diagnose(): String {
    when (Wearables.registrationState.value) {
      RegistrationState.UNAVAILABLE -> return "Meta AI no está disponible: instálala y vincula tus lentes."
      RegistrationState.AVAILABLE -> return "Autoriza esta app en Meta AI (register())."
      RegistrationState.REGISTERING -> return "Esperando la autorización en Meta AI…"
      RegistrationState.UNREGISTERING -> return "Quitando la autorización en Meta AI…"
      else -> Unit
    }
    val list = devices()
    // Only one Wearables DAT app can use the glasses at a time (Meta's BirdSpotter sample).
    if (list.isEmpty()) {
      return "Esta app no ve tus lentes. Si otra app que usa los lentes está abierta o autorizada, ciérrala o quítale la autorización; si no, abre Meta AI y comprueba que tus lentes están vinculados y encendidos."
    }
    val reasons = list.map { device ->
      val name = device.name.ifEmpty { "Lentes" }
      when {
        device.compatibility == DeviceCompatibility.DEVICE_UPDATE_REQUIRED -> "$name: actualiza el firmware desde Meta AI."
        device.compatibility == DeviceCompatibility.SDK_UPDATE_REQUIRED -> "$name: requieren una versión más nueva de esta app."
        device.linkState == LinkState.CONNECTED ->
          if (hasActiveDevice) "$name: listos." else "$name: conectados; despliégalos y póntelos."
        device.linkState == LinkState.CONNECTING -> "$name: conectándose…"
        else -> "$name: sin enlace con Meta AI. Abre Meta AI y espera a que aparezcan conectados (el audio Bluetooth puede seguir conectado aunque este enlace no)."
      }
    }.toMutableList()
    if (cameraPermission == "denied") reasons += "Falta el permiso de cámara en Meta AI."
    return reasons.joinToString(" ")
  }

  private fun registrationName(state: RegistrationState) = when (state) {
    RegistrationState.UNAVAILABLE -> "unavailable"
    RegistrationState.AVAILABLE -> "available"
    RegistrationState.REGISTERING -> "registering"
    RegistrationState.REGISTERED -> "registered"
    RegistrationState.UNREGISTERING -> "unregistering"
  }

  private fun streamName(state: StreamState) = when (state) {
    StreamState.STARTING, StreamState.STARTED -> "starting"
    StreamState.STREAMING -> "streaming"
    StreamState.PAUSED -> "paused"
    StreamState.STOPPING -> "stopping"
    StreamState.STOPPED, StreamState.CLOSED -> "stopped"
  }

  private fun permissionError(error: PermissionError?): GlassesException = when (error) {
    PermissionError.NO_DEVICE, PermissionError.NO_DEVICE_WITH_CONNECTION, PermissionError.CONNECTION_ERROR ->
      GlassesException("NO_DEVICE", "No se pudo pedir el permiso (${error.description}). ${diagnose()}")
    PermissionError.META_AI_NOT_INSTALLED ->
      GlassesException("REGISTRATION_FAILED", "Instala la app Meta AI y vincula tus lentes.")
    PermissionError.REQUEST_IN_PROGRESS ->
      GlassesException("BUSY", "Ya hay una solicitud de permiso abierta en Meta AI.")
    PermissionError.REQUEST_TIMEOUT ->
      GlassesException("TIMEOUT", "Meta AI no respondió a la solicitud de permiso. ${diagnose()}")
    else -> GlassesException("PERMISSION_DENIED", "No se pudo pedir el permiso: ${error?.description ?: "sin respuesta"}.")
  }

  private fun sessionError(error: DeviceSessionError?): GlassesException = when (error) {
    DeviceSessionError.NOT_REGISTERED ->
      GlassesException("NOT_REGISTERED", "La app no está autorizada en Meta AI: llama a register().")
    DeviceSessionError.NO_ELIGIBLE_DEVICE, DeviceSessionError.DEVICE_DISCONNECTED ->
      GlassesException("NO_DEVICE", "No hay lentes listos para una sesión. ${diagnose()}")
    DeviceSessionError.CAPABILITY_DENIED ->
      GlassesException("PERMISSION_DENIED", "Falta el permiso de cámara de los lentes (Meta AI → Conexiones de apps).")
    DeviceSessionError.DAT_APP_ON_THE_GLASSES_UPDATE_REQUIRED ->
      GlassesException("UPDATE_REQUIRED", "Actualiza la app de los lentes: Meta AI → Conexiones de apps (App Connections).")
    DeviceSessionError.INSUFFICIENT_SDK_VERSION ->
      GlassesException("UPDATE_REQUIRED", "Los lentes requieren una versión más nueva de esta app.")
    DeviceSessionError.THERMAL_CRITICAL, DeviceSessionError.THERMAL_EMERGENCY,
    DeviceSessionError.PEAK_POWER_SHUTDOWN, DeviceSessionError.BATTERY_CRITICAL ->
      GlassesException("DEVICE_HEALTH", "Los lentes rechazaron la sesión: ${error.description}.")
    else -> GlassesException("SESSION_FAILED", "No se pudo iniciar la sesión: ${error?.description ?: "error desconocido"}.")
  }

  private fun streamError(error: StreamError): GlassesException = when (error) {
    StreamError.PERMISSIONS_DENIED ->
      GlassesException("PERMISSION_DENIED", "Falta el permiso de cámara de los lentes (Meta AI → Conexiones de apps).")
    StreamError.HINGE_CLOSED -> GlassesException("NO_DEVICE", "Los lentes están plegados: despliégalos.")
    StreamError.THERMAL_HOT, StreamError.BATTERY_LOW, StreamError.PEAK_POWER_LIMIT ->
      GlassesException("DEVICE_HEALTH", "Los lentes rechazaron la cámara: ${error.description}.")
    StreamError.TIMEOUT -> GlassesException("TIMEOUT", "La cámara de los lentes no respondió a tiempo.")
    else -> GlassesException("CAMERA_FAILED", "Error de la cámara de los lentes: ${error.description}.")
  }

  // endregion
}
