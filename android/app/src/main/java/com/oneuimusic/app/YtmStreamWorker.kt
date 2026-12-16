package com.oneuimusic.app

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Resident pre-warmed Python yt-dlp worker using the exact libpython.so + libqjs.so + yt-dlp zip
 * already bundled by youtubedl-android (zero extra APK size!).
 *
 * Uses two warm YoutubeDL instances inside the SAME resident Python process:
 *  1) ydl_fast: lightweight android_vr/tv/mweb clients skipping HTML webpage fetch (~1.5-3.5s!)
 *  2) ydl_full: full yt-dlp with QuickJS n-challenge solver inside the same warm process (no 2nd Python boot!)
 */
object YtmStreamWorker {
    private const val TAG = "YtmStreamWorker"
    private const val SCRIPT_NAME = "potlyfy_stream_worker_v2.py"

    private val workerLock = Any()
    private val readExecutor = Executors.newSingleThreadExecutor()
    private val warmExecutor = Executors.newSingleThreadExecutor()

    @Volatile
    private var process: Process? = null
    @Volatile
    private var stdinWriter: BufferedWriter? = null
    @Volatile
    private var stdoutReader: BufferedReader? = null
    @Volatile
    private var isReady: Boolean = false
    @Volatile
    private var isWarming: Boolean = false

    private val WORKER_SCRIPT = """
import sys
import json
import time

ytdlp_zip = sys.argv[1]
cache_dir = sys.argv[2]
qjs_path = sys.argv[3] if len(sys.argv) > 3 else ""

if ytdlp_zip not in sys.path:
    sys.path.insert(0, ytdlp_zip)

import yt_dlp

base_opts = {
    "format": "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio/best",
    "noplaylist": True,
    "quiet": True,
    "no_warnings": True,
    "nocheckcertificate": True,
    "cachedir": cache_dir,
    "source_address": "0.0.0.0",
    "skip_download": True,
    "socket_timeout": 8,
    "retries": 1,
}
if qjs_path:
    base_opts["js_runtimes"] = {"quickjs": {"path": qjs_path}}

# Fast client tier: tries lightweight clients & skips 1MB HTML webpage fetch (~1.5-3.5s)
fast_opts = dict(base_opts)
fast_opts["extractor_args"] = {
    "youtube": {
        "player_client": ["android_vr", "tv", "mweb"],
        "player_skip": ["webpage", "configs"],
    }
}

ydl_fast = yt_dlp.YoutubeDL(fast_opts)
ydl_full = yt_dlp.YoutubeDL(base_opts)

def extract_url(ydl_obj, watch_url):
    info = ydl_obj.extract_info(watch_url, download=False)
    if not isinstance(info, dict):
        return ""
    url = str(info.get("url") or "")
    if url.startswith("http"):
        return url
    fmts = info.get("requested_formats") or info.get("formats") or []
    for f in reversed(fmts):
        u = str(f.get("url") or "")
        if u.startswith("http"):
            return u
    return ""

sys.stdout.write(json.dumps({"ready": True}) + "\n")
sys.stdout.flush()

while True:
    raw_line = sys.stdin.readline()
    if not raw_line:
        break
    line = raw_line.strip()
    if not line:
        continue
    if line == "__EXIT__":
        break
    t0 = time.monotonic()
    vid = ""
    tier = "fast"
    last_err = ""
    url = ""
    try:
        req = json.loads(line)
        vid = str(req.get("id", "")).strip()
        if not vid:
            raise ValueError("empty id")
        watch_url = f"https://music.youtube.com/watch?v={vid}"
        try:
            url = extract_url(ydl_fast, watch_url)
        except Exception as e1:
            last_err = str(e1)[:140]
            url = ""
        if not url.startswith("http"):
            tier = "full"
            url = extract_url(ydl_full, watch_url)
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        if url.startswith("http"):
            sys.stdout.write(json.dumps({"id": vid, "ok": True, "url": url, "ms": elapsed_ms, "tier": tier}) + "\n")
        else:
            sys.stdout.write(json.dumps({"id": vid, "ok": False, "err": last_err or "empty_url", "ms": elapsed_ms}) + "\n")
    except Exception as e:
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        sys.stdout.write(json.dumps({"id": vid, "ok": False, "err": str(e)[:180], "ms": elapsed_ms}) + "\n")
    sys.stdout.flush()
""".trimIndent()

