package com.oneuimusic.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Environment
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.text.Normalizer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.max
import kotlin.math.min

data class QueueJobSummary(
    val jobId: String,
    val title: String,
    val format: String,
    val kind: String // "url" | "pcsync"
)

/**
 * Thread-safe event bus linking PotlyfyDownloadService (which outlives the RN UI in background)
 * back to YtmDownloaderModule whenever React Native is active.
 */
object PotlyfyDownloadBus {
    @Volatile
    var onProgress: ((Float, Long, String, String) -> Unit)? = null

    @Volatile
    var onFinished: ((String, Boolean, String, Int) -> Unit)? = null

    @Volatile
    var onQueueChanged: ((QueueJobSummary?, List<QueueJobSummary>) -> Unit)? = null

    @Volatile
    var isRunning: Boolean = false

    @Volatile
    var isPaused: Boolean = false

    @Volatile
    var lastProgress: Float = 0f

    @Volatile
    var lastLine: String = ""

    @Volatile
    var lastStatus: String = "idle"

    @Volatile
    var activeJob: QueueJobSummary? = null

    @Volatile
    var queuedJobs: List<QueueJobSummary> = emptyList()

    val payloads = ConcurrentHashMap<String, String>()
    val pendingCompletions = ConcurrentHashMap<String, (Result<Map<String, Any>>) -> Unit>()

    fun emitQueue(active: QueueJobSummary?, pending: List<QueueJobSummary>) {
        activeJob = active
        queuedJobs = pending
        isRunning = active != null || pending.isNotEmpty()
        try {
            onQueueChanged?.invoke(active, pending)
        } catch (_: Exception) {}
    }

    fun emitProgress(progress: Float, etaSeconds: Long, line: String, status: String) {
        lastProgress = progress
        lastLine = line
        lastStatus = status
        isPaused = (status == "paused")
        isRunning = (status == "starting" || status == "downloading" || status == "processing" || status == "paused") || queuedJobs.isNotEmpty()
        try {
            onProgress?.invoke(progress, etaSeconds, line, status)
        } catch (_: Exception) {}
    }

    fun emitFinished(jobId: String, ok: Boolean, message: String, count: Int) {
        DiagnosticRing.add("download", "finished ok=$ok count=$count")
        if (queuedJobs.isEmpty()) {
            isRunning = false
            isPaused = false
        }
        lastStatus = if (ok) "done" else "error"
        lastProgress = if (ok) 100f else 0f
        lastLine = message
        try {
            onFinished?.invoke(jobId, ok, message, count)
        } catch (_: Exception) {}
    }
}

/**
 * Real Android ForegroundService (dataSync) for fast, uninterrupted background downloads:
 * - Keeps CPU (WakeLock) + Wi-Fi (WifiLock) alive while screen is off or user switches apps
 * - Displays live One UI progress notification with working Cancel button
 * - Downloads playlists 3x-5x faster via 3 parallel workers + concurrent fragments (-N 4) +
 *   native M4A/AAC (zero CPU transcode) or fast MP3 + direct HTTP square cover fetching
 */
class PotlyfyDownloadService : Service() {

    companion object {
        private const val TAG = "PotlyfyDownloadSvc"
        private const val CHANNEL_ID = "potlyfy_downloads"
        private const val NOTIF_ID = 4479
        private const val DONE_NOTIF_ID = 4480

        const val ACTION_ENQUEUE_URL = "com.oneuimusic.app.ACTION_ENQUEUE_URL"
        const val ACTION_ENQUEUE_PC_SYNC = "com.oneuimusic.app.ACTION_ENQUEUE_PC_SYNC"
        const val ACTION_TOGGLE_PAUSE = "com.oneuimusic.app.ACTION_TOGGLE_PAUSE"
        const val ACTION_CANCEL_ALL = "com.oneuimusic.app.ACTION_CANCEL_ALL"
        const val ACTION_CANCEL_JOB = "com.oneuimusic.app.ACTION_CANCEL_JOB"

        const val EXTRA_JOB_ID = "jobId"
        const val EXTRA_URL = "url"
        const val EXTRA_FOLDER = "folderName"
        const val EXTRA_SINGLE = "isSingleTrack"
        const val EXTRA_FORMAT = "format" // "m4a" | "mp3"
        const val EXTRA_EXISTING_TRACKS = "existingTracksJson"
        const val EXTRA_SERVER_URL = "serverUrl"
        const val EXTRA_PLAYLIST_NAME = "playlistName"

        @Volatile
        private var engineReady = false
        @Volatile
        private var ytDlpChecked = false
        private val initLock = Any()

        val AUDIO_EXTS = setOf("mp3", "m4a", "opus", "ogg", "aac", "flac", "wav")

        fun isAudioFile(f: File): Boolean {
            return f.isFile && AUDIO_EXTS.contains(f.extension.lowercase())
        }
    }

    private sealed class DownloadTask(val jobId: String) {
        abstract fun toSummary(): QueueJobSummary

        class UrlTask(
            jobId: String,
            val url: String,
            val folderName: String,
            val isSingleTrack: Boolean,
            val format: String,
            val existingTracksJson: String = ""
        ) : DownloadTask(jobId) {
            override fun toSummary() = QueueJobSummary(
                jobId = jobId,
                title = folderName.ifBlank { "Playlist" },
                format = format.uppercase(),
                kind = "url"
            )
        }

        class PcSyncTask(
            jobId: String,
            val serverUrl: String,
            val playlistName: String
        ) : DownloadTask(jobId) {
            override fun toSummary() = QueueJobSummary(
                jobId = jobId,
                title = playlistName.ifBlank { "Sincronização do PC" },
                format = "PC",
                kind = "pcsync"
            )
        }
    }

    private val queue = ConcurrentLinkedQueue<DownloadTask>()
    @Volatile
    private var currentActiveTask: DownloadTask? = null
    private val queueRunner = Executors.newSingleThreadExecutor()
    private val isProcessingQueue = AtomicBoolean(false)
    private val cancelRequested = AtomicBoolean(false)
    private val pauseRequested = AtomicBoolean(false)
    private val pauseLock = Object()
    private val activeProcessIds = ConcurrentHashMap.newKeySet<String>()

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var lastNotifUpdateMs: Long = 0L
    @Volatile
    private var lastNotifText: String = "Preparando download..."
    @Volatile
    private var lastNotifPct: Int = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: return START_NOT_STICKY
        if ((action == ACTION_TOGGLE_PAUSE || action == ACTION_CANCEL_JOB) && !isProcessingQueue.get() && queue.isEmpty()) {
            stopSelf(startId)
            return START_NOT_STICKY
        }

        if (action == ACTION_CANCEL_ALL) {
            cancelAllActive()
            return START_NOT_STICKY
        }

        if (action == ACTION_CANCEL_JOB) {
            val targetId = intent.getStringExtra(EXTRA_JOB_ID) ?: ""
            cancelQueuedJob(targetId)
            return START_NOT_STICKY
        }

        if (action == ACTION_TOGGLE_PAUSE) {
            togglePause()
            return START_NOT_STICKY
        }

        // Promote immediately to ForegroundService (required within 5s on Android 12+)
        if (!isProcessingQueue.get()) {
            startForegroundSafe("Preparando download...", 0, true)
        }
        if (!pauseRequested.get()) acquireLocks()
        cancelRequested.set(false)
        if (!isProcessingQueue.get()) {
            pauseRequested.set(false)
        }

        val jobId = intent.getStringExtra(EXTRA_JOB_ID) ?: "job_${System.currentTimeMillis()}"

        when (action) {
            ACTION_ENQUEUE_URL -> {
                val url = intent.getStringExtra(EXTRA_URL) ?: ""
                val folder = intent.getStringExtra(EXTRA_FOLDER) ?: "Downloads"
                val single = intent.getBooleanExtra(EXTRA_SINGLE, false)
                val fmt = intent.getStringExtra(EXTRA_FORMAT) ?: "m4a"
                val existingJson = PotlyfyDownloadBus.payloads.remove(jobId) ?: ""
                if (url.isNotBlank()) {
                    queue.add(DownloadTask.UrlTask(jobId, url, folder, single, fmt, existingJson))
                }
            }
            ACTION_ENQUEUE_PC_SYNC -> {
                val serverUrl = intent.getStringExtra(EXTRA_SERVER_URL) ?: ""
                val plName = intent.getStringExtra(EXTRA_PLAYLIST_NAME) ?: ""
                if (serverUrl.isNotBlank()) {
                    queue.add(DownloadTask.PcSyncTask(jobId, serverUrl, plName))
                }
            }
        }

