package expo.modules.audio

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import java.io.IOException
import kotlin.math.max
import kotlin.math.min

/**
 * Metrolist/OuterTune-style chunked HTTP/2 Range DataSource for YouTube GVS (googlevideo.com).
 *
 * YouTube's IOS/ANDROID_VR GVS servers reject unbounded GETs (and >9MB ranges) with HTTP 403,
 * while serving 512 KB Range chunks at full unthrottled speed (HTTP 206 Partial Content) with
 * exact Content-Range total byte length for instant duration & scrubbing in Media3 ExoPlayer.
 *
 * For all non-googlevideo URLs, delegates transparently to the upstream DataSource with zero overhead.
 */
@UnstableApi
class YoutubeChunkedDataSource(
  private val upstreamFactory: DataSource.Factory
) : DataSource {

  private val upstream: DataSource = upstreamFactory.createDataSource()
  private var passthrough = true
  private var upstreamOpened = false

  private var baseSpec: DataSpec? = null
  private var currentPos: Long = 0L
  private var requestedEnd: Long = C.LENGTH_UNSET.toLong()
  private var totalResourceLength: Long = C.LENGTH_UNSET.toLong()
  private var chunkBytesRemaining: Long = 0L
  private var lastHeaders: Map<String, List<String>> = emptyMap()

  override fun addTransferListener(transferListener: TransferListener) {
    upstream.addTransferListener(transferListener)
  }

  @Throws(IOException::class)
  override fun open(dataSpec: DataSpec): Long {
    closeUpstreamQuietly()
    val host = dataSpec.uri.host?.lowercase().orEmpty()
    val isGvs = host.contains("googlevideo.com")

    if (!isGvs) {
      passthrough = true
      val res = upstream.open(dataSpec)
      upstreamOpened = true
      return res
    }

    passthrough = false
    baseSpec = dataSpec
    currentPos = dataSpec.position
    requestedEnd = if (dataSpec.length != C.LENGTH_UNSET.toLong()) {
      dataSpec.position + dataSpec.length
    } else {
      C.LENGTH_UNSET.toLong()
    }
    totalResourceLength = C.LENGTH_UNSET.toLong()
    chunkBytesRemaining = 0L
    lastHeaders = emptyMap()

    openNextChunk()

    return when {
      requestedEnd != C.LENGTH_UNSET.toLong() && totalResourceLength != C.LENGTH_UNSET.toLong() ->
        max(0L, min(requestedEnd, totalResourceLength) - dataSpec.position)
      requestedEnd != C.LENGTH_UNSET.toLong() ->
        max(0L, requestedEnd - dataSpec.position)
      totalResourceLength != C.LENGTH_UNSET.toLong() ->
        max(0L, totalResourceLength - dataSpec.position)
      else -> C.LENGTH_UNSET.toLong()
    }
  }

  @Throws(IOException::class)
  private fun openNextChunk(): Boolean {
    closeUpstreamQuietly()
    val spec = baseSpec ?: return false

    val endLimit = effectiveEndLimit()
    if (endLimit != C.LENGTH_UNSET.toLong() && currentPos >= endLimit) {
      chunkBytesRemaining = 0L
      return false
    }

    var chunkLen = CHUNK_SIZE
    if (endLimit != C.LENGTH_UNSET.toLong()) {
      chunkLen = min(chunkLen, endLimit - currentPos)
    }
    if (chunkLen <= 0L) {
      chunkBytesRemaining = 0L
      return false
    }

    val chunkSpec = spec.buildUpon()
      .setPosition(currentPos)
      .setLength(chunkLen)
      .build()

    val openedLen = upstream.open(chunkSpec)
    upstreamOpened = true
    lastHeaders = upstream.responseHeaders

    if (totalResourceLength == C.LENGTH_UNSET.toLong()) {
      parseTotalFromContentRange(lastHeaders)?.let { total ->
        if (total > 0L) {
          totalResourceLength = total
        }
      }
    }

    chunkBytesRemaining = if (openedLen != C.LENGTH_UNSET.toLong()) {
      openedLen
    } else {
      val knownEnd = effectiveEndLimit()
      if (knownEnd != C.LENGTH_UNSET.toLong()) {
        min(chunkLen, max(0L, knownEnd - currentPos))
      } else {
        chunkLen
      }
    }
    return chunkBytesRemaining > 0L
  }

  private fun effectiveEndLimit(): Long {
    val hasReq = requestedEnd != C.LENGTH_UNSET.toLong()
    val hasTot = totalResourceLength != C.LENGTH_UNSET.toLong()
    return when {
      hasReq && hasTot -> min(requestedEnd, totalResourceLength)
      hasReq -> requestedEnd
      hasTot -> totalResourceLength
      else -> C.LENGTH_UNSET.toLong()
    }
  }

  @Throws(IOException::class)
  override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
    if (passthrough) {
      return upstream.read(buffer, offset, length)
    }
    if (length == 0) return 0

    while (true) {
      if (chunkBytesRemaining <= 0L) {
        if (!openNextChunk()) {
          return C.RESULT_END_OF_INPUT
        }
      }
      val toRead = min(length.toLong(), chunkBytesRemaining).toInt()
      val bytesRead = upstream.read(buffer, offset, toRead)
      if (bytesRead == C.RESULT_END_OF_INPUT) {
        chunkBytesRemaining = 0L
        val endLimit = effectiveEndLimit()
        if (endLimit != C.LENGTH_UNSET.toLong() && currentPos < endLimit) {
          if (openNextChunk()) continue
        }
        return C.RESULT_END_OF_INPUT
      }
      if (bytesRead > 0) {
        currentPos += bytesRead
        chunkBytesRemaining -= bytesRead
        return bytesRead
      }
      return bytesRead
    }
  }

  override fun getUri(): Uri? = if (passthrough) upstream.uri else (upstream.uri ?: baseSpec?.uri)

  override fun getResponseHeaders(): Map<String, List<String>> =
    if (passthrough) upstream.responseHeaders else lastHeaders

  @Throws(IOException::class)
  override fun close() {
    baseSpec = null
    chunkBytesRemaining = 0L
    totalResourceLength = C.LENGTH_UNSET.toLong()
    requestedEnd = C.LENGTH_UNSET.toLong()
    lastHeaders = emptyMap()
    closeUpstreamQuietly()
  }

  private fun closeUpstreamQuietly() {
    if (upstreamOpened) {
      upstreamOpened = false
      try {
        upstream.close()
      } catch (_: Throwable) {}
    }
  }

  class Factory(private val upstreamFactory: DataSource.Factory) : DataSource.Factory {
    override fun createDataSource(): DataSource = YoutubeChunkedDataSource(upstreamFactory)
  }

  companion object {
    // 512 KB chunk: verified HTTP 206 at 1.55+ MB/s on YouTube IOS/ANDROID_VR GVS without 403!
    private const val CHUNK_SIZE = 512L * 1024L
    private val CONTENT_RANGE_TOTAL_REGEX = Regex("""bytes\s+\d+-\d+/(\d+)""", RegexOption.IGNORE_CASE)

    private fun parseTotalFromContentRange(headers: Map<String, List<String>>): Long? {
      for ((k, vals) in headers) {
        if (k.equals("Content-Range", ignoreCase = true)) {
          val raw = vals.firstOrNull() ?: continue
          val m = CONTENT_RANGE_TOTAL_REGEX.find(raw) ?: continue
          return m.groupValues[1].toLongOrNull()
        }
      }
      return null
    }
  }
}
