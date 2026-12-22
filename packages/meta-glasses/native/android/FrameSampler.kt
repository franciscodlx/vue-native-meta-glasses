package dev.franciscodlx.vnmetaglasses

import android.content.Context
import android.graphics.Bitmap
import android.util.Base64
import com.meta.wearable.dat.camera.types.VideoFrame
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Live preview: what JavaScript asked for in startPreview(). */
data class PreviewConfig(
  val fps: Double = 5.0,
  val maxSide: Int = 480,
  val jpegQuality: Int = 50,
  val includeBase64: Boolean = false,
)

/**
 * Turns the camera stream into a few small JPEG frames per second for JavaScript.
 *
 * The SDK delivers every frame (up to 30 fps) already decoded (`compressVideo = false`) as I420.
 * Frames are dropped, not queued: one is encoded at a time and only when `1 / fps` has passed.
 * The frame is scaled while converting from YUV (nearest neighbour), so a 720p frame never
 * becomes a full-size bitmap. Each frame is a file (`meta-glasses-preview-<seq>.jpg`, the last 30 are
 * kept: an image view may still be loading one) and, when asked, base64.
 */
class FrameSampler(
  private val context: Context,
  private val emit: (Map<String, Any>) -> Unit,
) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private val busy = AtomicBoolean(false)

  @Volatile private var config: PreviewConfig? = null
  @Volatile private var lastAt = 0L
  private var seq = 0

  val active: Boolean
    get() = config != null

  fun set(next: PreviewConfig?) {
    config = next
    lastAt = 0L
  }

  fun offer(frame: VideoFrame) {
    val current = config ?: return
    val now = System.nanoTime()
    if (now - lastAt < (1_000_000_000 / max(current.fps, 0.5)).toLong()) return
    if (frame.isCompressed || !busy.compareAndSet(false, true)) return
    lastAt = now
    val width = frame.width
    val height = frame.height
    val buffer = frame.buffer.duplicate()
    if (width <= 0 || height <= 0 || buffer.remaining() < width * height * 3 / 2) {
      busy.set(false)
      return
    }
    // The SDK may reuse its buffer: copy before leaving the collector.
    val yuv = ByteArray(buffer.remaining())
    buffer.get(yuv)
    val n = ++seq
    scope.launch {
      try {
        encode(yuv, width, height, current, n)
      } catch (e: Exception) {
        android.util.Log.w("MetaGlasses", "preview frame failed: ${e.message}")
      } finally {
        busy.set(false)
      }
    }
  }

  private fun encode(yuv: ByteArray, width: Int, height: Int, config: PreviewConfig, n: Int) {
    val bitmap = i420ToBitmap(yuv, width, height, config.maxSide)
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, config.jpegQuality, out)
    val jpeg = out.toByteArray()
    val dir = context.cacheDir
    val file = File(dir, "meta-glasses-preview-$n.jpg")
    file.writeBytes(jpeg)
    File(dir, "meta-glasses-preview-${n - 30}.jpg").delete()
    if (this.config == null) return
    emit(
      mapOf(
        "uri" to "file://${file.absolutePath}",
        "base64" to if (config.includeBase64) Base64.encodeToString(jpeg, Base64.NO_WRAP) else "",
        "width" to bitmap.width,
        "height" to bitmap.height,
        "bytes" to jpeg.size,
        "seq" to n,
        "timestamp" to System.currentTimeMillis().toDouble(),
      ),
    )
    bitmap.recycle()
  }

  companion object {
    /** I420 (Y plane, then U and V at half resolution) to an ARGB bitmap no larger than maxSide. */
    fun i420ToBitmap(yuv: ByteArray, width: Int, height: Int, maxSide: Int): Bitmap {
      val scale = minOf(1.0, maxSide.toDouble() / max(width, height))
      val outW = max(1, (width * scale).roundToInt())
      val outH = max(1, (height * scale).roundToInt())
      val uOffset = width * height
      val vOffset = uOffset + (width / 2) * (height / 2)
      val chromaWidth = width / 2
      val pixels = IntArray(outW * outH)
      for (oy in 0 until outH) {
        val y = minOf(height - 1, (oy / scale).toInt())
        val yRow = y * width
        val cRow = (y / 2) * chromaWidth
        for (ox in 0 until outW) {
          val x = minOf(width - 1, (ox / scale).toInt())
          val luma = (yuv[yRow + x].toInt() and 0xff) - 16
          val u = (yuv[uOffset + cRow + x / 2].toInt() and 0xff) - 128
          val v = (yuv[vOffset + cRow + x / 2].toInt() and 0xff) - 128
          val c = 1192 * max(luma, 0)
          val r = ((c + 1634 * v) shr 10).coerceIn(0, 255)
          val g = ((c - 833 * v - 400 * u) shr 10).coerceIn(0, 255)
          val b = ((c + 2066 * u) shr 10).coerceIn(0, 255)
          pixels[oy * outW + ox] = (0xff shl 24) or (r shl 16) or (g shl 8) or b
        }
      }
      return Bitmap.createBitmap(pixels, outW, outH, Bitmap.Config.ARGB_8888)
    }
  }
}
