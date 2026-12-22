package dev.franciscodlx.nsmetaglasses

import android.content.Context
import android.content.pm.ApplicationInfo

/**
 * Simulated glasses with Meta's MockDeviceKit.
 *
 * The generated module is compiled inside VueNativeCore, one library for debug and release, so
 * there are no debug and release source sets here. Instead MockDeviceKit is `compileOnly` in
 * VueNativeCore and `debugImplementation` in the app (both added by `setup`): a release app does
 * not carry it, and this class refuses when the app is not debuggable or the kit is missing.
 */
class MockSupport {
  private var kit: MockKit? = null

  val enabled: Boolean
    get() = kit != null

  fun enable(context: Context, imageUri: String) {
    val debuggable = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    val available = runCatching { Class.forName("com.meta.wearable.dat.mockdevice.MockDeviceKit") }.isSuccess
    if (!debuggable || !available) {
      throw GlassesException("MOCK_UNAVAILABLE", "Los lentes simulados solo existen en builds debug.")
    }
    val current = kit ?: MockKit().also { kit = it }
    current.enable(context, imageUri)
  }

  /**
   * Called before each new camera stream. The mock plays its H.265 feed once: a second stream
   * found no frames left ("No video frames available", CRITICAL_STREAM_ERROR on reopen), so the
   * feed is loaded again every time.
   */
  fun prepareStream(context: Context) {
    kit?.prepareStream(context)
  }

  fun disable(context: Context) {
    kit?.disable(context)
    kit = null
  }
}