    fun isWorkerWarm(): Boolean = isReady && process?.isAlive == true

    fun warmUpAsync(appContext: Context) {
        if (isWorkerWarm() || isWarming) return
        isWarming = true
        warmExecutor.execute {
            try {
                synchronized(workerLock) {
                    if (!isWorkerWarm()) {
                        startProcessLocked(appContext.applicationContext)
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "warmUpAsync failed: ${e.message}")
            } finally {
                isWarming = false
            }
        }
    }

    fun restartAsync(appContext: Context) {
        warmExecutor.execute {
            synchronized(workerLock) {
                destroyProcessLocked()
            }
            warmUpAsync(appContext)
        }
    }

    fun shutdown() {
        synchronized(workerLock) {
            destroyProcessLocked()
        }
    }

    /**
     * Resolves an audio stream URL via the hot resident Python yt-dlp worker.
     * Returns (url, elapsedMs) on success, or null if worker unavailable/timed out.
     */
    fun resolve(appContext: Context, videoId: String, timeoutMs: Long = 18000L): Pair<String, Long>? {
        val cleanId = videoId.trim()
        if (cleanId.isBlank()) return null

        synchronized(workerLock) {
            if (!isWorkerWarm()) {
                val started = startProcessLocked(appContext.applicationContext)
                if (!started) return null
            }

            val writer = stdinWriter ?: return null
            val reader = stdoutReader ?: return null
            val t0 = System.currentTimeMillis()

            return try {
                val payload = JSONObject().put("id", cleanId).toString()
                writer.write(payload)
                writer.newLine()
                writer.flush()

                val fut = readExecutor.submit(Callable<String?> {
                    var result: String? = null
                    while (true) {
                        val line = reader.readLine() ?: break
                        val trimmed = line.trim()
                        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
                            result = trimmed
                            break
                        }
                    }
                    result
                })

                val respLine = try {
                    fut.get(timeoutMs, TimeUnit.MILLISECONDS)
                } catch (te: Exception) {
                    fut.cancel(true)
                    Log.w(TAG, "Worker timeout/error on $cleanId (${timeoutMs}ms), resetting worker")
                    destroyProcessLocked()
                    return null
                }

                if (respLine.isNullOrBlank()) {
                    Log.w(TAG, "Worker EOF on $cleanId, resetting worker")
                    destroyProcessLocked()
                    return null
                }

                val obj = JSONObject(respLine)
                val ok = obj.optBoolean("ok", false)
                val url = obj.optString("url", "")
                val elapsed = System.currentTimeMillis() - t0
                if (ok && url.startsWith("http")) {
                    Log.d(TAG, "HOT worker [${obj.optString("tier", "?")}] resolved $cleanId in ${elapsed}ms (py=${obj.optInt("ms")}ms)")
                    url to elapsed
                } else {
                    Log.w(TAG, "Worker returned non-ok for $cleanId: ${obj.optString("err")}")
                    null
                }
            } catch (e: Exception) {
                Log.w(TAG, "Worker resolve exception ($cleanId): ${e.message}")
                destroyProcessLocked()
                null
            }
        }
    }