        emitQueueSnapshot()
        kickQueueRunner()
        return START_NOT_STICKY
    }

    private fun emitQueueSnapshot() {
        val active = currentActiveTask?.toSummary()
        val pending = queue.map { it.toSummary() }
        PotlyfyDownloadBus.emitQueue(active, pending)
    }

    private fun cancelQueuedJob(targetJobId: String) {
        if (targetJobId.isBlank()) return
        // If user cancels a waiting item in queue, remove it cleanly without interrupting active download!
        val it = queue.iterator()
        var removed = false
        while (it.hasNext()) {
            val t = it.next()
            if (t.jobId == targetJobId) {
                it.remove()
                removed = true
                val cb = PotlyfyDownloadBus.pendingCompletions.remove(targetJobId)
                try {
                    cb?.invoke(Result.failure(RuntimeException("Removido da fila.")))
                } catch (_: Exception) {}
                break
            }
        }
        if (removed) {
            emitQueueSnapshot()
            return
        }
        // If target is the active job and queue is empty, cancel active
        if (currentActiveTask?.jobId == targetJobId) {
            cancelAllActive()
        }
    }

    override fun onDestroy() {
        if (currentActiveTask != null || queue.isNotEmpty()) cancelAllActive()
        releaseLocks()
        try {
            queueRunner.shutdownNow()
        } catch (_: Exception) {}
        super.onDestroy()
    }

    private fun togglePause() {
        val nowPaused = !pauseRequested.get()
        pauseRequested.set(nowPaused)
        if (nowPaused) releaseLocks() else if (isProcessingQueue.get()) acquireLocks()
        synchronized(pauseLock) {
            if (!nowPaused) {
                pauseLock.notifyAll()
            }
        }
        val text = if (nowPaused) "Download pausado — toque em Retomar" else lastNotifText
        val status = if (nowPaused) "paused" else "downloading"
        PotlyfyDownloadBus.emitProgress(lastNotifPct.toFloat(), -1L, text, status)
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.notify(NOTIF_ID, buildProgressNotification(text, lastNotifPct, false))
    }

    private fun waitIfPaused() {
        synchronized(pauseLock) {
            while (pauseRequested.get() && !cancelRequested.get()) {
                try {
                    pauseLock.wait()
                } catch (_: InterruptedException) {
                    break
                }
            }
        }
    }

    private fun cancelAllActive() {
        cancelRequested.set(true)
        pauseRequested.set(false)
        synchronized(pauseLock) {
            pauseLock.notifyAll()
        }
        queue.clear()
        currentActiveTask = null
        emitQueueSnapshot()
        for (pid in activeProcessIds) {
            try {
                YoutubeDL.getInstance().destroyProcessById(pid)
            } catch (_: Exception) {}
        }
        activeProcessIds.clear()

        // Fail any pending promises cleanly
        for ((id, cb) in PotlyfyDownloadBus.pendingCompletions) {
            PotlyfyDownloadBus.pendingCompletions.remove(id)
            try {
                cb(Result.failure(RuntimeException("Download cancelado.")))
            } catch (_: Exception) {}
        }

        PotlyfyDownloadBus.emitProgress(0f, -1L, "Download cancelado.", "error")
        PotlyfyDownloadBus.emitFinished("cancelled", false, "Download cancelado.", 0)
        stopForegroundClean()
        releaseLocks()
        stopSelf()
    }

    private fun kickQueueRunner() {
        if (!isProcessingQueue.compareAndSet(false, true)) return
        queueRunner.execute {
            try {
                while (true) {
                    val task = queue.poll() ?: break
                    if (cancelRequested.get()) break
                    currentActiveTask = task
                    emitQueueSnapshot()
                    when (task) {
                        is DownloadTask.UrlTask -> runUrlTask(task)
                        is DownloadTask.PcSyncTask -> runPcSyncTask(task)
                    }
                    currentActiveTask = null
                    emitQueueSnapshot()
                }
            } finally {
                currentActiveTask = null
                isProcessingQueue.set(false)
                emitQueueSnapshot()
                if (queue.isEmpty()) {
                    stopForegroundClean()
                    releaseLocks()
                    stopSelf()
                } else {
                    kickQueueRunner()
                }
            }
        }
    }

    private fun ensureEngineReady(forceUpdate: Boolean = false) {
        if (!engineReady) {
            synchronized(initLock) {
                if (!engineReady) {
                    YoutubeDL.getInstance().init(applicationContext)
                    FFmpeg.getInstance().init(applicationContext)
                    engineReady = true
                }
            }
        }
        if (!ytDlpChecked || forceUpdate) {
            synchronized(initLock) {
                if (!ytDlpChecked || forceUpdate) {
                    try {
                        updateProgress(2f, -1L, "Verificando motor yt-dlp...", "starting")
                        YoutubeDL.getInstance().updateYoutubeDL(applicationContext, YoutubeDL.UpdateChannel._STABLE)
                    } catch (_: Exception) {
                        try {
                            YoutubeDL.getInstance().updateYoutubeDL(applicationContext, YoutubeDL.UpdateChannel._NIGHTLY)
                        } catch (_: Exception) {}
                    }
                    ytDlpChecked = true
                }
            }
        }
    }

    private fun getMusicRoot(): File {
        val base = getExternalFilesDir(Environment.DIRECTORY_MUSIC) ?: filesDir
        val root = File(base, "YtmPlaylists")
        if (!root.exists()) root.mkdirs()
        return root
    }

    private fun getPublicMusicDir(): File {
        val pubMusic = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC)
        return File(pubMusic, "OneUIMusic")
    }

    private fun findMatchingExistingDirs(destDir: File, folderName: String): List<File> {
        val dirs = mutableListOf<File>()
        if (destDir.exists()) dirs.add(destDir)
        val normTarget = normalizeCompareKey(folderName)
        val roots = listOf(getMusicRoot(), getPublicMusicDir())
        for (root in roots) {
            if (!root.exists() || !root.canRead()) continue
            val children = root.listFiles()?.filter { it.isDirectory && !it.name.startsWith(".") } ?: continue
            for (c in children) {
                if (c.absolutePath == destDir.absolutePath) continue
                if (c.name.equals(folderName, ignoreCase = true) ||
                    (normTarget.length >= 3 && normalizeCompareKey(c.name) == normTarget)
                ) {
                    dirs.add(c)
                }
            }
        }
        return dirs
    }

    private fun savePlaylistOrder(destDir: File, orderedBaseNames: List<String>) {
        if (orderedBaseNames.isEmpty()) return
        try {
            val clean = orderedBaseNames.map { it.trim() }.filter { it.isNotBlank() }.distinct()
            if (clean.isNotEmpty()) {
                File(destDir, ".potlyfy_order.txt").writeText(clean.joinToString("\n"))
            }
        } catch (_: Exception) {}
    }

    private fun sortFilesByOrder(files: List<File>, orderedBaseNames: List<String>): List<File> {
        if (orderedBaseNames.isEmpty()) return files
        val rank = HashMap<String, Int>(orderedBaseNames.size * 2)
        orderedBaseNames.forEachIndexed { idx, base ->
            val k = base.trim().lowercase()
            if (k.isNotEmpty() && !rank.containsKey(k)) rank[k] = idx
        }
        return files.sortedWith(
            compareBy<File>(
                { rank[it.nameWithoutExtension.lowercase()] ?: rank[it.name.lowercase()] ?: Int.MAX_VALUE },
                { it.lastModified() }
            )
        )
    }

    private fun sanitizeName(raw: String): String {
        val cleaned = raw.trim()
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
            .replace(Regex("\\s+"), " ")
            .trim()
        return if (cleaned.isEmpty()) "Playlist_${System.currentTimeMillis()}" else cleaned.take(80)
    }

    private data class FlatEntry(
        val videoId: String,
        val title: String,
        val artist: String,
        val playlistTitle: String
    )

    /**
     * Resolves a playlist into individual video IDs:
     * 1) Fast path: direct InnerTube /browse (~0.5-1.2s, zero Python cold-start!)
     * 2) Fallback: yt-dlp --flat-playlist if InnerTube returns empty.
     */
    private fun extractFlatPlaylistEntries(url: String): List<FlatEntry> {
        try {
            val fast = YtmInnerTubeClient.fetchPlaylistEntriesFast(url)
            if (fast.isNotEmpty()) {
                Log.d(TAG, "Fast InnerTube playlist fetch returned ${fast.size} entries")
                return fast.map { FlatEntry(it.videoId, it.title, it.artist, it.playlistTitle) }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Fast InnerTube playlist fetch failed, falling back to yt-dlp: ${e.message}")
        }

        val out = mutableListOf<FlatEntry>()
        val pid = "flat_${System.currentTimeMillis()}"
        activeProcessIds.add(pid)
        try {
            val req = YoutubeDLRequest(url.trim())
            req.addOption("--flat-playlist")
            req.addOption("--no-warnings")
            req.addOption("--ignore-errors")
            req.addOption("--force-ipv4")
            req.addOption("--print", "%(id)s\t%(title)s\t%(uploader)s\t%(playlist_title)s")
            val resp = YoutubeDL.getInstance().execute(req, pid, null)
            val lines = resp.out?.lines() ?: emptyList()
            for (raw in lines) {
                val line = raw.trim()
                if (line.isBlank()) continue
                val parts = line.split("\t")
                val id = parts.getOrNull(0)?.trim() ?: ""
                if (id.length in 8..16 && !id.contains(" ") && id != "NA") {
                    val title = parts.getOrNull(1)?.trim().orEmpty().ifBlank { id }
                    val artist = parts.getOrNull(2)?.trim().orEmpty().let { if (it == "NA") "" else it }
                    val plTitle = parts.getOrNull(3)?.trim().orEmpty().let { if (it == "NA") "" else it }
                    out.add(FlatEntry(id, title, artist, plTitle))
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Flat playlist extract fallback: ${e.message}")
        } finally {
            activeProcessIds.remove(pid)
        }
        return out
    }

    private fun buildFastAudioRequest(
        url: String,
        destDir: File,
        format: String,
        isSingleTrack: Boolean,
        skipEmbedThumb: Boolean,
        customOutputTemplate: String? = null
    ): YoutubeDLRequest {
        val req = YoutubeDLRequest(url.trim())
        val useMp3 = format.equals("mp3", ignoreCase = true)

        if (useMp3) {
            req.addOption("-x")
            req.addOption("--audio-format", "mp3")
            req.addOption("--audio-quality", "2")
            req.addOption("-f", "bestaudio/best")
        } else {
            // Native M4A/AAC: avoids slow ARM64 FFmpeg MP3 transcoding (4x-6x faster!)
            req.addOption("-f", "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio/best")
            req.addOption("-x")
            req.addOption("--audio-format", "m4a")
            req.addOption("--audio-quality", "0")
        }

        req.addOption("-N", "4") // 4 concurrent fragments per track!
        req.addOption("--extractor-args", "youtube:player_client=android_vr,ios,web")
        req.addOption("--embed-metadata")
        if (!skipEmbedThumb) {
            req.addOption("--embed-thumbnail")
            req.addOption("--write-thumbnail")
            req.addOption("--convert-thumbnails", "jpg")
        }
        if (!isSingleTrack) {
            req.addOption("--ignore-errors")
        }
        req.addOption("--no-overwrites")
        req.addOption("--no-check-certificates")
        req.addOption("--force-ipv4")
        if (isSingleTrack) {
            req.addOption("--no-playlist")
        }
        req.addOption("-o", customOutputTemplate ?: "${destDir.absolutePath}/%(title).110s.%(ext)s")
        return req
    }

    /**
     * Ultra-fast direct HTTP thumbnail fetch + smart letterbox-trimmed square crop:
     * Tries maxresdefault.jpg (1280x720, zero black bars!) first, then sddefault/hqdefault
     * with automatic top/bottom black-bar trimming so 16:9 YouTube Music art tracks crop
     * cleanly to the pure edge-to-edge 1:1 album cover (zero black or olive side bars!).
     */
    private fun fetchSquareCoverFast(videoId: String, destDir: File, baseName: String) {
        fetchSquareCoverFastReturn(videoId, destDir, baseName)
    }

    private fun fetchSquareCoverFastReturn(videoId: String, destDir: File, baseName: String): Boolean {
        val dstCover = File(destDir, "$baseName.sq.jpg")
        if (dstCover.exists() && dstCover.length() > 500) return true
        val urls = listOf(
            "https://i.ytimg.com/vi/$videoId/maxresdefault.jpg",
            "https://i.ytimg.com/vi/$videoId/sddefault.jpg",
            "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"
        )
        for (u in urls) {
            try {
                val conn = (URL(u).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 8000
                    requestMethod = "GET"
                }
                if (conn.responseCode == 200) {
                    val bytes = conn.inputStream.use { it.readBytes() }
                    conn.disconnect()
                    val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    if (bmp != null && bmp.width > 120 && bmp.height > 90) {
                        val ok = saveBitmapAsSquare(bmp, dstCover)
                        bmp.recycle()
                        if (ok) return true
                    } else {
                        bmp?.recycle()
                    }
                } else {
                    conn.disconnect()
                }
            } catch (_: Exception) {}
        }
        return false
    }

    private fun isBlackRow(bmp: Bitmap, y: Int): Boolean {
        val w = bmp.width
        val step = max(1, w / 24)
        var x = step
        while (x < w - step) {
            val px = bmp.getPixel(x, y)
            val r = (px shr 16) and 0xFF
            val g = (px shr 8) and 0xFF
            val b = px and 0xFF
            if (r > 18 || g > 18 || b > 18) return false
            x += step
        }
        return true
    }

    private fun saveBitmapAsSquare(src: Bitmap, dst: File): Boolean {
        return try {
            val w = src.width
            val h = src.height
            if (w <= 0 || h <= 0) return false

            // Trim baked-in top/bottom black letterbox bars (e.g. 4:3 sddefault/hqdefault wrapping 16:9 art track!)
            var top = 0
            var bottom = h - 1
            if (w > h) {
                val maxTrim = (h * 0.22f).toInt()
                while (top < maxTrim && isBlackRow(src, top)) top++
                while (bottom > h - 1 - maxTrim && isBlackRow(src, bottom)) bottom--
            }
            val activeH = max(1, bottom - top + 1)

            // Now crop the exact centered square from the active (non-letterboxed) frame
            val side = min(w, activeH)
            val x = (w - side) / 2
            val y = top + (activeH - side) / 2
            val inset = if (side > 140) (side * 0.015f).toInt() else 0
            val cropSide = max(1, side - inset * 2)
            val cropped = Bitmap.createBitmap(src, x + inset, y + inset, cropSide, cropSide)
            val scaled = if (cropSide > 512) {
                Bitmap.createScaledBitmap(cropped, 512, 512, true).also {
                    if (it !== cropped) cropped.recycle()
                }
            } else {
                cropped
            }
            FileOutputStream(dst).use { out ->
                scaled.compress(Bitmap.CompressFormat.JPEG, 92, out)
            }
            scaled.recycle()
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun fetchCoverUrlToSquare(imageUrl: String, destDir: File, baseName: String): Boolean {
        if (imageUrl.isBlank()) return false
        val dstCover = File(destDir, "$baseName.sq.jpg")
        if (dstCover.exists() && dstCover.length() > 500) return true
        return try {
            val conn = (URL(imageUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = 8000
                requestMethod = "GET"
            }
            if (conn.responseCode == 200) {
                val bytes = conn.inputStream.use { it.readBytes() }
                conn.disconnect()
                val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                if (bmp != null) {
                    val ok = saveBitmapAsSquare(bmp, dstCover)
                    bmp.recycle()
                    return ok
                }
            } else {
                conn.disconnect()
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    private val archiveLock = Any()

    private fun normalizeCompareKey(raw: String): String {
        val nfd = try {
            Normalizer.normalize(raw, Normalizer.Form.NFD).replace(Regex("""\p{InCombiningDiacriticalMarks}+"""), "")
        } catch (_: Exception) {
            raw
        }
        return nfd.lowercase()
            .replace(
                Regex(
                    """[\(\[]([^)\]]*(official|oficial|clipe|video|audio|lyric|letra|visualizer|hd|4k|feat\.?|ft\.?|part\.?|prod\.?|ao vivo|live|remix|topic)[^)\]]*)[\)\]]""",
                    RegexOption.IGNORE_CASE
                ),
                " "
            )
            .replace(Regex("""\b(feat\.?|ft\.?|part\.?|prod\.?)\b.*$""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""\s*-\s*topic\b""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""[^a-z0-9]+"""), "")
            .trim()
    }

    private fun extractCoreTitleVariants(title: String, artist: String = ""): List<String> {
        val out = mutableListOf<String>()
        val cleanTitle = title.trim()
        val cleanArtist = artist.trim()
        val normTitle = normalizeCompareKey(cleanTitle)
        if (normTitle.length >= 3) out.add(normTitle)

        // If title contains "Artist - Song", also add the song-only half
        val dashIdx = cleanTitle.indexOf(" - ").let { if (it > 0) it else cleanTitle.indexOf(" – ") }
        if (dashIdx > 0 && dashIdx + 3 < cleanTitle.length) {
            val rightNorm = normalizeCompareKey(cleanTitle.substring(dashIdx + 3))
            if (rightNorm.length >= 3) out.add(rightNorm)
        }
        if (cleanArtist.isNotBlank() && !cleanArtist.equals("Artista desconhecido", ignoreCase = true)) {
            val combined = normalizeCompareKey("$cleanArtist $cleanTitle")
            if (combined.length >= 4) out.add(combined)
        }
        return out
    }

    private fun loadArchiveIds(destDir: File, extraDirs: List<File> = emptyList()): MutableSet<String> {
        val set = mutableSetOf<String>()
        val allDirs = (listOf(destDir) + extraDirs).distinctBy { it.absolutePath }
        for (d in allDirs) {
            val f = File(d, ".potlyfy_ids.txt")
            if (f.exists()) {
                try {
                    f.readLines().forEach { line ->
                        val clean = line.trim()
                        if (clean.isNotEmpty()) set.add(clean)
                    }
                } catch (_: Exception) {}
            }
        }
        return set
    }

    private fun appendArchiveId(destDir: File, id: String) {
        if (id.isBlank()) return
        synchronized(archiveLock) {
            try {
                val f = File(destDir, ".potlyfy_ids.txt")
                f.appendText("$id\n")
            } catch (_: Exception) {}
        }
    }

    private fun collectSmartExistingKeys(
        destDir: File,
        folderName: String,
        existingTracksJson: String
    ): Set<String> {
        val keys = mutableSetOf<String>()
        var hadJsTracks = false

        // 1. Instant 0ms keys passed straight from the app's in-memory album (handles OneUIMusic & renamed playlists!)
        if (existingTracksJson.isNotBlank()) {
            try {
                val arr = org.json.JSONArray(existingTracksJson)
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val t = obj.optString("title", "")
                    val a = obj.optString("artist", "")
                    val f = obj.optString("file", "")
                    keys.addAll(extractCoreTitleVariants(t, a))
                    if (f.isNotBlank()) keys.addAll(extractCoreTitleVariants(f))
                    hadJsTracks = true
                }
            } catch (_: Exception) {}
        }

        // 2. Fast filename + .meta.json scan across BOTH YtmPlaylists/<folder> and Music/OneUIMusic/<folder>
        val dirs = findMatchingExistingDirs(destDir, folderName)
        for (dir in dirs) {
            val files = dir.listFiles()?.filter { isAudioFile(it) && it.length() > 8192 } ?: continue
            for (f in files) {
                val base = f.nameWithoutExtension
                keys.addAll(extractCoreTitleVariants(base))
                val metaFile = File(dir, "$base.meta.json")
                if (metaFile.exists()) {
                    try {
                        val obj = JSONObject(metaFile.readText())
                        keys.addAll(
                            extractCoreTitleVariants(
                                obj.optString("title", ""),
                                obj.optString("artist", "")
                            )
                        )
                    } catch (_: Exception) {}
                }
            }
            // Only fall back to MediaMetadataRetriever if JS didn't supply existingTracksJson and dir is small
            if (!hadJsTracks && files.size <= 80) {
                val retriever = MediaMetadataRetriever()
                try {
                    for (f in files) {
                        try {
                            retriever.setDataSource(f.absolutePath)
                            val mTitle = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE).orEmpty()
                            val mArtist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST).orEmpty()
                            if (mTitle.isNotBlank()) {
                                keys.addAll(extractCoreTitleVariants(mTitle, mArtist))
                            }
                        } catch (_: Exception) {}
                    }
                } finally {
                    try { retriever.release() } catch (_: Exception) {}
                }
            }
        }
        return keys
    }

    private fun isTrackAlreadyPresent(title: String, artist: String, existingKeys: Set<String>): Boolean {
        if (existingKeys.isEmpty()) return false
        val variants = extractCoreTitleVariants(title, artist)
        for (v in variants) {
            if (existingKeys.contains(v)) return true
        }
        // Safe containment check for slightly different YouTube vs Spotify subtitles (e.g. "Song" vs "ArtistSong")
        val primary = variants.firstOrNull() ?: return false
        if (primary.length >= 6) {
            for (ex in existingKeys) {
                if (ex.length >= 6 && (ex.contains(primary) || primary.contains(ex))) {
                    // Guard against matching super-short generic substrings against huge names
                    val ratio = min(ex.length, primary.length).toFloat() / max(ex.length, primary.length).toFloat()
                    if (ratio >= 0.55f) return true
                }
            }
        }
        return false
    }

    private fun savePlaylistSourceUrl(destDir: File, url: String) {
        val clean = url.trim()
        if (clean.isBlank()) return
        try {
            File(destDir, ".potlyfy_source.txt").writeText(clean)
        } catch (_: Exception) {}
    }

    private fun extractCanonicalYoutubeUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isBlank()) return ""
        val vMatch = Regex("[?&]v=([A-Za-z0-9_-]{11})").find(trimmed)
        if (vMatch != null) return "https://music.youtube.com/watch?v=${vMatch.groupValues[1]}"
        val shortMatch = Regex("youtu\\.be/([A-Za-z0-9_-]{11})").find(trimmed)
        if (shortMatch != null) return "https://music.youtube.com/watch?v=${shortMatch.groupValues[1]}"
        if (trimmed.contains("youtube.com/") || trimmed.contains("youtu.be/")) return trimmed
        return ""
    }

    private fun writeTrackMetaSidecar(
        destDir: File,
        baseName: String,
        title: String,
        artist: String,
        album: String,
        youtubeUrl: String = ""
    ) {
        try {
            val file = File(destDir, "$baseName.meta.json")
            val obj = if (file.exists()) {
                try { JSONObject(file.readText()) } catch (_: Exception) { JSONObject() }
            } else {
                JSONObject()
            }
            if (title.isNotBlank()) obj.put("title", title)
            if (artist.isNotBlank()) obj.put("artist", artist)
            if (album.isNotBlank()) obj.put("album", album)
            if (youtubeUrl.isNotBlank()) obj.put("youtubeUrl", youtubeUrl)
            file.writeText(obj.toString())
        } catch (_: Exception) {}
    }

    private fun runSpotifyTask(task: DownloadTask.UrlTask) {
        val cb = PotlyfyDownloadBus.pendingCompletions.remove(task.jobId)
        try {
            updateProgress(2f, -1L, if (task.url == "potlyfy://catalog") "Potlyfy" else "Lendo link do Spotify...", "starting")
            if (cancelRequested.get()) throw RuntimeException("Download cancelado.")

            val catalog = task.url == "potlyfy://catalog"
            DiagnosticRing.add("download", if (catalog) "catalog started" else "Spotify started")
            val resolved = if (catalog) {
                val songs = org.json.JSONArray(task.existingTracksJson)
                SpotifyResolvedCollection("track", task.folderName, "", (0 until songs.length()).map { i ->
                    val t = songs.getJSONObject(i)
                    val id = t.optString("videoId")
                    require(id.isEmpty() || id.matches(Regex("[A-Za-z0-9_-]{11}")))
                    SpotifyTrackInfo(t.optString("spotifyId"), t.getString("title"), t.getString("artist"),
                        t.optLong("durationSec") * 1000, t.optString("coverUri"), id)
                })
            } else SpotifyResolver.resolve(task.url)
            if (cancelRequested.get()) throw RuntimeException("Download cancelado.")

            val effectiveFolder = if (task.folderName.startsWith("Playlist_") || task.folderName.isBlank()) {
                sanitizeName(resolved.title)
            } else {
                sanitizeName(task.folderName)
            }
            val destDir = File(getMusicRoot(), effectiveFolder)
            if (!destDir.exists()) destDir.mkdirs()
            if (resolved.type != "track") {
                savePlaylistSourceUrl(destDir, task.url)
            }

            val beforeFiles = destDir.listFiles()
                ?.filter { isAudioFile(it) }
                ?.map { it.name }
                ?.toSet() ?: emptySet()

            // Self-heal any poisoned archive from an earlier failed 0-track attempt
            if (beforeFiles.isEmpty()) {
                try { File(destDir, ".potlyfy_ids.txt").delete() } catch (_: Exception) {}
            }

            updateProgress(3f, -1L, "Verificando músicas já baixadas...", "starting")
            val matchDirs = findMatchingExistingDirs(destDir, effectiveFolder)
            val archiveIds = loadArchiveIds(destDir, matchDirs)
            val existingKeys = if (catalog) emptySet() else collectSmartExistingKeys(destDir, effectiveFolder, task.existingTracksJson)

            val pendingTracks = resolved.tracks.filter { spTrack ->
                if (catalog) return@filter true
                val spKey = "sp:${spTrack.id}"
                if (spTrack.id.isNotBlank() && archiveIds.contains(spKey)) return@filter false
                !isTrackAlreadyPresent(spTrack.title, spTrack.artist, existingKeys)
            }
            val skippedCount = resolved.tracks.size - pendingTracks.size

            if (pendingTracks.isEmpty()) {
                val msg = "Playlist já atualizada — todas as ${resolved.tracks.size} faixa(s) já estavam baixadas."
                PotlyfyDownloadBus.emitProgress(100f, 0L, msg, "done")
                PotlyfyDownloadBus.emitFinished(task.jobId, true, msg, 0)
                postDoneNotification("Playlist atualizada", msg)
                cb?.invoke(
                    Result.success(
                        mapOf(
                            "folderName" to effectiveFolder,
                            "folderPath" to destDir.absolutePath,
                            "files" to emptyList<File>()
                        )
                    )
                )
                return
            }

            val total = pendingTracks.size
            if (skippedCount > 0) {
                updateProgress(4f, -1L, "$skippedCount já baixada(s) • Baixando $total nova(s)...", "downloading")
            }
            val completedCount = AtomicInteger(0)
            val failedCount = AtomicInteger(0)
            val lastFailureReason = java.util.concurrent.atomic.AtomicReference("")
            val wantMp3 = task.format.equals("mp3", ignoreCase = true)
            if (wantMp3) {
                ensureEngineReady(false)
            }
            val workerPool = Executors.newFixedThreadPool(min(3, max(1, total)))
            val futures = mutableListOf<Future<*>>()

            try {
                for ((idx, spTrack) in pendingTracks.withIndex()) {
                    if (cancelRequested.get()) break
                    futures.add(workerPool.submit {
                        waitIfPaused()
                        if (cancelRequested.get()) return@submit

                        val base = sanitizeName("${spTrack.artist} - ${spTrack.title}").take(88)
                        val suffix = spTrack.videoId.ifBlank { spTrack.id }.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.take(24)
                        val safeFileBase = if (catalog && suffix.isNotEmpty()) "$base [$suffix]" else base
                        val procId = "sp_${task.jobId}_$idx"
                        activeProcessIds.add(procId)
                        try {
                            val match = if (spTrack.videoId.isNotBlank()) {
                                YtmSongMatch(spTrack.videoId, spTrack.title, spTrack.artist,
                                    (spTrack.durationMs / 1000).toInt(), spTrack.coverUrl)
                            } else YtmInnerTubeClient.matchSpotifyTrack(
                                spTrack.title,
                                spTrack.artist,
                                spTrack.durationMs
                            )
                            if (match == null) {
                                failedCount.incrementAndGet()
                                DiagnosticRing.add("download", "${spTrack.title}: no catalog match")
                                lastFailureReason.set("Faixa não encontrada no YouTube Music")
                                return@submit
                            }

                            waitIfPaused()
                            if (cancelRequested.get()) return@submit

                            val trackUrl = "https://music.youtube.com/watch?v=${match.videoId}"
                            val albumTag = if (resolved.type == "album") resolved.title else ""
                            writeTrackMetaSidecar(destDir, safeFileBase, spTrack.title, spTrack.artist, albumTag, trackUrl)
                            val coverSaved = fetchCoverUrlToSquare(spTrack.coverUrl, destDir, safeFileBase) ||
                                fetchCoverUrlToSquare(match.thumbnailUrl, destDir, safeFileBase) ||
                                fetchSquareCoverFastReturn(match.videoId, destDir, safeFileBase) ||
                                fetchCoverUrlToSquare(resolved.coverUrl, destDir, safeFileBase)
                            if (!coverSaved) {
                                Log.w(TAG, "No cover found for Spotify track '${spTrack.title}'")
                            }

                            // RUNG 1: Ultra-fast 100% Native OkHttp HTTP/2 chunked M4A download (zero Python/yt-dlp failures!)
                            var produced = false
                            if (!wantMp3) {
                                val targetM4a = File(destDir, "$safeFileBase.m4a")
                                produced = YtmInnerTubeClient.downloadAudioNative(
                                    videoId = match.videoId,
                                    destFile = targetM4a,
                                    isCancelled = { waitIfPaused(); cancelRequested.get() },
                                    onProgress = { pct ->
                                        if (!cancelRequested.get() && !pauseRequested.get()) {
                                            val doneNow = completedCount.get()
                                            val overall = min(
                                                99f,
                                                max(4f, ((doneNow + (max(0f, pct) / 100f)) / total.toFloat()) * 100f)
                                            )
                                            updateProgress(
                                                overall,
                                                -1L,
                                                "Potlyfy ($doneNow/$total) • ${spTrack.title.take(40)}",
                                                "downloading"
                                            )
                                        }
                                    }
                                )
                            }

                            // RUNG 2: Fallback to yt-dlp (or MP3 transcoding if user selected MP3)
                            if (!produced && !cancelRequested.get()) {
                                ensureEngineReady(false)
                                val req = buildFastAudioRequest(
                                    trackUrl,
                                    destDir,
                                    task.format,
                                    isSingleTrack = true,
                                    skipEmbedThumb = true,
                                    customOutputTemplate = "${destDir.absolutePath}/$safeFileBase.%(ext)s"
                                )
                                try {
                                    YoutubeDL.getInstance().execute(req, procId) { pct, eta, _ ->
                                        if (!cancelRequested.get() && !pauseRequested.get()) {
                                            val doneNow = completedCount.get()
                                            val overall = min(
                                                99f,
                                                max(4f, ((doneNow + (max(0f, pct) / 100f)) / total.toFloat()) * 100f)
                                            )
                                            updateProgress(
                                                overall,
                                                eta,
                                                "Potlyfy ($doneNow/$total) • ${spTrack.title.take(40)}",
                                                "downloading"
                                            )
                                        }
                                    }
                                } catch (dlEx: Exception) {
                                    DiagnosticRing.add("download", "${spTrack.title}: $dlEx")
                                    lastFailureReason.set(dlEx.message?.take(120) ?: "Falha no yt-dlp")
                                }
                                produced = destDir.listFiles()?.any {
                                    isAudioFile(it) && it.nameWithoutExtension == safeFileBase && it.length() > 16384L
                                } == true
                            }

                            if (!produced) {
                                File(destDir, "$safeFileBase.meta.json").delete()
                                File(destDir, "$safeFileBase.sq.jpg").delete()
                                failedCount.incrementAndGet()
                                DiagnosticRing.add("download", "${spTrack.title}: no audio file")
                                if (lastFailureReason.get().isBlank()) {
                                    lastFailureReason.set("Nenhum arquivo de áudio foi gravado")
                                }
                                return@submit
                            }

                            // ONLY record archive IDs when a real audio file (>16KB) was verified on disk!
                            if (spTrack.id.isNotBlank()) appendArchiveId(destDir, "sp:${spTrack.id}")
                            appendArchiveId(destDir, "yt:${match.videoId}")
                        } catch (e: Exception) {
                            failedCount.incrementAndGet()
                            lastFailureReason.set(e.message?.take(120) ?: "Erro desconhecido")
                            Log.w(TAG, "Spotify track '${spTrack.title}' failed: ${e.message}")
                            DiagnosticRing.add("download", "Spotify track '${spTrack.title}' failed: ${e.message}")
                        } finally {
                            activeProcessIds.remove(procId)
                            val doneNow = completedCount.incrementAndGet()
                            val overall = min(99f, (doneNow.toFloat() / total.toFloat()) * 100f)
                            updateProgress(
                                overall,
                                -1L,
                                "Potlyfy $doneNow de $total • ${spTrack.title.take(38)}",
                                if (pauseRequested.get()) "paused" else "downloading"
                            )
                        }
                    })
                }
                for (f in futures) {
                    try {
                        f.get()
                    } catch (_: Exception) {}
                }
            } finally {
                workerPool.shutdownNow()
            }

            if (cancelRequested.get()) throw RuntimeException("Download cancelado.")

            val orderedBaseNames = resolved.tracks.map { spTrack ->
                val base = sanitizeName("${spTrack.artist} - ${spTrack.title}").take(88)
                val suffix = spTrack.videoId.ifBlank { spTrack.id }.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.take(24)
                if (catalog && suffix.isNotEmpty()) "$base [$suffix]" else base
            }
            if (resolved.type != "track" && orderedBaseNames.size > 1) {
                savePlaylistOrder(destDir, orderedBaseNames)
            }

            val afterFiles = sortFilesByOrder(
                destDir.listFiles()?.filter { isAudioFile(it) } ?: emptyList(),
                orderedBaseNames
            )
            val addedFiles = afterFiles.filter { !beforeFiles.contains(it.name) }
            val resultFiles = if (catalog || addedFiles.isNotEmpty()) addedFiles else afterFiles

            if (resultFiles.isEmpty() && failedCount.get() > 0) {
                val detail = lastFailureReason.get().ifBlank { "Verifique sua conexão com a internet" }
                throw RuntimeException("Não foi possível baixar as faixas do Spotify (${failedCount.get()}/$total falharam): $detail")
            }

            val msg = "Potlyfy • ${resultFiles.size} faixa(s) em \"$effectiveFolder\""
            PotlyfyDownloadBus.emitProgress(100f, 0L, msg, "done")
            PotlyfyDownloadBus.emitFinished(task.jobId, true, msg, resultFiles.size)
            postDoneNotification("Potlyfy", msg)

            cb?.invoke(
                Result.success(
                    mapOf(
                        "folderName" to effectiveFolder,
                        "folderPath" to destDir.absolutePath,
                        "files" to resultFiles
                    )
                )
            )
        } catch (e: Exception) {
            Log.e(TAG, "runSpotifyTask failed", e)
            DiagnosticRing.add("download", "runSpotifyTask failed $e")
            val errMsg = e.message ?: "Erro ao baixar do Spotify"
            PotlyfyDownloadBus.emitProgress(0f, -1L, "Erro: $errMsg", "error")
            PotlyfyDownloadBus.emitFinished(task.jobId, false, errMsg, 0)
            cb?.invoke(Result.failure(e))
        }
    }

    private fun runUrlTask(task: DownloadTask.UrlTask) {
        if (task.url == "potlyfy://catalog" || SpotifyResolver.isSpotifyUrl(task.url)) {
            runSpotifyTask(task)
            return
        }
        val cb = PotlyfyDownloadBus.pendingCompletions.remove(task.jobId)
        try {
            updateProgress(1f, -1L, "Preparando motor rápido (${task.format.uppercase()})...", "starting")
            ensureEngineReady(false)
            if (cancelRequested.get()) throw RuntimeException("Download cancelado.")

            val isLikelyPlaylist = !task.isSingleTrack &&
                (task.url.contains("list=") || task.url.contains("/playlist"))

            var entries: List<FlatEntry> = emptyList()
            if (isLikelyPlaylist) {
                updateProgress(3f, -1L, "Listando faixas da playlist...", "starting")
                entries = extractFlatPlaylistEntries(task.url)
            }

            if (cancelRequested.get()) throw RuntimeException("Download cancelado.")

            val effectiveFolder = if (
                task.folderName.startsWith("Playlist_") &&
                entries.firstOrNull()?.playlistTitle?.isNotBlank() == true
            ) {
                sanitizeName(entries.first().playlistTitle)
            } else {
                sanitizeName(task.folderName)
            }

            val destDir = File(getMusicRoot(), effectiveFolder)
            if (!destDir.exists()) destDir.mkdirs()
            if (isLikelyPlaylist) {
                savePlaylistSourceUrl(destDir, task.url)
            }

            val beforeFiles = destDir.listFiles()
                ?.filter { isAudioFile(it) }
                ?.map { it.name }
                ?.toSet() ?: emptySet()

            if (entries.size > 1) {
                // SMART PRE-DOWNLOAD CHECK: check archive IDs + JS album tracks + both YtmPlaylists & OneUIMusic!
                updateProgress(4f, -1L, "Verificando músicas já baixadas...", "starting")
                val matchDirs = findMatchingExistingDirs(destDir, effectiveFolder)
                val archiveIds = loadArchiveIds(destDir, matchDirs)
                val existingKeys = collectSmartExistingKeys(destDir, effectiveFolder, task.existingTracksJson)
                val pendingEntries = entries.filter { entry ->
                    if (archiveIds.contains("yt:${entry.videoId}")) return@filter false
                    !isTrackAlreadyPresent(entry.title, entry.artist, existingKeys)
                }
                val skippedCount = entries.size - pendingEntries.size

                if (pendingEntries.isEmpty()) {
                    val msg = "Playlist já atualizada — todas as ${entries.size} faixa(s) já estavam baixadas."
                    PotlyfyDownloadBus.emitProgress(100f, 0L, msg, "done")
                    PotlyfyDownloadBus.emitFinished(task.jobId, true, msg, 0)
                    postDoneNotification("Playlist atualizada", msg)
                    cb?.invoke(
                        Result.success(
                            mapOf(
                                "folderName" to effectiveFolder,
                                "folderPath" to destDir.absolutePath,
                                "files" to emptyList<File>()
                            )
                        )
                    )
                    return
                }

                // PARALLEL 3-WORKER FAST PLAYLIST DOWNLOAD (native HTTP/2 M4A first, yt-dlp fallback!)
                val total = pendingEntries.size
                if (skippedCount > 0) {
                    updateProgress(5f, -1L, "$skippedCount já baixada(s) • Baixando $total nova(s)...", "downloading")
                }
                val completedCount = AtomicInteger(0)
                val wantMp3 = task.format.equals("mp3", ignoreCase = true)
                val workerPool = Executors.newFixedThreadPool(min(3, max(1, total)))
                val futures = mutableListOf<Future<*>>()

                try {
                    for ((idx, entry) in pendingEntries.withIndex()) {
                        if (cancelRequested.get()) break
                        val f = workerPool.submit {
                            waitIfPaused()
                            if (cancelRequested.get()) return@submit
                            val trackUrl = "https://music.youtube.com/watch?v=${entry.videoId}"
                            val procId = "trk_${task.jobId}_$idx"
                            activeProcessIds.add(procId)
                            try {
                                val beforeTrackFiles = destDir.listFiles()
                                    ?.filter { isAudioFile(it) }
                                    ?.map { it.name }
                                    ?.toSet() ?: emptySet()

                                var nativeOk = false
                                val safeBase = sanitizeName(
                                    if (entry.artist.isNotBlank()) "${entry.artist} - ${entry.title}" else entry.title
                                ).take(105)
                                if (!wantMp3 && entry.videoId.length in 8..16) {
                                    val targetM4a = File(destDir, "$safeBase.m4a")
                                    nativeOk = YtmInnerTubeClient.downloadAudioNative(
                                        videoId = entry.videoId,
                                        destFile = targetM4a,
                                        isCancelled = { waitIfPaused(); cancelRequested.get() },
                                        onProgress = { pct ->
                                            if (!cancelRequested.get()) {
                                                val doneNow = completedCount.get()
                                                val overall = min(
                                                    99f,
                                                    max(5f, ((doneNow + (max(0f, pct) / 100f)) / total.toFloat()) * 100f)
                                                )
                                                updateProgress(
                                                    overall,
                                                    -1L,
                                                    "($doneNow/$total) Baixando: ${entry.title.take(42)}",
                                                    "downloading"
                                                )
                                            }
                                        }
                                    )
                                    if (nativeOk) {
                                        fetchSquareCoverFast(entry.videoId, destDir, safeBase)
                                        writeTrackMetaSidecar(destDir, safeBase, entry.title, entry.artist, "", trackUrl)
                                        appendArchiveId(destDir, "yt:${entry.videoId}")
                                    }
                                }

                                if (!nativeOk && !cancelRequested.get()) {
                                    ensureEngineReady(false)
                                    val req = buildFastAudioRequest(
                                        trackUrl,
                                        destDir,
                                        task.format,
                                        isSingleTrack = true,
                                        skipEmbedThumb = true
                                    )
                                    YoutubeDL.getInstance().execute(req, procId) { pct, eta, _ ->
                                        if (!cancelRequested.get()) {
                                            val doneNow = completedCount.get()
                                            val overall = min(
                                                99f,
                                                max(5f, ((doneNow + (max(0f, pct) / 100f)) / total.toFloat()) * 100f)
                                            )
                                            updateProgress(
                                                overall,
                                                eta,
                                                "($doneNow/$total) Baixando: ${entry.title.take(42)}",
                                                "downloading"
                                            )
                                        }
                                    }

                                    val afterTrackFiles = destDir.listFiles()
                                        ?.filter { isAudioFile(it) && !beforeTrackFiles.contains(it.name) && it.length() > 16384L }
                                        ?: emptyList()
                                    if (afterTrackFiles.isNotEmpty()) {
                                        appendArchiveId(destDir, "yt:${entry.videoId}")
                                        for (audioFile in afterTrackFiles) {
                                            fetchSquareCoverFast(entry.videoId, destDir, audioFile.nameWithoutExtension)
                                            writeTrackMetaSidecar(destDir, audioFile.nameWithoutExtension, "", "", "", trackUrl)
                                        }
                                    }
                                }
                            } catch (e: Exception) {
                                Log.w(TAG, "Track ${entry.title} failed: ${e.message}")
                                DiagnosticRing.add("download", "Track ${entry.title} failed: ${e.message}")
                            } finally {
                                activeProcessIds.remove(procId)
                                val doneNow = completedCount.incrementAndGet()
                                val overall = min(99f, (doneNow.toFloat() / total.toFloat()) * 100f)
                                updateProgress(
                                    overall,
                                    -1L,
                                    "Concluído $doneNow de $total • ${entry.title.take(40)}",
                                    "downloading"
                                )
                            }
                        }
                        futures.add(f)
                    }
                    for (f in futures) {
                        try {
                            f.get()
                        } catch (_: Exception) {}
                    }
                } finally {
                    workerPool.shutdownNow()
                }
            } else {
                // SINGLE TRACK FAST DOWNLOAD (with -N 4 & native M4A or fast MP3!)
                val procId = "single_${task.jobId}"
                activeProcessIds.add(procId)
                try {
                    updateProgress(8f, -1L, "Baixando áudio (${task.format.uppercase()})...", "downloading")
                    val req = buildFastAudioRequest(
                        task.url,
                        destDir,
                        task.format,
                        isSingleTrack = task.isSingleTrack,
                        skipEmbedThumb = false
                    )
                    try {
                        YoutubeDL.getInstance().execute(req, procId) { pct, eta, line ->
                            val status = if (line.contains("[ExtractAudio]") || line.contains("[EmbedThumbnail]")) {
                                "processing"
                            } else {
                                "downloading"
                            }
                            updateProgress(min(98f, max(5f, pct)), eta, line.take(120), status)
                        }
                    } catch (firstErr: Exception) {
                        if (cancelRequested.get()) throw firstErr
                        Log.w(TAG, "Single track failed, updating yt-dlp & retrying: ${firstErr.message}")
                        DiagnosticRing.add("download", "Single track failed, updating yt-dlp & retrying: ${firstErr.message}")
                        ensureEngineReady(true)
                        val retryReq = buildFastAudioRequest(
                            task.url,
                            destDir,
                            task.format,
                            isSingleTrack = task.isSingleTrack,
                            skipEmbedThumb = false
                        )
                        YoutubeDL.getInstance().execute(retryReq, procId) { pct, eta, line ->
                            updateProgress(min(98f, max(5f, pct)), eta, line.take(120), "downloading")
                        }
                    }
                } finally {
                    activeProcessIds.remove(procId)
                }
            }

            if (cancelRequested.get()) throw RuntimeException("Download cancelado.")

            val ytOrderedBases = if (entries.size > 1) {
                entries.map { e ->
                    sanitizeName(if (e.artist.isNotBlank()) "${e.artist} - ${e.title}" else e.title).take(105)
                }.also { savePlaylistOrder(destDir, it) }
            } else emptyList()

            val afterFiles = sortFilesByOrder(
                destDir.listFiles()?.filter { isAudioFile(it) } ?: emptyList(),
                ytOrderedBases
            )

            val addedFiles = afterFiles.filter { !beforeFiles.contains(it.name) }
            val resultFiles = if (addedFiles.isNotEmpty()) addedFiles else {
                if (task.isSingleTrack && afterFiles.isNotEmpty()) listOf(afterFiles.last()) else emptyList()
            }

            // Save canonical YouTube Music link for newly downloaded single tracks
            if (resultFiles.size == 1) {
                val singleYtUrl = extractCanonicalYoutubeUrl(task.url)
                if (singleYtUrl.isNotBlank()) {
                    writeTrackMetaSidecar(destDir, resultFiles[0].nameWithoutExtension, "", "", "", singleYtUrl)
                }
            }

            val msg = "Concluído: ${resultFiles.size} faixa(s) em \"$effectiveFolder\""
            PotlyfyDownloadBus.emitProgress(100f, 0L, msg, "done")
            PotlyfyDownloadBus.emitFinished(task.jobId, true, msg, resultFiles.size)
            postDoneNotification("Download concluído", msg)

            cb?.invoke(
                Result.success(
                    mapOf(
                        "folderName" to effectiveFolder,
                        "folderPath" to destDir.absolutePath,
                        "files" to resultFiles
                    )
                )
            )
        } catch (e: Exception) {
            Log.e(TAG, "runUrlTask failed", e)
            DiagnosticRing.add("download", "runUrlTask failed $e")
            val errMsg = e.message ?: "Erro no download"
            PotlyfyDownloadBus.emitProgress(0f, -1L, "Erro: $errMsg", "error")
            PotlyfyDownloadBus.emitFinished(task.jobId, false, errMsg, 0)
            cb?.invoke(Result.failure(e))
        }
    }

    private fun runPcSyncTask(task: DownloadTask.PcSyncTask) {
        val cb = PotlyfyDownloadBus.pendingCompletions.remove(task.jobId)
        try {
            val base = task.serverUrl.trim().trimEnd('/')
            updateProgress(1f, -1L, "Lendo biblioteca do PC...", "starting")

            val conn = (URL("$base/api/library").openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 20000
                requestMethod = "GET"
            }
            if (conn.responseCode != 200) {
                throw RuntimeException("Servidor do PC respondeu HTTP ${conn.responseCode}")
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()

            val json = JSONObject(body)
            val playlists = json.optJSONArray("playlists")
                ?: throw RuntimeException("Nenhuma playlist encontrada no PC.")

            data class SyncItem(
                val plName: String,
                val destDir: File,
                val fileName: String,
                val audioUrl: String,
                val coverUrl: String
            )

            val items = mutableListOf<SyncItem>()
            for (i in 0 until playlists.length()) {
                val pl = playlists.getJSONObject(i)
                val name = pl.optString("name", "")
                if (task.playlistName.isBlank() || name.equals(task.playlistName, ignoreCase = true)) {
                    val destDir = File(getMusicRoot(), sanitizeName(name))
                    if (!destDir.exists()) destDir.mkdirs()
                    val tracks = pl.optJSONArray("tracks") ?: continue
                    for (tIdx in 0 until tracks.length()) {
                        val tr = tracks.getJSONObject(tIdx)
                        val fileName = tr.optString("file", "").ifBlank {
                            sanitizeName(tr.optString("title", "track_$tIdx")) + ".mp3"
                        }
                        val audioPath = tr.optString("audioUrl", "")
                        val coverPath = tr.optString("coverUrl", "")
                        if (audioPath.isNotBlank()) {
                            items.add(
                                SyncItem(
                                    name,
                                    destDir,
                                    fileName,
                                    if (audioPath.startsWith("http")) audioPath else "$base$audioPath",
                                    if (coverPath.isBlank()) "" else if (coverPath.startsWith("http")) coverPath else "$base$coverPath"
                                )
                            )
                        }
                    }
                }
            }

            if (items.isEmpty()) throw RuntimeException("Playlist sem faixas no PC.")

            val total = items.size
            val processed = AtomicInteger(0)
            val downloaded = AtomicInteger(0)
            val skipped = AtomicInteger(0)
            val pool = Executors.newFixedThreadPool(3)
            val futures = mutableListOf<Future<*>>()

            try {
                for (item in items) {
                    if (cancelRequested.get()) break
                    futures.add(pool.submit {
                        waitIfPaused()
                        if (cancelRequested.get()) return@submit
                        val dstAudio = File(item.destDir, item.fileName)
                        try {
                            if (dstAudio.exists() && dstAudio.length() > 8192) {
                                skipped.incrementAndGet()
                            } else {
                                downloadBinaryFile(item.audioUrl, dstAudio)
                                downloaded.incrementAndGet()
                            }
                            val dstCover = File(item.destDir, "${dstAudio.nameWithoutExtension}.sq.jpg")
                            if (!dstCover.exists() && item.coverUrl.isNotBlank()) {
                                try {
                                    downloadBinaryFile(item.coverUrl, dstCover)
                                } catch (_: Exception) {
                                    dstCover.delete()
                                }
                            }
                        } catch (e: Exception) {
                            Log.w(TAG, "PC sync track failed (${item.fileName}): ${e.message}")
                        } finally {
                            val done = processed.incrementAndGet()
                            val pct = min(99f, (done.toFloat() / total.toFloat()) * 100f)
                            updateProgress(
                                pct,
                                -1L,
                                "[${item.plName}] ($done/$total) ${dstAudio.nameWithoutExtension.take(36)}",
                                "downloading"
                            )
                        }
                    })
                }
                for (f in futures) {
                    try {
                        f.get()
                    } catch (_: Exception) {}
                }
            } finally {
                pool.shutdownNow()
            }

            if (cancelRequested.get()) throw RuntimeException("Transferência cancelada.")

            val msg = "Transferido: ${downloaded.get()} nova(s), ${skipped.get()} já no dispositivo."
            PotlyfyDownloadBus.emitProgress(100f, 0L, msg, "done")
            PotlyfyDownloadBus.emitFinished(task.jobId, true, msg, downloaded.get())
            postDoneNotification("Transferência concluída", msg)

            cb?.invoke(
                Result.success(
                    mapOf(
                        "downloaded" to downloaded.get(),
                        "skipped" to skipped.get(),
                        "total" to processed.get()
                    )
                )
            )
        } catch (e: Exception) {
            Log.e(TAG, "runPcSyncTask failed", e)
            val errMsg = e.message ?: "Falha ao transferir do PC"
            PotlyfyDownloadBus.emitProgress(0f, -1L, "Erro: $errMsg", "error")
            PotlyfyDownloadBus.emitFinished(task.jobId, false, errMsg, 0)
            cb?.invoke(Result.failure(e))
        }
    }

    private fun downloadBinaryFile(urlStr: String, dst: File) {
        val tmp = File(dst.parentFile, dst.name + ".part")
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10000
            readTimeout = 30000
            requestMethod = "GET"
        }
        try {
            if (conn.responseCode != 200) throw RuntimeException("HTTP ${conn.responseCode}")
            conn.inputStream.use { input ->
                FileOutputStream(tmp).use { output ->
                    val buf = ByteArray(32768)
                    var read: Int
                    while (input.read(buf).also { read = it } != -1) {
                        if (cancelRequested.get()) throw RuntimeException("Cancelado")
                        output.write(buf, 0, read)
                    }
                }
            }
            if (dst.exists()) dst.delete()
            tmp.renameTo(dst)
        } catch (e: Exception) {
            if (tmp.exists()) tmp.delete()
            throw e
        } finally {
            conn.disconnect()
        }
    }

    private fun updateProgress(progress: Float, etaSeconds: Long, line: String, status: String) {
        val effectiveStatus = if (pauseRequested.get() && status != "done" && status != "error") "paused" else status
        val effectiveLine = if (effectiveStatus == "paused") "Download pausado — toque em Retomar" else line
        lastNotifText = line
        lastNotifPct = progress.toInt().coerceIn(0, 100)
        PotlyfyDownloadBus.emitProgress(progress, etaSeconds, effectiveLine, effectiveStatus)
        val now = System.currentTimeMillis()
        if (now - lastNotifUpdateMs >= 350L || progress >= 99f) {
            lastNotifUpdateMs = now
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.notify(NOTIF_ID, buildProgressNotification(effectiveLine, lastNotifPct, lastNotifPct <= 1 && !pauseRequested.get()))
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Downloads do Potlyfy",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Progresso de downloads em segundo plano"
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildProgressNotification(text: String, progress: Int, indeterminate: Boolean) =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle(if (pauseRequested.get()) "Potlyfy • Download pausado" else "Potlyfy • Baixando músicas")
            .setContentText(text)
            .setProgress(100, progress, indeterminate)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(createOpenAppPendingIntent())
            .addAction(0, if (pauseRequested.get()) "Retomar" else "Pausar", createPausePendingIntent())
            .addAction(0, "Cancelar", createCancelPendingIntent())
            .build()

    private fun createPausePendingIntent(): PendingIntent {
        val pauseIntent = Intent(this, PotlyfyDownloadService::class.java).apply {
            action = ACTION_TOGGLE_PAUSE
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getService(this, 102, pauseIntent, flags)
    }

    private fun postDoneNotification(title: String, text: String) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val notif = NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(applicationInfo.icon)
                .setContentTitle("Potlyfy • $title")
                .setContentText(text)
                .setAutoCancel(true)
                .setOngoing(false)
                .setContentIntent(createOpenAppPendingIntent())
                .build()
            nm.notify(DONE_NOTIF_ID, notif)
        } catch (_: Exception) {}
    }

    private fun createOpenAppPendingIntent(): PendingIntent {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
            ?: Intent(this, MainActivity::class.java)
        launchIntent.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getActivity(this, 100, launchIntent, flags)
    }

    private fun createCancelPendingIntent(): PendingIntent {
        val cancelIntent = Intent(this, PotlyfyDownloadService::class.java).apply {
            action = ACTION_CANCEL_ALL
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getService(this, 101, cancelIntent, flags)
    }

    private fun startForegroundSafe(text: String, progress: Int, indeterminate: Boolean) {
        val notif = buildProgressNotification(text, progress, indeterminate)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (e: Exception) {
            Log.w(TAG, "startForegroundSafe fallback: ${e.message}")
            try {
                startForeground(NOTIF_ID, notif)
            } catch (_: Exception) {}
        }
    }

    private fun stopForegroundClean() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {}
    }

    @Synchronized private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Potlyfy::DownloadWakeLock")?.apply {
                    setReferenceCounted(false)
                    acquire(60 * 60 * 1000L) // 60 min max safety timeout
                }
            }
        } catch (_: Exception) {}

        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                @Suppress("DEPRECATION")
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "Potlyfy::DownloadWifiLock")?.apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
        } catch (_: Exception) {}
    }

    @Synchronized private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {}
        wakeLock = null

        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Exception) {}
        wifiLock = null
    }
}
