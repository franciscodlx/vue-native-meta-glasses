package dev.franciscodlx.vnmetaglasses

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import com.vuenative.core.NativeBridge
import com.vuenative.core.NativeModule
import java.lang.ref.WeakReference
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONObject

/**
 * Vue Native module over GlassesController (Meta Wearables DAT).
 *
 * One method, `call(method, argsJson)`, answers a JSON string; errors go back as
 * "CODE: message" and every status change as the global event `metaGlassesStatus`. Vue Native's
 * activity is an AppCompatActivity, so permissions and Meta AI's permission contract go through
 * its ActivityResultRegistry, like in the other libraries.
 */
class MetaGlassesModule : NativeModule, ActivityHost {
  override val moduleName: String = "MetaGlasses"

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var app: Application? = null
  private var bridge: NativeBridge? = null
  private var current = WeakReference<Activity>(null)
  private var controller: GlassesController? = null

  private val lifecycle = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityResumed(activity: Activity) { current = WeakReference(activity) }
    override fun onActivityCreated(activity: Activity, state: Bundle?) { current = WeakReference(activity) }
    override fun onActivityDestroyed(activity: Activity) { if (current.get() === activity) current.clear() }
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
  }

  override fun initialize(context: Context, bridge: NativeBridge) {
    this.bridge = bridge
    if (context is Activity) current = WeakReference(context)
    val application = context.applicationContext as Application
    app = application
    application.registerActivityLifecycleCallbacks(lifecycle)
  }

  private fun controller(): GlassesController {
    controller?.let { return it }
    val context = app?.applicationContext
      ?: throw GlassesException("NOT_CONFIGURED", "El módulo todavía no se inicializa.")
    return GlassesController(
      context = context,
      host = this,
      mock = MockSupport(),
      emit = { status ->
        bridge?.dispatchGlobalEvent("metaGlassesStatus", mapOf("status" to JSONObject(status).toString()))
      },
      // Frames are encoded off the main thread: hand them to the bridge from the main one.
      onFrame = { frame ->
        val json = JSONObject(frame).toString()
        scope.launch { bridge?.dispatchGlobalEvent("metaGlassesFrame", mapOf("frame" to json)) }
      },
    ).also { controller = it }
  }

  override fun invoke(method: String, args: List<Any?>, bridge: NativeBridge, callback: (Any?, String?) -> Unit) {
    val name = args.getOrNull(0) as? String
    if (method != "call" || name == null) {
      callback(null, "UNKNOWN: Método desconocido: $method")
      return
    }
    if (name == "handleUrl") {
      // Android has no callback URL: Meta AI answers through activity results.
      callback("false", null)
      return
    }
    val options = runCatching { JSONObject(args.getOrNull(1) as? String ?: "{}") }.getOrDefault(JSONObject())
    scope.launch {
      try {
        val result = run(name, options)
        callback(if (result == null) "null" else JSONObject(result).toString(), null)
      } catch (e: GlassesException) {
        callback(null, "${e.code}: ${e.message}")
      } catch (e: Exception) {
        callback(null, "UNKNOWN: ${e.message ?: e}")
      }
    }
  }

  override fun destroy() {
    app?.unregisterActivityLifecycleCallbacks(lifecycle)
    controller?.destroy()
    controller = null
    scope.cancel()
  }

  private suspend fun run(method: String, options: JSONObject): Map<String, Any>? {
    val controller = controller()
    val timeout = options.optLong("timeoutMs", 20_000)
    return when (method) {
      "configure" -> controller.configure()
      "getStatus" -> controller.snapshot()
      "register" -> { controller.register(); null }
      "unregister" -> { controller.unregister(); null }
      "requestCameraPermission" -> mapOf("status" to controller.requestCameraPermission())
      "connect" -> { controller.connect(timeout); null }
      "startCamera" -> {
        controller.startCamera(CameraConfig(options.optString("quality", "medium"), options.optInt("frameRate", 15)), timeout)
        null
      }
      "capturePhoto" -> {
        val quality = (options.optDouble("jpegQuality", 0.7) * 100).toInt().coerceIn(1, 100)
        controller.capturePhoto(options.optInt("maxSide", 1024), quality, options.optBoolean("includeBase64", false), timeout)
      }
      "startPreview" -> {
        val quality = (options.optDouble("jpegQuality", 0.5) * 100).toInt().coerceIn(1, 100)
        controller.startPreview(
          PreviewConfig(options.optDouble("fps", 5.0), options.optInt("maxSide", 480), quality, options.optBoolean("includeBase64", false)),
          timeout,
        )
        null
      }
      "stopPreview" -> { controller.stopPreview(); null }
      "stopCamera" -> { controller.stopCamera(); null }
      "disconnect" -> { controller.disconnect(); null }
      "getAudioRoute" -> controller.audioRoute()
      "enableMock" -> { controller.enableMock(options.optString("imageUri", "")); null }
      "disableMock" -> { controller.disableMock(); null }
      else -> throw GlassesException("UNKNOWN", "Método desconocido: $method")
    }
  }

  // region ActivityHost

  override val activity: Activity?
    get() = current.get()

  override suspend fun requestPermission(permission: String): Boolean =
    launchForResult(ActivityResultContracts.RequestPermission(), permission) == true

  override suspend fun <I, O> launchForResult(contract: ActivityResultContract<I, O>, input: I): O? {
    val host = current.get() as? ComponentActivity
      ?: throw GlassesException("NO_ACTIVITY", "No hay una pantalla activa desde la cual pedirlo.")
    return suspendCancellableCoroutine { cont ->
      val key = "vue-native-meta-glasses-${UUID.randomUUID()}"
      var launcher: ActivityResultLauncher<I>? = null
      launcher = host.activityResultRegistry.register(key, contract) { result ->
        launcher?.unregister()
        if (cont.isActive) cont.resume(result)
      }
      cont.invokeOnCancellation { launcher.unregister() }
      launcher.launch(input)
    }
  }

  // endregion
}
