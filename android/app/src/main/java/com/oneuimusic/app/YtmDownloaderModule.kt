package com.oneuimusic.app

import android.accounts.Account
import android.app.Activity
import com.facebook.react.bridge.BaseActivityEventListener
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.auth.api.identity.RevokeAccessRequest
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import java.io.IOException
import java.util.concurrent.CancellationException
import java.util.concurrent.TimeUnit
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.AudioManager
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min

class YtmDownloaderModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "YtmDownloader"
        @Volatile
        private var engineInitialized = false
        @Volatile
        private var ytDlpAutoUpdated = false
        private val initLock = Any()
        private val updateLock = Any()
    }

    private val downloadExecutor = Executors.newSingleThreadExecutor()
    private val ioExecutor = Executors.newFixedThreadPool(4)
    private val streamExecutor = Executors.newCachedThreadPool()
    private val prefetchExecutor = Executors.newFixedThreadPool(2)
    private val inflightPrefetch = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    @Volatile
    private var activeStreamProcId: String? = null
    @Volatile
    private var activePrefetchProcId: String? = null
    private var volumeReceiver: BroadcastReceiver? = null

    @ReactMethod
    fun diagnostic(area: String, message: String) = DiagnosticRing.add(area, message)

    @ReactMethod
    fun diagnostics(promise: Promise) = promise.resolve(DiagnosticRing.snapshot())

    override fun getName(): String = "YtmDownloader"

    override fun initialize() {
        super.initialize()
        reactContext.addActivityEventListener(accountListener)
        DiagnosticRing.init(reactContext)
        YtmInnerTubeClient.initCoverCache(reactContext)
        registerVolumeObserver()
        PotlyfyDownloadBus.onProgress = { progress, eta, line, status ->
            emitProgress(progress, eta, line, status)
        }
        PotlyfyDownloadBus.onFinished = { jobId, ok, message, count ->
            try {
                val map = Arguments.createMap().apply {
                    putString("jobId", jobId)
                    putBoolean("ok", ok)
                    putString("message", message)
                    putInt("count", count)
                }
                reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("YtmDownloadFinished", map)
            } catch (_: Exception) {}
        }
        PotlyfyDownloadBus.onQueueChanged = { active, pending ->
            emitQueueChanged(active, pending)
        }
    }

    override fun invalidate() {
        reactContext.removeActivityEventListener(accountListener)
        accountToken = null
        accountRef = null
        pendingAuth = null
        super.invalidate()
        PotlyfyDownloadBus.onProgress = null
        PotlyfyDownloadBus.onFinished = null
        PotlyfyDownloadBus.onQueueChanged = null
        try {
            volumeReceiver?.let { reactContext.unregisterReceiver(it) }
            volumeReceiver = null
        } catch (_: Exception) {}
    }

    private fun jobSummaryToMap(job: QueueJobSummary): WritableMap {
        return Arguments.createMap().apply {
            putString("jobId", job.jobId)
            putString("title", job.title)
            putString("format", job.format)
            putString("kind", job.kind)
        }
    }

    private fun emitQueueChanged(active: QueueJobSummary?, pending: List<QueueJobSummary>) {
        try {
            val pendingArr = Arguments.createArray()
            for (p in pending) pendingArr.pushMap(jobSummaryToMap(p))
            val map = Arguments.createMap().apply {
                if (active != null) putMap("active", jobSummaryToMap(active)) else putNull("active")
                putArray("pending", pendingArr)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("YtmQueueChanged", map)
        } catch (_: Exception) {}
    }

    private fun readMediaVolumeFraction(): Double {
        return try {
            val am = reactContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return 0.7
            val maxVol = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            if (maxVol <= 0) return 0.7
            val curVol = am.getStreamVolume(AudioManager.STREAM_MUSIC)
            (curVol.toDouble() / maxVol.toDouble()).coerceIn(0.0, 1.0)
        } catch (_: Exception) {
            0.7
        }
    }

    private fun registerVolumeObserver() {
        if (volumeReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val vol = readMediaVolumeFraction()
                try {
                    val map = Arguments.createMap().apply {
                        putDouble("volume", vol)
                    }
                    reactContext
                        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit("YtmVolumeChanged", map)
                } catch (_: Exception) {}
            }
        }
        val filter = IntentFilter("android.media.VOLUME_CHANGED_ACTION")
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                reactContext.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                reactContext.registerReceiver(receiver, filter)
            }
            volumeReceiver = receiver
        } catch (e: Exception) {
            Log.w(TAG, "Volume observer registration failed: ${e.message}")
        }
    }

    @ReactMethod
    fun getDeviceVolume(promise: Promise) {
        promise.resolve(readMediaVolumeFraction())
    }

    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    private fun emitProgress(progress: Float, etaSeconds: Long, line: String, status: String) {
        try {
            val map = Arguments.createMap().apply {
                putDouble("progress", progress.toDouble())
                putDouble("etaSeconds", etaSeconds.toDouble())
                putString("line", line)
                putString("status", status)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("YtmDownloadProgress", map)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to emit progress: ${e.message}")
        }
    }

    private fun ensureInitialized() {
        if (engineInitialized) return
        synchronized(initLock) {
            if (engineInitialized) return
            val appCtx = reactContext.applicationContext
            YoutubeDL.getInstance().init(appCtx)
            FFmpeg.getInstance().init(appCtx)
            engineInitialized = true
        }
    }

    private fun ensureYtDlpUpToDate(force: Boolean = false): String {
        if (ytDlpAutoUpdated && !force) return "ALREADY_CHECKED"
        synchronized(updateLock) {
            if (ytDlpAutoUpdated && !force) return "ALREADY_CHECKED"
            ensureInitialized()
            val ctx = reactContext.applicationContext
            return try {
                if (force) {
                    Log.d(TAG, "Updating yt-dlp binary (forced)...")
                }
                val status = YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel._STABLE)
                ytDlpAutoUpdated = true
                status?.name ?: "UP_TO_DATE"
            } catch (e: Exception) {
                Log.w(TAG, "Stable update failed, trying nightly: ${e.message}")
                try {
                    val status2 = YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel._NIGHTLY)
                    ytDlpAutoUpdated = true
                    status2?.name ?: "UP_TO_DATE"
                } catch (e2: Exception) {
                    Log.e(TAG, "Nightly update failed: ${e2.message}")
                    "UPDATE_FAILED: ${e2.message}"
                }
            }
        }
    }

    private fun getMusicRoot(): File {
        val base = reactContext.getExternalFilesDir(Environment.DIRECTORY_MUSIC)
            ?: reactContext.filesDir
        val root = File(base, "YtmPlaylists")
        if (!root.exists()) root.mkdirs()
        return root
    }

    private fun getPublicMusicDir(): File {
        val pubMusic = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC)
        return File(pubMusic, "OneUIMusic")
    }

    private fun getCoversDir(): File {
        val dir = File(getMusicRoot(), ".covers")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun sanitizeFolderName(raw: String): String {
        val cleaned = raw.trim()
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
            .replace(Regex("\\s+"), " ")
            .trim()
        return if (cleaned.isEmpty()) "Playlist_${System.currentTimeMillis()}" else cleaned.take(80)
    }

    @ReactMethod
    fun initEngine(promise: Promise) {
        // 1. Immediately warm up OkHttp HTTP/2 sockets (<10ms off UI thread) so online play & Explore hit hot TLS!
        prefetchExecutor.execute {
            YtmInnerTubeClient.warmUpHttp2()
        }
        // 2. Defer heavy Python/FFmpeg extraction & yt-dlp update by 2.5s so cold start has ZERO CPU/IO contention!
        //    (Online playback uses pure Kotlin HTTP/2 InnerTube and does NOT wait for Python at all.)
        downloadExecutor.execute {
            try {
                Thread.sleep(2500L)
                if (reactContext.lifecycleState != com.facebook.react.common.LifecycleState.RESUMED) return@execute
                ensureInitialized()
                val st = ensureYtDlpUpToDate(false)
                if (st.contains("DONE", ignoreCase = true) && YtmStreamWorker.isWorkerWarm()) {
                    YtmStreamWorker.restartAsync(reactContext.applicationContext)
                }
            } catch (_: Exception) {}
        }
        promise.resolve(true)
    }

    @ReactMethod
    fun updateYtDlp(promise: Promise) {
        downloadExecutor.execute {
            try {
                val res = ensureYtDlpUpToDate(true)
                YtmStreamWorker.restartAsync(reactContext.applicationContext)
                promise.resolve(res)
            } catch (e: Exception) {
                Log.e(TAG, "updateYtDlp error", e)
                promise.reject("UPDATE_ERROR", e.message ?: "Failed to update yt-dlp", e)
            }
        }
    }

    @ReactMethod
    fun getMusicRootDir(promise: Promise) {
        try {
            promise.resolve(getMusicRoot().absolutePath)
        } catch (e: Exception) {
            promise.reject("DIR_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun togglePauseDownloads(promise: Promise) {
        try {
            val intent = Intent(reactContext, PotlyfyDownloadService::class.java).apply {
                action = PotlyfyDownloadService.ACTION_TOGGLE_PAUSE
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun cancelDownloads(promise: Promise) {
        try {
            val intent = Intent(reactContext, PotlyfyDownloadService::class.java).apply {
                action = PotlyfyDownloadService.ACTION_CANCEL_ALL
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getActiveDownloadState(promise: Promise) {
        try {
            val map = Arguments.createMap().apply {
                putBoolean("isRunning", PotlyfyDownloadBus.isRunning)
                putBoolean("isPaused", PotlyfyDownloadBus.isPaused)
                putDouble("progress", PotlyfyDownloadBus.lastProgress.toDouble())
                putString("line", PotlyfyDownloadBus.lastLine)
                putString("status", PotlyfyDownloadBus.lastStatus)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("STATE_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun cancelQueuedJob(jobId: String, promise: Promise) {
        try {
            val intent = Intent(reactContext, PotlyfyDownloadService::class.java).apply {
                action = PotlyfyDownloadService.ACTION_CANCEL_JOB
                putExtra(PotlyfyDownloadService.EXTRA_JOB_ID, jobId)
            }
            reactContext.startService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getDownloadQueueState(promise: Promise) {
        try {
            val pendingArr = Arguments.createArray()
            for (p in PotlyfyDownloadBus.queuedJobs) {
                pendingArr.pushMap(jobSummaryToMap(p))
            }
            val map = Arguments.createMap().apply {
                val act = PotlyfyDownloadBus.activeJob
                if (act != null) putMap("active", jobSummaryToMap(act)) else putNull("active")
                putArray("pending", pendingArr)
                putBoolean("isRunning", PotlyfyDownloadBus.isRunning)
                putBoolean("isPaused", PotlyfyDownloadBus.isPaused)
                putDouble("progress", PotlyfyDownloadBus.lastProgress.toDouble())
                putString("line", PotlyfyDownloadBus.lastLine)
                putString("status", PotlyfyDownloadBus.lastStatus)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("QUEUE_STATE_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun downloadUrl(
        url: String,
        folderName: String,
        isSingleTrack: Boolean,
        format: String?,
        existingTracksJson: String?,
        promise: Promise
    ) {
        val jobId = "url_" + java.util.UUID.randomUUID()
        try {

            PotlyfyDownloadBus.pendingCompletions[jobId] = { res ->
                res.onSuccess { data ->
                    ioExecutor.execute {
                        try {
                            val folder = data["folderName"] as? String ?: sanitizeFolderName(folderName)
                            val folderPath = data["folderPath"] as? String ?: ""
                            val destDir = File(folderPath)
                            @Suppress("UNCHECKED_CAST")
                            val files = data["files"] as? List<File> ?: emptyList()
                            val tracksArray = Arguments.createArray()
                            for (f in files) {
                                tracksArray.pushMap(buildTrackMap(f, destDir))
                            }
                            val result = Arguments.createMap().apply {
                                putString("folderName", folder)
                                putString("folderPath", folderPath)
                                putArray("tracks", tracksArray)
                            }
                            promise.resolve(result)
                        } catch (e: Exception) {
                            promise.reject("DOWNLOAD_POST_ERROR", e.message, e)
                        }
                    }
                }.onFailure { err ->
                    promise.reject("DOWNLOAD_ERROR", err.message ?: "Download failed", err)
                }
            }

            val svcIntent = Intent(reactContext, PotlyfyDownloadService::class.java).apply {
                action = PotlyfyDownloadService.ACTION_ENQUEUE_URL
                putExtra(PotlyfyDownloadService.EXTRA_JOB_ID, jobId)
                putExtra(PotlyfyDownloadService.EXTRA_URL, url.trim())
                putExtra(PotlyfyDownloadService.EXTRA_FOLDER, folderName)
                putExtra(PotlyfyDownloadService.EXTRA_SINGLE, isSingleTrack)
                putExtra(PotlyfyDownloadService.EXTRA_FORMAT, format?.ifBlank { "m4a" } ?: "m4a")
                if (!existingTracksJson.isNullOrBlank()) {
                    PotlyfyDownloadBus.payloads[jobId] = existingTracksJson
                }
            }
            ContextCompat.startForegroundService(reactContext, svcIntent)
        } catch (e: Exception) {
            PotlyfyDownloadBus.payloads.remove(jobId)
            PotlyfyDownloadBus.pendingCompletions.remove(jobId)
            DiagnosticRing.add("download", e.toString())
            Log.e(TAG, "downloadUrl launch failed", e)
            promise.reject("DOWNLOAD_ERROR", e.message ?: "Falha ao iniciar serviço de download", e)
        }
    }

    /**
     * Fetches the playlist list from the user's PC server (YtmMp3Server.exe at http://<PC_IP>:8080/api/library)
     */
    @ReactMethod
    fun fetchPcLibrary(serverUrl: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val base = serverUrl.trim().trimEnd('/')
                val conn = (URL("$base/api/library").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8000
                    readTimeout = 15000
                    requestMethod = "GET"
                }
                val code = conn.responseCode
                if (code != 200) {
                    throw RuntimeException("Servidor do PC respondeu HTTP $code")
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                conn.disconnect()

                val json = JSONObject(body)
                val playlists = json.optJSONArray("playlists")
                val outArr = Arguments.createArray()
                if (playlists != null) {
                    for (i in 0 until playlists.length()) {
                        val pl = playlists.getJSONObject(i)
                        val tracks = pl.optJSONArray("tracks")
                        val item = Arguments.createMap().apply {
                            putString("name", pl.optString("name", "Playlist"))
                            putInt("trackCount", tracks?.length() ?: 0)
                        }
                        outArr.pushMap(item)
                    }
                }
                promise.resolve(outArr)
            } catch (e: Exception) {
                Log.e(TAG, "fetchPcLibrary error", e)
                promise.reject("PC_FETCH_ERROR", e.message ?: "Não foi possível conectar ao PC", e)
            }
        }
    }

    /**
     * Downloads an entire playlist (or all playlists when playlistName is empty) from the PC server over Wi-Fi!
     * Skips already-downloaded MP3 files so syncing new songs is instant.
     */
    @ReactMethod
    fun syncFromPc(serverUrl: String, playlistName: String, promise: Promise) {
        try {
            val jobId = "pcsync_${System.currentTimeMillis()}"
            PotlyfyDownloadBus.pendingCompletions[jobId] = { res ->
                res.onSuccess { data ->
                    val out = Arguments.createMap().apply {
                        putInt("downloaded", (data["downloaded"] as? Int) ?: 0)
                        putInt("skipped", (data["skipped"] as? Int) ?: 0)
                        putInt("total", (data["total"] as? Int) ?: 0)
                    }
                    promise.resolve(out)
                }.onFailure { err ->
                    promise.reject("PC_SYNC_ERROR", err.message ?: "Falha ao transferir do PC", err)
                }
            }
            val svcIntent = Intent(reactContext, PotlyfyDownloadService::class.java).apply {
                action = PotlyfyDownloadService.ACTION_ENQUEUE_PC_SYNC
                putExtra(PotlyfyDownloadService.EXTRA_JOB_ID, jobId)
                putExtra(PotlyfyDownloadService.EXTRA_SERVER_URL, serverUrl.trim())
                putExtra(PotlyfyDownloadService.EXTRA_PLAYLIST_NAME, playlistName)
            }
            ContextCompat.startForegroundService(reactContext, svcIntent)
        } catch (e: Exception) {
            Log.e(TAG, "syncFromPc launch failed", e)
            promise.reject("PC_SYNC_ERROR", e.message ?: "Falha ao iniciar transferência", e)
        }
    }

    /**
     * Ultra-fast directory listing (<30ms for 500+ MP3s): reads filenames + already-cached covers
     * without running MediaMetadataRetriever, so the app UI renders albums immediately on launch.
     */
    @ReactMethod
    fun scanLocalLibraryFast(promise: Promise) {
        ioExecutor.execute {
            try {
                val foldersArray = Arguments.createArray()
                val rootsToScan = getScanRoots()

                for (root in rootsToScan) {
                    val folderPairs = collectFolderMp3s(root)
                    for ((folderName, dir, mp3s) in folderPairs) {
                        val tracksArr = Arguments.createArray()
                        for (mp3 in mp3s) {
                            val cacheKey = "v2_${Math.abs(mp3.absolutePath.hashCode())}_${mp3.length()}"
                            val cachedCover = File(getCoversDir(), "$cacheKey.jpg")
                            val coverUri = if (cachedCover.exists() && cachedCover.length() > 500) {
                                Uri.fromFile(cachedCover).toString()
                            } else {
                                ""
                            }
                            tracksArr.pushMap(Arguments.createMap().apply {
                                putString("filePath", Uri.fromFile(mp3).toString())
                                putString("coverPath", coverUri)
                                putString("title", mp3.nameWithoutExtension)
                                putString("artist", "")
                                putDouble("durationSec", 0.0)
                            })
                        }
                        foldersArray.pushMap(Arguments.createMap().apply {
                            putString("folderName", folderName)
                            putString("folderPath", dir.absolutePath)
                            putArray("tracks", tracksArr)
                        })
                    }
                }
                promise.resolve(foldersArray)
            } catch (e: Exception) {
                Log.e(TAG, "scanLocalLibraryFast error", e)
                promise.reject("SCAN_FAST_ERROR", e.message, e)
            }
        }
    }

    private fun getScanRoots(): List<File> {
        val roots = mutableListOf(getMusicRoot())
        val pubDir = getPublicMusicDir()
        try {
            if (!pubDir.exists()) pubDir.mkdirs()
        } catch (_: Exception) {}
        if (pubDir.exists() && pubDir.canRead()) {
            roots.add(pubDir)
        }
        return roots
    }

    private fun collectFolderMp3s(root: File): List<Triple<String, File, List<File>>> {
        val out = mutableListOf<Triple<String, File, List<File>>>()
        val pubDir = getPublicMusicDir()
        if (root == pubDir) {
            val looseAudio = root.listFiles()
                ?.filter { PotlyfyDownloadService.isAudioFile(it) }
                ?.sortedBy { it.name.lowercase() } ?: emptyList()
            if (looseAudio.isNotEmpty()) {
                out.add(Triple("OneUIMusic", root, looseAudio))
            }
        }
        val subDirs = root.listFiles()
            ?.filter { it.isDirectory && !it.name.startsWith(".") }
            ?.sortedByDescending { it.lastModified() } ?: emptyList()
        for (dir in subDirs) {
            val rawFiles = dir.listFiles()?.filter { PotlyfyDownloadService.isAudioFile(it) } ?: emptyList()
            val orderFile = File(dir, ".potlyfy_order.txt")
            val audioFiles = if (orderFile.exists()) {
                val rank = HashMap<String, Int>()
                runCatching {
                    orderFile.readLines().forEachIndexed { idx, line ->
                        val k = line.trim().lowercase()
                        if (k.isNotEmpty() && !rank.containsKey(k)) rank[k] = idx
                    }
                }
                if (rank.isNotEmpty()) {
                    rawFiles.sortedWith(
                        compareBy<File>(
                            { rank[it.nameWithoutExtension.lowercase()] ?: rank[it.name.lowercase()] ?: Int.MAX_VALUE },
                            { it.name.lowercase() }
                        )
                    )
                } else {
                    rawFiles.sortedBy { it.name.lowercase() }
                }
            } else {
                rawFiles.sortedBy { it.name.lowercase() }
            }
            if (audioFiles.isNotEmpty()) {
                out.add(Triple(dir.name, dir, audioFiles))
            }
        }
        return out
    }

    @ReactMethod
    fun scanLocalLibrary(promise: Promise) {
        ioExecutor.execute {
            try {
                val foldersArray = Arguments.createArray()
                val rootsToScan = getScanRoots()
                val workerPool = Executors.newFixedThreadPool(4)

                try {
                    for (root in rootsToScan) {
                        val folderPairs = collectFolderMp3s(root)
                        for ((folderName, dir, mp3s) in folderPairs) {
                            val futures = mp3s.map { mp3 ->
                                workerPool.submit<WritableMap> { buildTrackMap(mp3, dir) }
                            }
                            val tracksArr = Arguments.createArray()
                            for (f in futures) {
                                try {
                                    tracksArr.pushMap(f.get())
                                } catch (_: Exception) {}
                            }
                            val srcFile = File(dir, ".potlyfy_source.txt")
                            val sourceUrl = if (srcFile.exists()) {
                                try { srcFile.readText().trim() } catch (_: Exception) { "" }
                            } else ""
                            foldersArray.pushMap(Arguments.createMap().apply {
                                putString("folderName", folderName)
                                putString("folderPath", dir.absolutePath)
                                putString("sourceUrl", sourceUrl)
                                putArray("tracks", tracksArr)
                            })
                        }
                    }
                } finally {
                    workerPool.shutdown()
                }
                promise.resolve(foldersArray)
            } catch (e: Exception) {
                Log.e(TAG, "scanLocalLibrary error", e)
                promise.reject("SCAN_ERROR", e.message, e)
            }
        }
    }

    private fun buildTrackMap(mp3: File, folder: File): WritableMap {
        val baseName = mp3.nameWithoutExtension
        var title = baseName
        var artist = "Artista desconhecido"
        var albumName = ""
        var youtubeUrl = ""
        var durationSec = 0.0
        var coverFile: File? = findSidecarCover(folder, baseName)

        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(mp3.absolutePath)
            val metaTitle = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)
            val metaArtist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
                ?: retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST)
            val metaAlbum = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)
            val metaDur = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)

            if (!metaTitle.isNullOrBlank()) title = metaTitle.trim()
            if (!metaArtist.isNullOrBlank()) artist = metaArtist.trim()
            if (!metaAlbum.isNullOrBlank()) albumName = metaAlbum.trim()
            if (!metaDur.isNullOrBlank()) {
                durationSec = (metaDur.toLongOrNull() ?: 0L) / 1000.0
            }

            // Read bulletproof .meta.json sidecar (written by Spotify downloader with exact title/artist/album)
            val metaFile = File(folder, "$baseName.meta.json")
            if (metaFile.exists()) {
                try {
                    val obj = JSONObject(metaFile.readText())
                    val sTitle = obj.optString("title", "").trim()
                    val sArtist = obj.optString("artist", "").trim()
                    val sAlbum = obj.optString("album", "").trim()
                    val sYtUrl = obj.optString("youtubeUrl", "").trim()
                    if (sTitle.isNotBlank()) title = sTitle
                    if (sArtist.isNotBlank()) artist = sArtist
                    if (sAlbum.isNotBlank()) albumName = sAlbum
                    if (sYtUrl.isNotBlank()) youtubeUrl = sYtUrl
                } catch (_: Exception) {}
            }

            // Smart fallback for tracks missing ID3 artist tag whose filename is "Artist - Title"
            if (artist == "Artista desconhecido") {
                val sepIdx = title.indexOf(" - ").let { if (it > 0) it else title.indexOf(" – ") }
                if (sepIdx > 0 && sepIdx + 3 < title.length) {
                    val parsedArtist = title.substring(0, sepIdx).trim()
                    val parsedTitle = title.substring(sepIdx + 3).trim()
                    if (parsedArtist.isNotBlank() && parsedTitle.isNotBlank()) {
                        artist = parsedArtist
                        title = parsedTitle
                    }
                }
            }

            // Always cache 1:1 squared covers in our app-owned writable .covers/ dir (v2 auto-heals 4:3 letterboxed covers)
            val cacheKey = "v2_${Math.abs(mp3.absolutePath.hashCode())}_${mp3.length()}"
            val cacheSquared = File(getCoversDir(), "$cacheKey.jpg")
            if (cacheSquared.exists() && cacheSquared.length() > 500) {
                coverFile = cacheSquared
            } else {
                var extracted = false
                if (coverFile != null && coverFile.exists() && coverFile.canRead()) {
                    extracted = cropFileToSquare(coverFile, cacheSquared)
                }
                if (!extracted) {
                    val artBytes = retriever.embeddedPicture
                    if (artBytes != null && artBytes.isNotEmpty()) {
                        val bmp = BitmapFactory.decodeByteArray(artBytes, 0, artBytes.size)
                        if (bmp != null) {
                            extracted = saveBitmapAsSquare(bmp, cacheSquared)
                            bmp.recycle()
                        }
                    }
                }
                coverFile = if (extracted && cacheSquared.exists()) cacheSquared else null
            }
        } catch (e: Exception) {
            Log.w(TAG, "Metadata extraction failed for ${mp3.name}: ${e.message}")
        } finally {
            try {
                retriever.release()
            } catch (_: Exception) {}
        }

        val coverHash = if (coverFile != null && coverFile.exists()) computeCoverDHash(coverFile) else ""

        return Arguments.createMap().apply {
            putString("filePath", Uri.fromFile(mp3).toString())
            putString("coverPath", if (coverFile != null && coverFile.exists()) Uri.fromFile(coverFile).toString() else "")
            putString("title", title)
            putString("artist", artist)
            putString("albumName", albumName)
            putString("coverHash", coverHash)
            putString("youtubeUrl", youtubeUrl)
            putDouble("durationSec", durationSec)
        }
    }

    /**
     * Fast 64-bit perceptual difference hash (9x8 grayscale dHash) for clustering tracks
     * from the same album by cover artwork similarity even across different compressions.
     */
    private fun computeCoverDHash(file: File): String {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            var sample = 1
            while (bounds.outWidth / sample > 64 || bounds.outHeight / sample > 64) {
                sample *= 2
            }
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val raw = BitmapFactory.decodeFile(file.absolutePath, opts) ?: return ""
            val tiny = Bitmap.createScaledBitmap(raw, 9, 8, true)
            if (tiny !== raw) raw.recycle()
            var bits = 0L
            var bitIdx = 0
            for (y in 0 until 8) {
                for (x in 0 until 8) {
                    val p1 = tiny.getPixel(x, y)
                    val p2 = tiny.getPixel(x + 1, y)
                    val l1 = (((p1 shr 16) and 0xFF) * 299 + ((p1 shr 8) and 0xFF) * 587 + (p1 and 0xFF) * 114)
                    val l2 = (((p2 shr 16) and 0xFF) * 299 + ((p2 shr 8) and 0xFF) * 587 + (p2 and 0xFF) * 114)
                    if (l1 > l2) {
                        bits = bits or (1L shl bitIdx)
                    }
                    bitIdx++
                }
            }
            tiny.recycle()
            String.format("%016x", bits)
        } catch (_: Exception) {
            ""
        }
    }

    private fun findSidecarCover(folder: File, baseName: String): File? {
        val candidates = listOf(
            "$baseName.sq.jpg",
            "$baseName.jpg",
            "$baseName.jpeg",
            "$baseName.png",
            "$baseName.webp"
        )
        for (name in candidates) {
            val f = File(folder, name)
            if (f.exists() && f.length() > 200) return f
        }
        return null
    }

    private fun cropFileToSquare(src: File, dst: File): Boolean {
        return try {
            val bmp = BitmapFactory.decodeFile(src.absolutePath) ?: return false
            val ok = saveBitmapAsSquare(bmp, dst)
            bmp.recycle()
            ok
        } catch (e: Exception) {
            false
        }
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
            var top = 0
            var bottom = h - 1
            val maxTrim = (h * 0.22f).toInt()
            if (w > h) {
                while (top < maxTrim && isBlackRow(src, top)) top++
                while (bottom > h - 1 - maxTrim && isBlackRow(src, bottom)) bottom--
            } else if (w == h && h >= 120) {
                // Auto-heal previously cached 4:3-letterboxed square thumbnails (~12.5% symmetric black bars top & bottom)
                var t = 0
                var b = h - 1
                while (t < maxTrim && isBlackRow(src, t)) t++
                while (b > h - 1 - maxTrim && isBlackRow(src, b)) b--
                val bTrim = (h - 1) - b
                val minBar = (h * 0.08f).toInt()
                val maxBar = (h * 0.17f).toInt()
                val symTol = max(6, h / 45)
                if (t in minBar..maxBar && bTrim in minBar..maxBar && kotlin.math.abs(t - bTrim) <= symTol) {
                    top = t
                    bottom = b
                }
            }
            val activeH = max(1, bottom - top + 1)
            val side = min(w, activeH)
            val x = (w - side) / 2
            val y = top + (activeH - side) / 2
            val inset = if (top > 0 && side > 140) (side * 0.015f).toInt() else 0
            val cropSide = max(1, side - inset * 2)
            val cropped = Bitmap.createBitmap(src, x + inset, y + inset, cropSide, cropSide)
            val targetSize = min(cropSide, 600)
            val scaled = if (cropSide > targetSize) {
                Bitmap.createScaledBitmap(cropped, targetSize, targetSize, true)
            } else {
                cropped
            }
            FileOutputStream(dst).use { out ->
                scaled.compress(Bitmap.CompressFormat.JPEG, 92, out)
            }
            if (scaled !== cropped) scaled.recycle()
            cropped.recycle()
            true
        } catch (e: Exception) {
            false
        }
    }

    @ReactMethod
    fun fetchArtistPhoto(artistName: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val clean = artistName.trim()
                if (clean.isBlank() || clean.equals("Artista desconhecido", ignoreCase = true)) {
                    promise.resolve("")
                    return@execute
                }
                val hashKey = Math.abs(clean.lowercase().hashCode())
                val dst = File(getCoversDir(), "yt_artist_$hashKey.jpg")
                if (dst.exists() && dst.length() > 500) {
                    promise.resolve(Uri.fromFile(dst).toString())
                    return@execute
                }
                val imgUrl = YtmInnerTubeClient.searchArtistAvatarUrl(clean)
                if (imgUrl.isBlank()) {
                    promise.resolve("")
                    return@execute
                }
                val conn = (URL(imgUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 7000
                    readTimeout = 10000
                    requestMethod = "GET"
                    setRequestProperty("User-Agent", "Mozilla/5.0")
                }
                try {
                    if (conn.responseCode == 200) {
                        val bytes = conn.inputStream.use { it.readBytes() }
                        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                        if (bmp != null) {
                            val ok = saveBitmapAsSquare(bmp, dst)
                            bmp.recycle()
                            if (ok && dst.exists() && dst.length() > 500) {
                                promise.resolve(Uri.fromFile(dst).toString())
                                return@execute
                            }
                        }
                    }
                } finally {
                    conn.disconnect()
                }
                promise.resolve("")
            } catch (_: Exception) {
                promise.resolve("")
            }
        }
    }

    @ReactMethod
    fun cropCoverToSquare(sourceUri: String, destFileName: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val safeName = sanitizeFolderName(destFileName) + ".jpg"
                val dst = File(getCoversDir(), safeName)
                val bmp = loadBitmapFromUri(sourceUri, 1024)
                if (bmp == null) {
                    promise.resolve(sourceUri)
                    return@execute
                }
                val ok = saveBitmapAsSquare(bmp, dst)
                bmp.recycle()
                promise.resolve(if (ok) Uri.fromFile(dst).toString() else sourceUri)
            } catch (e: Exception) {
                promise.reject("CROP_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun createCollageCover(sourceUris: ReadableArray, destFileName: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val uris = mutableListOf<String>()
                for (i in 0 until sourceUris.size()) {
                    val u = sourceUris.getString(i)?.trim().orEmpty()
                    if (u.isNotBlank()) uris.add(u)
                    if (uris.size >= 4) break
                }
                if (uris.isEmpty()) {
                    promise.resolve("")
                    return@execute
                }
                val bitmaps = mutableListOf<Bitmap>()
                for (u in uris) {
                    val b = loadBitmapFromUri(u, 512)
                    if (b != null) bitmaps.add(b)
                }
                if (bitmaps.isEmpty()) {
                    promise.resolve("")
                    return@execute
                }
                val size = 800
                val half = size / 2
                val outBmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
                val canvas = android.graphics.Canvas(outBmp)
                canvas.drawColor(Color.rgb(18, 20, 26))
                val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG or android.graphics.Paint.FILTER_BITMAP_FLAG)

                fun drawSquareCell(src: Bitmap, dstRect: android.graphics.Rect) {
                    val sw = src.width
                    val sh = src.height
                    val side = minOf(sw, sh)
                    val sx = (sw - side) / 2
                    val sy = (sh - side) / 2
                    val srcRect = android.graphics.Rect(sx, sy, sx + side, sy + side)
                    canvas.drawBitmap(src, srcRect, dstRect, paint)
                }

                when (bitmaps.size) {
                    1 -> drawSquareCell(bitmaps[0], android.graphics.Rect(0, 0, size, size))
                    2 -> {
                        drawSquareCell(bitmaps[0], android.graphics.Rect(0, 0, half, size))
                        drawSquareCell(bitmaps[1], android.graphics.Rect(half, 0, size, size))
                    }
                    3 -> {
                        drawSquareCell(bitmaps[0], android.graphics.Rect(0, 0, half, half))
                        drawSquareCell(bitmaps[1], android.graphics.Rect(half, 0, size, half))
                        drawSquareCell(bitmaps[2], android.graphics.Rect(0, half, size, size))
                    }
                    else -> {
                        drawSquareCell(bitmaps[0], android.graphics.Rect(0, 0, half, half))
                        drawSquareCell(bitmaps[1], android.graphics.Rect(half, 0, size, half))
                        drawSquareCell(bitmaps[2], android.graphics.Rect(0, half, half, size))
                        drawSquareCell(bitmaps[3], android.graphics.Rect(half, half, size, size))
                    }
                }
                for (b in bitmaps) {
                    try { b.recycle() } catch (_: Exception) {}
                }

                val safeName = sanitizeFolderName(destFileName) + "_" + System.currentTimeMillis() + ".jpg"
                val dst = File(getCoversDir(), safeName)
                FileOutputStream(dst).use { fos ->
                    outBmp.compress(Bitmap.CompressFormat.JPEG, 92, fos)
                }
                outBmp.recycle()
                promise.resolve(Uri.fromFile(dst).toString())
            } catch (e: Exception) {
                promise.reject("COLLAGE_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun computeCoverHashesBatch(uris: ReadableArray, promise: Promise) {
        ioExecutor.execute {
            try {
                val out = Arguments.createMap()
                for (i in 0 until uris.size()) {
                    val u = uris.getString(i)?.trim().orEmpty()
                    if (u.isBlank()) continue
                    try {
                        val file = if (u.startsWith("file://")) {
                            File(Uri.parse(u).path ?: u.removePrefix("file://"))
                        } else {
                            File(u)
                        }
                        if (file.exists() && file.length() > 0L) {
                            val h = computeCoverDHash(file)
                            if (h.isNotBlank()) out.putString(u, h)
                        }
                    } catch (_: Exception) {}
                }
                promise.resolve(out)
            } catch (e: Exception) {
                promise.resolve(Arguments.createMap())
            }
        }
    }

    @ReactMethod
    fun extractColors(imageUri: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val bmp = loadBitmapFromUri(imageUri, 64)
                if (bmp == null) {
                    promise.resolve(defaultColorResult())
                    return@execute
                }

                // Quantized 5-bit RGB histogram (32x32x32 bins) so dominant areas win over tiny outlier pixels
                class Bucket(var count: Int = 0, var sumR: Long = 0, var sumG: Long = 0, var sumB: Long = 0, var sumSat: Double = 0.0, var sumVal: Double = 0.0)
                val buckets = HashMap<Int, Bucket>()

                var totalCount = 0L
                var allR = 0L
                var allG = 0L
                var allB = 0L
                val hsv = FloatArray(3)

                val w = bmp.width
                val h = bmp.height
                for (y in 0 until h) {
                    for (x in 0 until w) {
                        val px = bmp.getPixel(x, y)
                        val r = Color.red(px)
                        val g = Color.green(px)
                        val b = Color.blue(px)
                        allR += r
                        allG += g
                        allB += b
                        totalCount++

                        Color.RGBToHSV(r, g, b, hsv)
                        val sat = hsv[1].toDouble()
                        val lum = hsv[2].toDouble()

                        // Ignore near-pure-black shadows for dominant color buckets
                        if (lum < 0.10) continue

                        // 4-bit per channel (16 levels) groups similar tones cleanly together
                        val key = ((r shr 4) shl 8) or ((g shr 4) shl 4) or (b shr 4)
                        val bucket = buckets.getOrPut(key) { Bucket() }
                        bucket.count++
                        bucket.sumR += r
                        bucket.sumG += g
                        bucket.sumB += b
                        bucket.sumSat += sat
                        bucket.sumVal += lum
                    }
                }
                bmp.recycle()

                val avgR = if (totalCount > 0) (allR / totalCount).toInt() else 180
                val avgG = if (totalCount > 0) (allG / totalCount).toInt() else 185
                val avgB = if (totalCount > 0) (allB / totalCount).toInt() else 195

                // Minimum population threshold (~1.8% of image) prevents tiny stickers from hijacking cover color
                val minPop = max(4, (totalCount * 0.018).toInt())

                var bestVibrant: Bucket? = null
                var bestVibrantScore = -1.0

                var bestDominant: Bucket? = null
                var bestDominantCount = -1

                for (bucket in buckets.values) {
                    if (bucket.count > bestDominantCount) {
                        bestDominantCount = bucket.count
                        bestDominant = bucket
                    }
                    if (bucket.count < minPop) continue

                    val avgSat = bucket.sumSat / bucket.count
                    val avgLum = bucket.sumVal / bucket.count
                    // Prefer real colored regions with healthy population and mid-to-bright luminance
                    val popWeight = kotlin.math.sqrt(bucket.count.toDouble())
                    val lumWeight = 1.0 - kotlin.math.abs(avgLum - 0.58) * 0.75
                    val satWeight = if (avgSat >= 0.16) (0.4 + avgSat * 2.8) else 0.15
                    val score = popWeight * satWeight * max(0.25, lumWeight)
                    if (score > bestVibrantScore) {
                        bestVibrantScore = score
                        bestVibrant = bucket
                    }
                }

                var accentR: Int
                var accentG: Int
                var accentB: Int

                val chosen = bestVibrant ?: bestDominant
                var isNeutralMono = false
                if (chosen != null && chosen.count > 0) {
                    val cR = (chosen.sumR / chosen.count).toInt()
                    val cG = (chosen.sumG / chosen.count).toInt()
                    val cB = (chosen.sumB / chosen.count).toInt()
                    val cSat = chosen.sumSat / chosen.count
                    val cLum = chosen.sumVal / chosen.count

                    // Near-white, near-black, or monochrome covers -> sleek refined neutral gray!
                    if (cSat < 0.14 || (cLum > 0.89 && cSat < 0.20) || (cLum < 0.16 && cSat < 0.22)) {
                        isNeutralMono = true
                        accentR = 148
                        accentG = 152
                        accentB = 162
                    } else {
                        // Slightly more vivid & vibrant while staying faithful to the cover's true hue
                        Color.RGBToHSV(cR, cG, cB, hsv)
                        hsv[1] = min(0.95f, max(hsv[1] * 1.24f, 0.48f))
                        hsv[2] = min(0.94f, max(hsv[2] * 1.08f, 0.62f))
                        val refined = Color.HSVToColor(hsv)
                        accentR = Color.red(refined)
                        accentG = Color.green(refined)
                        accentB = Color.blue(refined)
                    }
                } else {
                    isNeutralMono = true
                    accentR = 148; accentG = 152; accentB = 162
                }

                // Mirror glow: soft smoky gray for B&W/near-white/near-black covers, vivid dominant blend for colored covers
                val domR = if (bestDominant != null && bestDominant.count > 0) (bestDominant.sumR / bestDominant.count).toInt() else avgR
                val domG = if (bestDominant != null && bestDominant.count > 0) (bestDominant.sumG / bestDominant.count).toInt() else avgG
                val domB = if (bestDominant != null && bestDominant.count > 0) (bestDominant.sumB / bestDominant.count).toInt() else avgB

                val mirrorR: Int
                val mirrorG: Int
                val mirrorB: Int
                if (isNeutralMono) {
                    mirrorR = 116; mirrorG = 120; mirrorB = 128
                } else {
                    mirrorR = max(32, ((accentR * 0.52) + (domR * 0.28) + (avgR * 0.20)).toInt())
                    mirrorG = max(32, ((accentG * 0.52) + (domG * 0.28) + (avgG * 0.20)).toInt())
                    mirrorB = max(32, ((accentB * 0.52) + (domB * 0.28) + (avgB * 0.20)).toInt())
                }

                val accentArr = Arguments.createArray().apply {
                    pushInt(accentR)
                    pushInt(accentG)
                    pushInt(accentB)
                }
                val mirrorArr = Arguments.createArray().apply {
                    pushInt(mirrorR)
                    pushInt(mirrorG)
                    pushInt(mirrorB)
                }
                val map = Arguments.createMap().apply {
                    putArray("accent", accentArr)
                    putArray("mirror", mirrorArr)
                }
                promise.resolve(map)
            } catch (e: Exception) {
                promise.resolve(defaultColorResult())
            }
        }
    }

    private fun defaultColorResult(): WritableMap {
        val accentArr = Arguments.createArray().apply { pushInt(215); pushInt(85); pushInt(55) }
        val mirrorArr = Arguments.createArray().apply { pushInt(210); pushInt(215); pushInt(225) }
        return Arguments.createMap().apply {
            putArray("accent", accentArr)
            putArray("mirror", mirrorArr)
        }
    }

    private fun loadBitmapFromUri(uriStr: String, maxDim: Int): Bitmap? {
        return try {
            val clean = uriStr.trim()
            val bytes: ByteArray = if (clean.startsWith("http://") || clean.startsWith("https://")) {
                YtmInnerTubeClient.coverBytes(clean) ?: return null
            } else {
                val stream = if (clean.startsWith("content://")) {
                    reactContext.contentResolver.openInputStream(Uri.parse(clean))
                } else {
                    val path = if (clean.startsWith("file://")) {
                        Uri.parse(clean).path ?: clean.removePrefix("file://")
                    } else {
                        clean
                    }
                    val f = File(path)
                    if (f.exists()) f.inputStream() else null
                } ?: return null
                stream.use { it.readBytes() }
            }
            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
            var sample = 1
            while (opts.outWidth / sample > maxDim * 2 || opts.outHeight / sample > maxDim * 2) {
                sample *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
        } catch (e: Exception) {
            null
        }
    }

    @ReactMethod
    fun shareAudioFile(audioUri: String, title: String, promise: Promise) {
        try {
            val clean = audioUri.trim()
            val path = if (clean.startsWith("file://")) {
                Uri.parse(clean).path ?: clean.removePrefix("file://")
            } else {
                clean
            }
            val file = File(path)
            if (!file.exists()) {
                promise.resolve(false)
                return
            }

            val authority = "${reactContext.packageName}.potlyfy.fileprovider"
            val contentUri = FileProvider.getUriForFile(reactContext, authority, file)

            val mime = when (file.extension.lowercase()) {
                "m4a", "aac" -> "audio/mp4"
                "mp3" -> "audio/mpeg"
                "ogg", "opus" -> "audio/ogg"
                "flac" -> "audio/flac"
                "wav" -> "audio/wav"
                else -> "audio/*"
            }

            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, contentUri)
                putExtra(Intent.EXTRA_TITLE, title)
                putExtra(Intent.EXTRA_SUBJECT, title)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(shareIntent, title).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(chooser)
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w(TAG, "shareAudioFile failed: ${e.message}")
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun shareMultipleAudioFiles(audioUris: ReadableArray, title: String, promise: Promise) {
        try {
            val authority = "${reactContext.packageName}.potlyfy.fileprovider"
            val uris = ArrayList<Uri>()
            for (i in 0 until audioUris.size()) {
                val raw = audioUris.getString(i)?.trim() ?: continue
                val path = if (raw.startsWith("file://")) {
                    Uri.parse(raw).path ?: raw.removePrefix("file://")
                } else {
                    raw
                }
                val file = File(path)
                if (file.exists()) {
                    uris.add(FileProvider.getUriForFile(reactContext, authority, file))
                }
            }
            if (uris.isEmpty()) {
                promise.resolve(false)
                return
            }
            val intent = if (uris.size == 1) {
                Intent(Intent.ACTION_SEND).apply {
                    type = "audio/*"
                    putExtra(Intent.EXTRA_STREAM, uris[0])
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            } else {
                Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                    type = "audio/*"
                    putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            val chooser = Intent.createChooser(intent, title).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(chooser)
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w(TAG, "shareMultipleAudioFiles failed: ${e.message}")
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun copyToClipboard(text: String, promise: Promise) {
        try {
            val clipboard = reactContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            if (clipboard != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText("Potlyfy", text))
                promise.resolve(true)
            } else {
                promise.resolve(false)
            }
        } catch (e: Exception) {
            Log.w(TAG, "copyToClipboard failed: ${e.message}")
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun findYouTubeMusicLink(title: String, artist: String, durationSec: Double, audioUri: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val cleanTitle = title.trim()
                val cleanArtist = if (artist.trim().equals("Artista desconhecido", ignoreCase = true)) "" else artist.trim()
                if (cleanTitle.isBlank()) {
                    promise.resolve("")
                    return@execute
                }
                val durationMs = if (durationSec > 0) (durationSec * 1000.0).toLong() else 0L
                var videoId = YtmInnerTubeClient.matchSpotifyTrack(cleanTitle, cleanArtist, durationMs)?.videoId ?: ""
                if (videoId.isBlank()) {
                    val q = if (cleanArtist.isNotBlank()) "$cleanArtist $cleanTitle" else cleanTitle
                    val arr = YtmInnerTubeClient.searchCatalog(q, "songs", 5)
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val vid = obj.optString("videoId", "").trim()
                        if (vid.isNotBlank()) {
                            videoId = vid
                            break
                        }
                    }
                }
                if (videoId.isBlank()) {
                    promise.resolve("")
                    return@execute
                }
                val ytUrl = "https://music.youtube.com/watch?v=$videoId"
                // Persist into .meta.json sidecar when local audio file exists so disk rescans retain it too
                if (audioUri.isNotBlank()) {
                    try {
                        val path = if (audioUri.startsWith("file://")) {
                            Uri.parse(audioUri).path ?: audioUri.removePrefix("file://")
                        } else {
                            audioUri
                        }
                        val audioFile = File(path)
                        val parent = audioFile.parentFile
                        val baseName = audioFile.nameWithoutExtension
                        if (parent != null && parent.exists() && baseName.isNotBlank()) {
                            val metaFile = File(parent, "$baseName.meta.json")
                            val obj = if (metaFile.exists()) {
                                try { JSONObject(metaFile.readText()) } catch (_: Exception) { JSONObject() }
                            } else {
                                JSONObject()
                            }
                            obj.put("youtubeUrl", ytUrl)
                            metaFile.writeText(obj.toString())
                        }
                    } catch (_: Exception) {}
                }
                promise.resolve(ytUrl)
            } catch (e: Exception) {
                Log.w(TAG, "findYouTubeMusicLink failed: ${e.message}")
                promise.resolve("")
            }
        }
    }

    @ReactMethod
    fun deleteAudioFile(audioUri: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val clean = audioUri.trim()
                val path = if (clean.startsWith("file://")) {
                    Uri.parse(clean).path ?: clean.removePrefix("file://")
                } else {
                    clean
                }
                val file = File(path)
                val deleted = if (file.exists()) file.delete() else true
                val parent = file.parentFile
                val baseName = file.nameWithoutExtension
                if (parent != null && baseName.isNotBlank()) {
                    listOf(
                        "$baseName.sq.jpg",
                        "$baseName.jpg",
                        "$baseName.jpeg",
                        "$baseName.png",
                        "$baseName.webp",
                        "$baseName.meta.json"
                    ).forEach { sidecar ->
                        val f = File(parent, sidecar)
                        if (f.exists()) f.delete()
                    }
                }
                promise.resolve(deleted)
            } catch (e: Exception) {
                Log.w(TAG, "deleteAudioFile failed: ${e.message}")
                promise.resolve(false)
            }
        }
    }

    @ReactMethod
    fun savePlaylistSourceUrl(folderName: String, url: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val cleanUrl = url.trim()
                val cleanFolder = sanitizeFolderName(folderName)
                if (cleanUrl.isBlank() || cleanFolder.isBlank()) {
                    promise.resolve(false)
                    return@execute
                }
                val dir = File(getMusicRoot(), cleanFolder)
                if (!dir.exists()) dir.mkdirs()
                File(dir, ".potlyfy_source.txt").writeText(cleanUrl)
                promise.resolve(true)
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }

    // ---- Phase 3: Online YouTube Music Explore & Direct Audio Streaming ----

    private val streamCache = java.util.concurrent.ConcurrentHashMap<String, Pair<String, Long>>()

    // The authorization grant stays in Play Services. Never expose a token to JS or store it on disk.
    private val ytReadOnlyScope = Scope("https://www.googleapis.com/auth/youtube.readonly")
    @Volatile private var accountToken: String? = null
    @Volatile private var accountRef: Account? = null
    private var pendingAuth: Promise? = null
    private val accountListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != 7318) return
            val promise = pendingAuth ?: return
            pendingAuth = null
            try {
                if (data == null) {
                    DiagnosticRing.add("login", "cancelled resultCode=$resultCode")
                    promise.resolve(false)
                    return
                }
                // Even if resultCode != RESULT_OK, extract Play Services ApiException (e.g. code 8 UNREGISTERED_ON_API_CONSOLE!)
                val auth = Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data)
                if (resultCode != Activity.RESULT_OK) {
                    DiagnosticRing.add("login", "cancelled resultCode=$resultCode")
                    promise.resolve(false)
                    return
                }
                accountRef = runCatching { auth.toGoogleSignInAccount()?.account }.getOrNull() ?: accountRef
                completeAuth(auth.accessToken, promise)
            } catch (e: Exception) { authFailure(promise, e) }
        }
    }

    private fun clearCachedPlayServicesToken(token: String?) {
        if (token.isNullOrBlank()) return
        runCatching {
            val req = ClearTokenRequest.builder().setToken(token).build()
            Tasks.await(Identity.getAuthorizationClient(reactContext).clearToken(req), 4, TimeUnit.SECONDS)
        }
    }

    private fun authFailure(promise: Promise, e: Exception) {
        val code = (e as? ApiException)?.statusCode
        DiagnosticRing.add("login", "${e.javaClass.simpleName} code=$code")
        when (code) {
            CommonStatusCodes.CANCELED, 12501 -> {
                // User dismissed consent / account picker
                promise.resolve(false)
            }
            CommonStatusCodes.DEVELOPER_ERROR, CommonStatusCodes.INTERNAL_ERROR, 12500, 28436, 28444 -> {
                promise.reject("AUTH_OAUTH_CONFIG", "OAuth configuration error (code $code)")
            }
            CommonStatusCodes.NETWORK_ERROR, CommonStatusCodes.TIMEOUT -> {
                promise.reject("AUTH_NETWORK", "Network error during Google sign-in (code $code)")
            }
            ConnectionResult.SERVICE_MISSING,
            ConnectionResult.SERVICE_VERSION_UPDATE_REQUIRED,
            ConnectionResult.SERVICE_DISABLED,
            ConnectionResult.SERVICE_INVALID -> {
                promise.reject("AUTH_PLAY_SERVICES", "Google Play Services unavailable (code $code)")
            }
            else -> {
                val detail = if (code != null) "Google authorization failed (code $code)" else "Google authorization failed"
                promise.reject("AUTH_ERROR", detail)
            }
        }
    }

    private fun completeAuth(token: String?, promise: Promise) {
        if (token.isNullOrBlank()) return authFailure(promise, IllegalStateException("Empty token"))
        accountToken = token
        DiagnosticRing.add("login", "authorized")
        promise.resolve(true)
    }

    @ReactMethod
    fun getYoutubeAuthState(promise: Promise) {
        try {
            val playStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(reactContext)
            val map = Arguments.createMap().apply {
                putBoolean("hasSessionToken", !accountToken.isNullOrBlank())
                putBoolean("playServicesOk", playStatus == ConnectionResult.SUCCESS)
                putInt("playServicesCode", playStatus)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("AUTH_STATE", "Could not inspect Google auth state")
        }
    }

    @ReactMethod
    fun authorizeYoutube(promise: Promise) {
        reactContext.runOnUiQueueThread {
            val activity = reactContext.currentActivity
            if (activity == null || pendingAuth != null) {
                promise.reject("AUTH_BUSY", "Activity unavailable")
                return@runOnUiQueueThread
            }
            val playStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(activity)
            if (playStatus != ConnectionResult.SUCCESS) {
                DiagnosticRing.add("login", "playServicesUnavailable code=$playStatus")
                promise.reject("AUTH_PLAY_SERVICES", "Google Play Services unavailable (code $playStatus)")
                return@runOnUiQueueThread
            }
            val request = AuthorizationRequest.builder()
                .setRequestedScopes(listOf(ytReadOnlyScope))
                .build()
            Identity.getAuthorizationClient(activity).authorize(request).addOnSuccessListener { result ->
                try {
                    val intent = if (result.hasResolution()) result.pendingIntent else null
                    if (intent != null) {
                        pendingAuth = promise
                        activity.startIntentSenderForResult(intent.intentSender, 7318, null, 0, 0, 0)
                    } else {
                        accountRef = runCatching { result.toGoogleSignInAccount()?.account }.getOrNull() ?: accountRef
                        completeAuth(result.accessToken, promise)
                    }
                } catch (e: Exception) {
                    pendingAuth = null
                    authFailure(promise, e)
                }
            }.addOnFailureListener { authFailure(promise, it) }
        }
    }

    @ReactMethod
    fun youtubeChannelInfo(promise: Promise) {
        ioExecutor.execute {
            val token = accountToken
            if (token.isNullOrBlank()) {
                promise.reject("API_UNAUTHORIZED", "Session expired")
                return@execute
            }
            try {
                val info = YtmInnerTubeClient.accountChannelInfo(token)
                promise.resolve(info.toString())
            } catch (e: YtmInnerTubeClient.YoutubeApiException) {
                if (e.httpCode == 401) {
                    accountToken = null
                    clearCachedPlayServicesToken(token)
                    promise.reject("API_UNAUTHORIZED", "HTTP 401 ${e.reason}".trim())
                } else if (e.httpCode == 403) {
                    promise.reject("API_FORBIDDEN", "HTTP 403 ${e.reason}".trim())
                } else {
                    promise.reject("SYNC_ERROR", "HTTP ${e.httpCode} ${e.reason}".trim())
                }
            } catch (e: IOException) {
                DiagnosticRing.add("login", "channel network ${e.javaClass.simpleName}")
                promise.reject("API_NETWORK", "Network error")
            } catch (e: Exception) {
                DiagnosticRing.add("login", "channel ${e.javaClass.simpleName}")
                promise.reject("SYNC_ERROR", "Could not load YouTube channel")
            }
        }
    }

    @ReactMethod
    fun youtubeLibrary(id: String, promise: Promise) {
        ioExecutor.execute {
            val token = accountToken
            if (token.isNullOrBlank()) {
                promise.reject("API_UNAUTHORIZED", "Session expired")
                return@execute
            }
            try {
                // onActivityResult can resolve a few ms before onHostResume flips lifecycleState to RESUMED
                var waitMs = 0
                while (reactContext.lifecycleState != com.facebook.react.common.LifecycleState.RESUMED && waitMs < 400) {
                    try { Thread.sleep(25) } catch (_: InterruptedException) { break }
                    waitMs += 25
                }
                val result = YtmInnerTubeClient.accountData(token, id) {
                    accountToken == token && reactContext.lifecycleState == com.facebook.react.common.LifecycleState.RESUMED
                }
                promise.resolve(result.toString())
            } catch (e: YtmInnerTubeClient.YoutubeApiException) {
                when (e.httpCode) {
                    401 -> {
                        accountToken = null
                        clearCachedPlayServicesToken(token)
                        promise.reject("API_UNAUTHORIZED", "HTTP 401 ${e.reason}".trim())
                    }
                    403 -> promise.reject("API_FORBIDDEN", "HTTP 403 ${e.reason}".trim())
                    404 -> promise.reject("API_NOT_FOUND", "HTTP 404 ${e.reason}".trim())
                    else -> promise.reject("SYNC_ERROR", "HTTP ${e.httpCode} ${e.reason}".trim())
                }
            } catch (_: CancellationException) {
                promise.reject("SYNC_INTERRUPTED", "App inactive")
            } catch (e: IOException) {
                DiagnosticRing.add("login", "sync network ${e.javaClass.simpleName}")
                promise.reject("API_NETWORK", "Network error")
            } catch (e: Exception) {
                DiagnosticRing.add("login", "sync ${e.javaClass.simpleName}")
                promise.reject("SYNC_ERROR", "Could not load YouTube data")
            }
        }
    }

    @ReactMethod
    fun disconnectYoutube(promise: Promise) {
        val token = accountToken
        val acct = accountRef
        accountToken = null
        accountRef = null
        ioExecutor.execute {
            var revoked = false
            if (!token.isNullOrBlank()) {
                revoked = runCatching { YtmInnerTubeClient.revoke(token) }.getOrDefault(false)
                clearCachedPlayServicesToken(token)
            }
            if (acct != null) {
                val psRevoked = runCatching {
                    val req = RevokeAccessRequest.builder()
                        .setAccount(acct)
                        .setScopes(listOf(ytReadOnlyScope))
                        .build()
                    Tasks.await(Identity.getAuthorizationClient(reactContext).revokeAccess(req), 5, TimeUnit.SECONDS)
                    true
                }.getOrDefault(false)
                revoked = revoked || psRevoked
            }
            DiagnosticRing.add("login", "disconnected revoked=$revoked")
            promise.resolve(revoked)
        }
    }

    @ReactMethod
    fun spotifyCollection(url: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val collection = SpotifyResolver.resolve(url)
                val tracks = org.json.JSONArray()
                for (song in collection.tracks) {
                    tracks.put(JSONObject().put("spotifyId", song.id).put("title", song.title)
                        .put("artist", song.artist).put("durationSec", song.durationMs / 1000)
                        .put("kind", "song").put("thumbnailUrl", song.coverUrl.ifBlank { collection.coverUrl }))
                }
                promise.resolve(JSONObject().put("title", collection.title).put("sourceUrl", url)
                    .put("thumbnailUrl", collection.coverUrl).put("tracks", tracks).toString())
            } catch (e: Exception) {
                DiagnosticRing.add("spotify", e.toString())
                promise.reject("SPOTIFY", e)
            }
        }
    }

    @ReactMethod
    fun matchSong(title: String, artist: String, seconds: Double, promise: Promise) {
        ioExecutor.execute {
            try {
                promise.resolve(YtmInnerTubeClient.matchSpotifyTrack(title, artist, (seconds * 1000).toLong())?.videoId)
            } catch (e: Exception) { promise.reject("MATCH", e) }
        }
    }

    @ReactMethod
    fun plainLyrics(id: String, title: String, artist: String, seconds: Double, promise: Promise) {
        ioExecutor.execute {
            try {
                val video = id.ifBlank {
                    YtmInnerTubeClient.matchSpotifyTrack(title, artist, (seconds * 1000).toLong())?.videoId.orEmpty()
                }
                promise.resolve(if (video.isBlank()) "" else YtmInnerTubeClient.plainLyrics(video))
            } catch (e: Exception) {
                DiagnosticRing.add("lyrics", e.toString())
                promise.resolve("")
            }
        }
    }

    @ReactMethod
    fun ytmSearch(query: String, filter: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val arr = YtmInnerTubeClient.searchCatalog(query, filter, 24)
                promise.resolve(arr.toString())
            } catch (e: Exception) {
                Log.w(TAG, "ytmSearch error: ${e.message}")
                promise.resolve("[]")
            }
        }
    }

    @ReactMethod
    fun recentReleases(artist: String, promise: Promise) {
        ioExecutor.execute {
            try {
                promise.resolve(YtmInnerTubeClient.getArtistDiscography(artist, true).toString())
            } catch (_: Exception) { promise.resolve("[]") }
        }
    }

    @ReactMethod
    fun ytmGetArtistDiscography(artistName: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val arr = YtmInnerTubeClient.getArtistDiscography(artistName)
                promise.resolve(arr.toString())
            } catch (e: Exception) {
                Log.w(TAG, "ytmGetArtistDiscography failed ($artistName): ${e.message}")
                promise.resolve("[]")
            }
        }
    }

    @ReactMethod
    fun ytmGetSimilarSongs(videoId: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val arr = YtmInnerTubeClient.getSimilarSongs(videoId, 18)
                promise.resolve(arr.toString())
            } catch (e: Exception) {
                DiagnosticRing.add("radio", "ytmGetSimilarSongs error seed=$videoId: ${e.message}")
                promise.resolve("[]")
            }
        }
    }

    @ReactMethod
    fun ytmGetHome(promise: Promise) {
        ioExecutor.execute {
            try {
                val arr = YtmInnerTubeClient.getExploreHome()
                promise.resolve(arr.toString())
            } catch (e: Exception) {
                Log.w(TAG, "ytmGetHome error: ${e.message}")
                promise.resolve("[]")
            }
        }
    }

    @ReactMethod
    fun ytmGetCollection(browseId: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val obj = YtmInnerTubeClient.getBrowseCollection(browseId)
                promise.resolve(obj?.toString() ?: "")
            } catch (e: Exception) {
                Log.w(TAG, "ytmGetCollection error: ${e.message}")
                promise.resolve("")
            }
        }
    }

    private data class StreamResolveOutcome(
        val url: String,
        val elapsedMs: Long,
        val source: String // "cache" | "worker" | "fallback"
    )

    private fun resolveStreamUrlInternal(cleanId: String, procId: String, isPrefetch: Boolean): StreamResolveOutcome {
        val now = System.currentTimeMillis()
        val cached = streamCache[cleanId]
        if (cached != null && now - cached.second < 3L * 60L * 60L * 1000L) {
            return StreamResolveOutcome(cached.first, 0L, "cache")
        }

        // RUNG 1 (Metrolist/OuterTune-style): Pure Kotlin OkHttp HTTP/2 InnerTube (IOS -> ANDROID_VR)
        // ~200-450ms, ZERO Python, ZERO yt-dlp wait — works immediately even 100ms after fresh APK install!
        val tNative = System.currentTimeMillis()
        val directUrl = YtmInnerTubeClient.resolveDirectAudioUrl(cleanId)
        val nativeMs = System.currentTimeMillis() - tNative
        if (directUrl.startsWith("http")) {
            streamCache[cleanId] = directUrl to System.currentTimeMillis()
            Log.d(TAG, "ytmResolveStreamUrl($cleanId, prefetch=$isPrefetch) via INNERTUBE in ${nativeMs}ms")
            return StreamResolveOutcome(directUrl, nativeMs, "innertube")
        }

        // Never spawn heavy Python/yt-dlp during silent background prefetch
        if (isPrefetch) {
            return StreamResolveOutcome("", nativeMs, "innertube_miss")
        }

        // RUNG 2: Hot Python yt-dlp worker (only if native InnerTube missed / age-restricted / 403)
        ensureInitialized()
        val workerTimeoutMs = if (!YtmStreamWorker.isWorkerWarm()) 26000L else 19000L
        val workerRes = YtmStreamWorker.resolve(reactContext.applicationContext, cleanId, workerTimeoutMs)
        if (workerRes != null && workerRes.first.startsWith("http")) {
            streamCache[cleanId] = workerRes.first to System.currentTimeMillis()
            Log.d(TAG, "ytmResolveStreamUrl($cleanId, prefetch=$isPrefetch) via WORKER in ${workerRes.second}ms")
            return StreamResolveOutcome(workerRes.first, workerRes.second, "worker")
        }

        // RUNG 3: Reliable one-shot YoutubeDL.execute fallback with persistent cache-dir
        val cacheDir = File(reactContext.cacheDir, "ytdlp_cache").apply { if (!exists()) mkdirs() }
        val req = YoutubeDLRequest("https://music.youtube.com/watch?v=$cleanId")
        req.addOption("-g")
        req.addOption("-f", "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio/best")
        req.addOption("--no-playlist")
        req.addOption("--no-warnings")
        req.addOption("--no-check-certificates")
        req.addOption("--force-ipv4")
        req.addOption("--cache-dir", cacheDir.absolutePath)

        val t0 = System.currentTimeMillis()
        val resp = YoutubeDL.getInstance().execute(req, procId, null)
        val elapsed = System.currentTimeMillis() - t0
        val streamUrl = resp.out
            ?.lines()
            ?.map { it.trim() }
            ?.firstOrNull { it.startsWith("http://") || it.startsWith("https://") }
            .orEmpty()

        if (streamUrl.isNotBlank()) {
            streamCache[cleanId] = streamUrl to System.currentTimeMillis()
            Log.d(TAG, "ytmResolveStreamUrl($cleanId, prefetch=$isPrefetch) via FALLBACK in ${elapsed}ms")
        }
        return StreamResolveOutcome(streamUrl, elapsed, "fallback")
    }

    @ReactMethod
    fun ytmResolveStreamUrl(videoId: String, promise: Promise) {
        val cleanId = videoId.trim()
        if (cleanId.isBlank()) {
            promise.reject("BAD_ID", "videoId vazio")
            return
        }
        val cached = streamCache[cleanId]
        if (cached != null && System.currentTimeMillis() - cached.second < 3L * 60L * 60L * 1000L) {
            Log.d(TAG, "ytmResolveStreamUrl($cleanId) cache hit (0ms)")
            promise.resolve(cached.first)
            return
        }

        activePrefetchProcId?.let { oldId ->
            try { YoutubeDL.getInstance().destroyProcessById(oldId) } catch (_: Exception) {}
            activePrefetchProcId = null
        }
        activeStreamProcId?.let { oldId ->
            try { YoutubeDL.getInstance().destroyProcessById(oldId) } catch (_: Exception) {}
        }
        val procId = "stream_${cleanId}_${System.currentTimeMillis()}"
        activeStreamProcId = procId

        streamExecutor.execute {
            try {
                val res = resolveStreamUrlInternal(cleanId, procId, false)
                DiagnosticRing.add("stream", "$cleanId ${res.source} ${res.elapsedMs}ms ok=${res.url.isNotBlank()}")
                if (res.url.isNotBlank()) {
                    promise.resolve(res.url)
                } else {
                    promise.reject("STREAM_EMPTY", "Não foi possível obter o áudio desta faixa.")
                }
            } catch (e: Exception) {
                Log.w(TAG, "ytmResolveStreamUrl failed ($cleanId): ${e.message}")
                DiagnosticRing.add("stream", "$cleanId $e")
                promise.reject("STREAM_ERROR", e.message ?: "Falha ao carregar áudio online", e)
            } finally {
                if (activeStreamProcId == procId) activeStreamProcId = null
            }
        }
    }

    @ReactMethod
    fun ytmResolveStreamWithMeta(videoId: String, promise: Promise) {
        val cleanId = videoId.trim()
        if (cleanId.isBlank()) {
            promise.reject("BAD_ID", "videoId vazio")
            return
        }
        val cached = streamCache[cleanId]
        if (cached != null && System.currentTimeMillis() - cached.second < 3L * 60L * 60L * 1000L) {
            val map = Arguments.createMap().apply {
                putString("url", cached.first)
                putDouble("ms", 0.0)
                putString("source", "cache")
            }
            promise.resolve(map)
            return
        }

        activePrefetchProcId?.let { oldId ->
            try { YoutubeDL.getInstance().destroyProcessById(oldId) } catch (_: Exception) {}
            activePrefetchProcId = null
        }
        activeStreamProcId?.let { oldId ->
            try { YoutubeDL.getInstance().destroyProcessById(oldId) } catch (_: Exception) {}
        }
        val procId = "stream_${cleanId}_${System.currentTimeMillis()}"
        activeStreamProcId = procId

        streamExecutor.execute {
            try {
                val res = resolveStreamUrlInternal(cleanId, procId, false)
                DiagnosticRing.add("stream", "$cleanId ${res.source} ${res.elapsedMs}ms ok=${res.url.isNotBlank()}")
                if (res.url.isNotBlank()) {
                    val map = Arguments.createMap().apply {
                        putString("url", res.url)
                        putDouble("ms", res.elapsedMs.toDouble())
                        putString("source", res.source)
                    }
                    promise.resolve(map)
                } else {
                    promise.reject("STREAM_EMPTY", "Não foi possível obter o áudio desta faixa.")
                }
            } catch (e: Exception) {
                Log.w(TAG, "ytmResolveStreamWithMeta failed ($cleanId): ${e.message}")
                DiagnosticRing.add("stream", "$cleanId $e")
                promise.reject("STREAM_ERROR", e.message ?: "Falha ao carregar áudio online", e)
            } finally {
                if (activeStreamProcId == procId) activeStreamProcId = null
            }
        }
    }

    @ReactMethod
    fun ytmPrefetchStreamUrl(videoId: String, promise: Promise) {
        val cleanId = videoId.trim()
        if (cleanId.isBlank()) {
            promise.resolve(false)
            return
        }
        val cached = streamCache[cleanId]
        if (cached != null && System.currentTimeMillis() - cached.second < 3L * 60L * 60L * 1000L) {
            promise.resolve(true)
            return
        }
        if (!inflightPrefetch.add(cleanId)) {
            promise.resolve(false)
            return
        }
        prefetchExecutor.execute {
            try {
                val url = YtmInnerTubeClient.resolveDirectAudioUrl(cleanId)
                if (url.startsWith("http")) {
                    streamCache[cleanId] = url to System.currentTimeMillis()
                    promise.resolve(true)
                } else {
                    promise.resolve(false)
                }
            } catch (_: Exception) {
                promise.resolve(false)
            } finally {
                inflightPrefetch.remove(cleanId)
            }
        }
    }

    // ---- Phase 4 / Performance: Incremental Metadata Index + Live Native Diagnostics ----

    @Volatile private var lastScanMs: Long = 0L
    @Volatile private var lastScanTotalFiles: Int = 0
    @Volatile private var lastScanCacheHits: Int = 0
    @Volatile private var lastScanNewlyParsed: Int = 0
    private val indexLock = Any()

    private fun getMetaIndexFile(): File = File(getMusicRoot(), ".meta_index_v1.json")

    private fun loadMetaIndex(): JSONObject {
        val f = getMetaIndexFile()
        if (!f.exists()) return JSONObject()
        return try {
            JSONObject(f.readText())
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun saveMetaIndex(obj: JSONObject) {
        synchronized(indexLock) {
            try {
                val f = getMetaIndexFile()
                val tmp = File(f.parentFile, ".meta_index_v1.tmp")
                tmp.writeText(obj.toString())
                if (f.exists()) f.delete()
                tmp.renameTo(f)
            } catch (_: Exception) {}
        }
    }

    /**
     * Ultra-fast incremental library scanner (~15ms when 0 files changed):
     * Compares (absolutePath, size, lastModified) against .meta_index_v1.json and skips
     * MediaMetadataRetriever + RN bridge serialization completely when nothing changed on disk!
     */
    @ReactMethod
    fun scanLocalLibraryIncremental(forceFull: Boolean, promise: Promise) {
        ioExecutor.execute {
            val t0 = System.currentTimeMillis()
            try {
                val prevIndex = if (forceFull) JSONObject() else loadMetaIndex()
                val nextIndex = JSONObject()
                val rootsToScan = getScanRoots()

                data class FolderScan(val name: String, val dir: File, val files: List<File>, val sourceUrl: String)
                val folderScans = mutableListOf<FolderScan>()
                val allPresentPaths = HashSet<String>()

                for (root in rootsToScan) {
                    val pairs = collectFolderMp3s(root)
                    for ((folderName, dir, mp3s) in pairs) {
                        val srcFile = File(dir, ".potlyfy_source.txt")
                        val sourceUrl = if (srcFile.exists()) {
                            try { srcFile.readText().trim() } catch (_: Exception) { "" }
                        } else ""
                        folderScans.add(FolderScan(folderName, dir, mp3s, sourceUrl))
                        for (f in mp3s) allPresentPaths.add(f.absolutePath)
                    }
                }

                // Check if any file was added, modified, or removed (skip per-cover File.exists() on fast path!)
                var cacheHits = 0
                val dirtyFiles = mutableListOf<Pair<File, File>>() // (audioFile, folderDir)
                for (fs in folderScans) {
                    for (mp3 in fs.files) {
                        val key = mp3.absolutePath
                        val entry = prevIndex.optJSONObject(key)
                        val expectedSize = mp3.length()
                        val expectedMtime = mp3.lastModified()
                        if (!forceFull &&
                            entry != null &&
                            entry.optLong("size", -1L) == expectedSize &&
                            entry.optLong("mtime", -1L) == expectedMtime
                        ) {
                            nextIndex.put(key, entry)
                            cacheHits++
                        } else {
                            dirtyFiles.add(mp3 to fs.dir)
                        }
                    }
                }

                val hadDeletions = prevIndex.length() != allPresentPaths.size
                val anyChanged = forceFull || dirtyFiles.isNotEmpty() || hadDeletions

                if (!anyChanged && allPresentPaths.isNotEmpty()) {
                    val elapsed = System.currentTimeMillis() - t0
                    lastScanMs = elapsed
                    lastScanTotalFiles = allPresentPaths.size
                    lastScanCacheHits = cacheHits
                    lastScanNewlyParsed = 0
                    Log.d(TAG, "scanLocalLibraryIncremental: 0 changed ($cacheHits cached) in ${elapsed}ms")
                    val out = Arguments.createMap().apply {
                        putBoolean("changed", false)
                        putDouble("scannedMs", elapsed.toDouble())
                        putInt("totalFiles", allPresentPaths.size)
                        putInt("cacheHits", cacheHits)
                        putInt("newlyParsed", 0)
                        putArray("folders", Arguments.createArray())
                    }
                    promise.resolve(out)
                    return@execute
                }

                // Parse ONLY dirty/new files in parallel across 4 threads!
                if (dirtyFiles.isNotEmpty()) {
                    val pool = Executors.newFixedThreadPool(min(4, max(1, dirtyFiles.size)))
                    try {
                        val futures = dirtyFiles.map { (mp3, dir) ->
                            pool.submit<Pair<String, JSONObject>> {
                                val parsed = extractTrackRecord(mp3, dir)
                                mp3.absolutePath to parsed
                            }
                        }
                        for (fut in futures) {
                            try {
                                val (k, rec) = fut.get()
                                nextIndex.put(k, rec)
                            } catch (_: Exception) {}
                        }
                    } finally {
                        pool.shutdown()
                    }
                }

                saveMetaIndex(nextIndex)

                // Build RN array directly from nextIndex (zero extra disk I/O!)
                val foldersArray = Arguments.createArray()
                for (fs in folderScans) {
                    val tracksArr = Arguments.createArray()
                    for (mp3 in fs.files) {
                        val rec = nextIndex.optJSONObject(mp3.absolutePath) ?: continue
                        tracksArr.pushMap(Arguments.createMap().apply {
                            putString("filePath", rec.optString("filePath", Uri.fromFile(mp3).toString()))
                            putString("coverPath", rec.optString("coverPath", ""))
                            putString("title", rec.optString("title", mp3.nameWithoutExtension))
                            putString("artist", rec.optString("artist", "Artista desconhecido"))
                            putString("albumName", rec.optString("albumName", ""))
                            putString("coverHash", rec.optString("coverHash", ""))
                            putString("youtubeUrl", rec.optString("youtubeUrl", ""))
                            putDouble("durationSec", rec.optDouble("durationSec", 0.0))
                        })
                    }
                    foldersArray.pushMap(Arguments.createMap().apply {
                        putString("folderName", fs.name)
                        putString("folderPath", fs.dir.absolutePath)
                        putString("sourceUrl", fs.sourceUrl)
                        putArray("tracks", tracksArr)
                    })
                }

                val elapsed = System.currentTimeMillis() - t0
                lastScanMs = elapsed
                lastScanTotalFiles = allPresentPaths.size
                lastScanCacheHits = cacheHits
                lastScanNewlyParsed = dirtyFiles.size
                Log.d(TAG, "scanLocalLibraryIncremental: parsed=${dirtyFiles.size}, cached=$cacheHits in ${elapsed}ms")

                val out = Arguments.createMap().apply {
                    putBoolean("changed", true)
                    putDouble("scannedMs", elapsed.toDouble())
                    putInt("totalFiles", allPresentPaths.size)
                    putInt("cacheHits", cacheHits)
                    putInt("newlyParsed", dirtyFiles.size)
                    putArray("folders", foldersArray)
                }
                promise.resolve(out)
            } catch (e: Exception) {
                Log.e(TAG, "scanLocalLibraryIncremental error", e)
                promise.reject("SCAN_INC_ERROR", e.message, e)
            }
        }
    }

    private fun extractTrackRecord(mp3: File, folder: File): JSONObject {
        val baseName = mp3.nameWithoutExtension
        var title = baseName
        var artist = "Artista desconhecido"
        var albumName = ""
        var youtubeUrl = ""
        var durationSec = 0.0
        var coverFile: File? = findSidecarCover(folder, baseName)

        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(mp3.absolutePath)
            val metaTitle = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)
            val metaArtist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
                ?: retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST)
            val metaAlbum = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)
            val metaDur = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)

            if (!metaTitle.isNullOrBlank()) title = metaTitle.trim()
            if (!metaArtist.isNullOrBlank()) artist = metaArtist.trim()
            if (!metaAlbum.isNullOrBlank()) albumName = metaAlbum.trim()
            if (!metaDur.isNullOrBlank()) {
                durationSec = (metaDur.toLongOrNull() ?: 0L) / 1000.0
            }

            val metaFile = File(folder, "$baseName.meta.json")
            if (metaFile.exists()) {
                try {
                    val obj = JSONObject(metaFile.readText())
                    val sTitle = obj.optString("title", "").trim()
                    val sArtist = obj.optString("artist", "").trim()
                    val sAlbum = obj.optString("album", "").trim()
                    val sYtUrl = obj.optString("youtubeUrl", "").trim()
                    if (sTitle.isNotBlank()) title = sTitle
                    if (sArtist.isNotBlank()) artist = sArtist
                    if (sAlbum.isNotBlank()) albumName = sAlbum
                    if (sYtUrl.isNotBlank()) youtubeUrl = sYtUrl
                } catch (_: Exception) {}
            }

            if (artist == "Artista desconhecido") {
                val sepIdx = title.indexOf(" - ").let { if (it > 0) it else title.indexOf(" – ") }
                if (sepIdx > 0 && sepIdx + 3 < title.length) {
                    val parsedArtist = title.substring(0, sepIdx).trim()
                    val parsedTitle = title.substring(sepIdx + 3).trim()
                    if (parsedArtist.isNotBlank() && parsedTitle.isNotBlank()) {
                        artist = parsedArtist
                        title = parsedTitle
                    }
                }
            }

            val cacheKey = "v2_${Math.abs(mp3.absolutePath.hashCode())}_${mp3.length()}"
            val cacheSquared = File(getCoversDir(), "$cacheKey.jpg")
            if (cacheSquared.exists() && cacheSquared.length() > 500) {
                coverFile = cacheSquared
            } else {
                var extracted = false
                if (coverFile != null && coverFile.exists() && coverFile.canRead()) {
                    extracted = cropFileToSquare(coverFile, cacheSquared)
                }
                if (!extracted) {
                    val artBytes = retriever.embeddedPicture
                    if (artBytes != null && artBytes.isNotEmpty()) {
                        val bmp = BitmapFactory.decodeByteArray(artBytes, 0, artBytes.size)
                        if (bmp != null) {
                            extracted = saveBitmapAsSquare(bmp, cacheSquared)
                            bmp.recycle()
                        }
                    }
                }
                coverFile = if (extracted && cacheSquared.exists()) cacheSquared else null
            }
        } catch (e: Exception) {
            Log.w(TAG, "extractTrackRecord failed for ${mp3.name}: ${e.message}")
        } finally {
            try { retriever.release() } catch (_: Exception) {}
        }

        val coverHash = if (coverFile != null && coverFile.exists()) computeCoverDHash(coverFile) else ""
        return JSONObject().apply {
            put("size", mp3.length())
            put("mtime", mp3.lastModified())
            put("filePath", Uri.fromFile(mp3).toString())
            put("coverPath", if (coverFile != null && coverFile.exists()) Uri.fromFile(coverFile).toString() else "")
            put("coverFile", if (coverFile != null && coverFile.exists()) coverFile.absolutePath else "")
            put("title", title)
            put("artist", artist)
            put("albumName", albumName)
            put("coverHash", coverHash)
            put("youtubeUrl", youtubeUrl)
            put("durationSec", durationSec)
        }
    }

    @ReactMethod
    fun getPerformanceStats(promise: Promise) {
        ioExecutor.execute {
            try {
                val rt = Runtime.getRuntime()
                val javaUsedMb = (rt.totalMemory() - rt.freeMemory()) / (1024.0 * 1024.0)
                val javaMaxMb = rt.maxMemory() / (1024.0 * 1024.0)
                val nativeHeapMb = android.os.Debug.getNativeHeapAllocatedSize() / (1024.0 * 1024.0)

                val coversDir = getCoversDir()
                val coverFiles = coversDir.listFiles() ?: emptyArray()
                var coversBytes = 0L
                for (f in coverFiles) coversBytes += f.length()

                val idxFile = getMetaIndexFile()
                val idxKb = if (idxFile.exists()) idxFile.length() / 1024.0 else 0.0

                val map = Arguments.createMap().apply {
                    putDouble("javaHeapUsedMb", Math.round(javaUsedMb * 10.0) / 10.0)
                    putDouble("javaHeapMaxMb", Math.round(javaMaxMb * 10.0) / 10.0)
                    putDouble("nativeHeapMb", Math.round(nativeHeapMb * 10.0) / 10.0)
                    putDouble("coversCacheMb", Math.round((coversBytes / (1024.0 * 1024.0)) * 10.0) / 10.0)
                    putInt("coversCount", coverFiles.size)
                    putDouble("metaIndexKb", Math.round(idxKb * 10.0) / 10.0)
                    putInt("streamCacheCount", streamCache.size)
                    putBoolean("streamWorkerWarm", YtmStreamWorker.isWorkerWarm())
                    putDouble("lastScanMs", lastScanMs.toDouble())
                    putInt("lastScanTotalFiles", lastScanTotalFiles)
                    putInt("lastScanCacheHits", lastScanCacheHits)
                    putInt("lastScanNewlyParsed", lastScanNewlyParsed)
                }
                promise.resolve(map)
            } catch (e: Exception) {
                promise.reject("PERF_STATS_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun clearPerformanceCaches(promise: Promise) {
        ioExecutor.execute {
            try {
                streamCache.clear()
                synchronized(indexLock) {
                    val f = getMetaIndexFile()
                    if (f.exists()) f.delete()
                }
                promise.resolve(true)
            } catch (_: Exception) {
                promise.resolve(false)
            }
        }
    }

    @ReactMethod
    fun getAppVersionInfo(promise: Promise) {
        try {
            val pm = reactContext.packageManager
            val pInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(
                    reactContext.packageName,
                    android.content.pm.PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(reactContext.packageName, 0)
            }
            val versionName = pInfo.versionName ?: "1.10.0"
            val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pInfo.longVersionCode.toInt()
            } else {
                @Suppress("DEPRECATION")
                pInfo.versionCode
            }
            val abis = Build.SUPPORTED_ABIS ?: emptyArray()
            val primaryAbi = abis.firstOrNull() ?: "arm64-v8a"
            val is64Bit = abis.any { it.contains("64") }
            val map = Arguments.createMap().apply {
                putString("versionName", versionName)
                putInt("versionCode", versionCode)
                putString("primaryAbi", primaryAbi)
                putBoolean("is64Bit", is64Bit)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("VERSION_INFO_ERROR", e.message, e)
        }
    }

    private fun emitUpdateProgress(pct: Int, downloadedMb: Double, totalMb: Double) {
        try {
            val map = Arguments.createMap().apply {
                putInt("progress", pct)
                putDouble("downloadedMb", Math.round(downloadedMb * 10.0) / 10.0)
                putDouble("totalMb", Math.round(totalMb * 10.0) / 10.0)
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("PotlyfyUpdateProgress", map)
        } catch (_: Exception) {}
    }

    private fun launchApkInstaller(apkFile: File): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !reactContext.packageManager.canRequestPackageInstalls()
        ) {
            val settingsIntent = Intent(
                android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${reactContext.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(settingsIntent)
            return "need_install_permission"
        }

        val apkUri = FileProvider.getUriForFile(
            reactContext,
            "${reactContext.packageName}.potlyfy.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactContext.startActivity(installIntent)
        return "installing"
    }

    @ReactMethod
    fun downloadAndInstallUpdate(apkUrl: String, fileName: String, promise: Promise) {
        ioExecutor.execute {
            try {
                val updatesDir = File(reactContext.cacheDir, "updates")
                if (!updatesDir.exists()) updatesDir.mkdirs()
                // Clean older update APKs to avoid wasting cache space
                updatesDir.listFiles()?.forEach { f ->
                    if (f.name.endsWith(".apk") || f.name.endsWith(".part")) {
                        try { f.delete() } catch (_: Exception) {}
                    }
                }
                val safeName = sanitizeFolderName(fileName.removeSuffix(".apk")) + ".apk"
                val dst = File(updatesDir, safeName)
                val tmp = File(updatesDir, "$safeName.part")

                // Follow GitHub Release asset redirects manually (cross-host https redirects)
                var currentUrl = apkUrl.trim()
                var conn: HttpURLConnection? = null
                for (hop in 0 until 8) {
                    val c = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15000
                        readTimeout = 30000
                        instanceFollowRedirects = false
                        requestMethod = "GET"
                        setRequestProperty("User-Agent", "Potlyfy-Android-Updater")
                        setRequestProperty("Accept", "application/octet-stream,*/*")
                    }
                    val code = c.responseCode
                    if (code in 300..399) {
                        val loc = c.getHeaderField("Location")
                        c.disconnect()
                        if (loc.isNullOrBlank()) throw RuntimeException("Redirecionamento inválido (HTTP $code)")
                        currentUrl = if (loc.startsWith("http")) loc else URL(URL(currentUrl), loc).toString()
                    } else {
                        conn = c
                        break
                    }
                }
                val finalConn = conn ?: throw RuntimeException("Muitos redirecionamentos ao baixar APK")
                try {
                    val code = finalConn.responseCode
                    if (code != 200) throw RuntimeException("Servidor retornou HTTP $code")
                    val totalBytes = finalConn.contentLengthLong
                    val totalMb = if (totalBytes > 0L) totalBytes / (1024.0 * 1024.0) else 0.0
                    var written = 0L
                    var lastPct = -1

                    finalConn.inputStream.use { input ->
                        FileOutputStream(tmp).use { output ->
                            val buf = ByteArray(65536)
                            var r: Int
                            while (input.read(buf).also { r = it } != -1) {
                                output.write(buf, 0, r)
                                written += r
                                if (totalBytes > 0L) {
                                    val pct = ((written * 100L) / totalBytes).toInt().coerceIn(0, 100)
                                    if (pct != lastPct) {
                                        lastPct = pct
                                        emitUpdateProgress(pct, written / (1024.0 * 1024.0), totalMb)
                                    }
                                }
                            }
                            output.flush()
                        }
                    }
                    if (!tmp.exists() || tmp.length() < 1024L * 1024L) {
                        tmp.delete()
                        throw RuntimeException("Arquivo APK incompleto ou corrompido")
                    }
                    if (dst.exists()) dst.delete()
                    if (!tmp.renameTo(dst)) {
                        tmp.copyTo(dst, overwrite = true)
                        tmp.delete()
                    }
                    emitUpdateProgress(100, dst.length() / (1024.0 * 1024.0), dst.length() / (1024.0 * 1024.0))
                } finally {
                    finalConn.disconnect()
                }

                val status = launchApkInstaller(dst)
                val out = Arguments.createMap().apply {
                    putString("status", status)
                    putString("apkPath", dst.absolutePath)
                }
                promise.resolve(out)
            } catch (e: Exception) {
                Log.e(TAG, "downloadAndInstallUpdate failed", e)
                promise.reject("UPDATE_INSTALL_ERROR", e.message ?: "Falha ao baixar atualização", e)
            }
        }
    }

    @ReactMethod
    fun installDownloadedApk(apkPath: String, promise: Promise) {
        try {
            val f = File(apkPath)
            if (!f.exists() || f.length() < 1024L * 1024L) {
                promise.reject("APK_MISSING", "Arquivo da atualização não encontrado.")
                return
            }
            val status = launchApkInstaller(f)
            val out = Arguments.createMap().apply {
                putString("status", status)
                putString("apkPath", f.absolutePath)
            }
            promise.resolve(out)
        } catch (e: Exception) {
            promise.reject("INSTALL_ERROR", e.message ?: "Falha ao abrir instalador", e)
        }
    }
}


// Single writer, rich bounded ring buffer (1200 lines / 512 KB rotated). No periodic flush.
internal object DiagnosticRing {
    private val writer = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val lines = java.util.ArrayDeque<String>()
    private var file: File? = null
    private val timeFmt = java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", java.util.Locale.US)
    // Redact ONLY real credentials/tokens/cookies without wiping the rest of the log line
    private val secretPairs = Regex(
        """(?i)(authorization|cookie|set-cookie|x-goog-visitor-id|sapisid|__secure-\w*sid|bearer|access[_-]?token|refresh[_-]?token|client[_-]?secret|api[_-]?key|signature|sig)\s*[:=]\s*("[^"]*"|[^\s;,&]+)""",
    )
    private val jwtPattern = Regex("""eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}""")

    @Synchronized fun init(context: Context) {
        if (file != null) return
        val f = File(context.noBackupFilesDir, "events.log")
        file = f
        for (part in listOf(File(f.path + ".old"), f)) {
            runCatching { part.forEachLine { remember(it) } }
        }
        add("boot", "DiagnosticRing initialized • ${Build.MANUFACTURER} ${Build.MODEL} • Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT}) • ABI ${Build.SUPPORTED_ABIS.joinToString(",")}")
    }

    private fun remember(line: String) {
        if (lines.size >= 1200) lines.removeFirst()
        lines.addLast(line)
    }

    private fun redact(raw: String): String {
        val noNewlines = raw.replace(Regex("""[\r\n\t]+"""), " ")
        val step1 = secretPairs.replace(noNewlines) { m -> "${m.groupValues[1]}=[redacted]" }
        return jwtPattern.replace(step1, "[jwt-redacted]")
    }

    @Synchronized fun add(area: String, message: String) {
        val thread = Thread.currentThread().name.take(24)
        val clean = redact(message).take(1000)
        val ts = timeFmt.format(java.util.Date())
        val line = "$ts [$thread] [$area] $clean"
        remember(line)
        val f = file ?: return
        writer.execute {
            runCatching {
                if (f.length() > 512_000L) {
                    val old = File(f.path + ".old")
                    if (old.exists()) old.delete()
                    f.renameTo(old)
                }
                f.appendText(line + "\n")
            }
        }
    }

    @Synchronized fun snapshot(): String {
        val rt = Runtime.getRuntime()
        val usedMb = (rt.totalMemory() - rt.freeMemory()) / (1024L * 1024L)
        val maxMb = rt.maxMemory() / (1024L * 1024L)
        val nativeMb = android.os.Debug.getNativeHeapAllocatedSize() / (1024L * 1024L)
        val header = buildString {
            appendLine("=== Potlyfy Diagnostic Log ===")
            appendLine("App: Potlyfy 1.10.0")
            appendLine("Device: ${Build.MANUFACTURER} ${Build.MODEL} (${Build.DEVICE})")
            appendLine("Android: ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})")
            appendLine("ABIs: ${Build.SUPPORTED_ABIS.joinToString(", ")}")
            appendLine("Heap: Java ${usedMb}/${maxMb} MB • Native ${nativeMb} MB")
            appendLine("Generated: ${timeFmt.format(java.util.Date())}")
            appendLine("Entries: ${lines.size}")
            appendLine("==============================")
        }
        return header + lines.joinToString("\n").takeLast(250_000)
    }
}