    private fun startProcessLocked(appContext: Context): Boolean {
        destroyProcessLocked()
        val t0 = System.currentTimeMillis()
        try {
            val baseDir = File(appContext.noBackupFilesDir, "youtubedl-android")
            val packagesDir = File(baseDir, "packages")
            val binDir = File(appContext.applicationInfo.nativeLibraryDir)
            val pythonPath = File(binDir, "libpython.so")
            val quickJsPath = File(binDir, "libqjs.so")
            val pythonDir = File(packagesDir, "python")
            val ffmpegDir = File(packagesDir, "ffmpeg")
            val aria2cDir = File(packagesDir, "aria2c")
            val ytdlpPath = File(File(baseDir, "yt-dlp"), "yt-dlp")

            if (!pythonPath.exists() || !ytdlpPath.exists() || !pythonDir.exists()) {
                Log.w(TAG, "Bundled python/yt-dlp not extracted yet (py=${pythonPath.exists()}, ytdlp=${ytdlpPath.exists()})")
                return false
            }

            val scriptFile = File(appContext.cacheDir, SCRIPT_NAME)
            if (!scriptFile.exists() || scriptFile.readText() != WORKER_SCRIPT) {
                scriptFile.writeText(WORKER_SCRIPT)
            }
            val ytdlpCacheDir = File(appContext.cacheDir, "ytdlp_cache").apply { if (!exists()) mkdirs() }

            val cmd = listOf(
                pythonPath.absolutePath,
                "-u",
                scriptFile.absolutePath,
                ytdlpPath.absolutePath,
                ytdlpCacheDir.absolutePath,
                if (quickJsPath.exists()) quickJsPath.absolutePath else ""
            )

            val pb = ProcessBuilder(cmd)
            pb.redirectErrorStream(false)
            val env = pb.environment()
            env["LD_LIBRARY_PATH"] = "${pythonDir.absolutePath}/usr/lib:${ffmpegDir.absolutePath}/usr/lib:${aria2cDir.absolutePath}/usr/lib"
            env["SSL_CERT_FILE"] = "${pythonDir.absolutePath}/usr/etc/tls/cert.pem"
            env["PYTHONHOME"] = "${pythonDir.absolutePath}/usr"
            env["HOME"] = "${pythonDir.absolutePath}/usr"
            env["TMPDIR"] = appContext.cacheDir.absolutePath

            val proc = pb.start()
            val outReader = BufferedReader(InputStreamReader(proc.inputStream, Charsets.UTF_8))
            val inWriter = BufferedWriter(OutputStreamWriter(proc.outputStream, Charsets.UTF_8))

            // Drain stderr and log errors so we can always diagnose any Python issue immediately
            Thread({
                try {
                    BufferedReader(InputStreamReader(proc.errorStream, Charsets.UTF_8)).use { err ->
                        var line: String?
                        while (err.readLine().also { line = it } != null) {
                            val l = line?.trim().orEmpty()
                            if (l.isNotEmpty() && (l.contains("ERROR", true) || l.contains("Traceback", true))) {
                                Log.w(TAG, "py-stderr: ${l.take(200)}")
                            }
                        }
                    }
                } catch (_: Exception) {}
            }, "PotlyfyWorkerStderr").apply { isDaemon = true }.start()

            // Wait up to 16s for initial Python + yt_dlp import handshake
            val readyFut = readExecutor.submit(Callable<Boolean> {
                var ready = false
                while (true) {
                    val line = outReader.readLine() ?: break
                    val trimmed = line.trim()
                    if (trimmed.contains("\"ready\"") && trimmed.contains("true")) {
                        ready = true
                        break
                    }
                }
                ready
            })

            val ok = try {
                readyFut.get(16000L, TimeUnit.MILLISECONDS)
            } catch (e: Exception) {
                readyFut.cancel(true)
                false
            }

            if (!ok) {
                Log.w(TAG, "Worker handshake failed/timed out after ${System.currentTimeMillis() - t0}ms")
                try { proc.destroyForcibly() } catch (_: Exception) {}
                return false
            }

            process = proc
            stdinWriter = inWriter
            stdoutReader = outReader
            isReady = true
            Log.d(TAG, "Resident YtmStreamWorker v2 READY in ${System.currentTimeMillis() - t0}ms")
            return true
        } catch (e: Exception) {
            Log.w(TAG, "startProcessLocked failed: ${e.message}")
            destroyProcessLocked()
            return false
        }
    }

    private fun destroyProcessLocked() {
        isReady = false
        try { stdinWriter?.close() } catch (_: Exception) {}
        try { stdoutReader?.close() } catch (_: Exception) {}
        try { process?.destroyForcibly() } catch (_: Exception) {}
        stdinWriter = null
        stdoutReader = null
        process = null
    }
}
