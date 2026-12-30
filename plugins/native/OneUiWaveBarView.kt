package com.oneuimusic.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

class OneUiWaveBarView(context: Context) : View(context) {

    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density

    // Props
    private var durationSec: Double = 0.0
    private var anchorTimeSec: Double = 0.0
    private var anchorUptimeMs: Long = SystemClock.uptimeMillis()
    private var isPlaying: Boolean = false
    private var playbackSpeed: Double = 1.0
    private var volumeFrac: Float = 0.75f
    private var targetAccentR: Float = 215f
    private var targetAccentG: Float = 85f
    private var targetAccentB: Float = 55f
    private var displayAccentR: Float = 215f
    private var displayAccentG: Float = 85f
    private var displayAccentB: Float = 55f
    private var displayAccentColorInt: Int = Color.rgb(215, 85, 55)
    private var hasInitialColor: Boolean = false
    private var lightTheme: Boolean = false

    // Smooth native animation state (120fps on Android UI thread — zero JS bridge overhead!)
    private var phase: Double = 0.0
    private var lastFrameMs: Long = SystemClock.uptimeMillis()
    private var currentAmp: Float = 0.0f
    private var currentThumbRadius: Float = dp(7f)

    // Scrubbing & smooth visual damping state ("efeito amortecedor" on tap-to-seek without speeding audio!)
    private var isScrubbing: Boolean = false
    private var hasDragged: Boolean = false
    private var touchDownX: Float = 0f
    private var scrubProgress: Float = 0f
    private var displayProgress: Float = 0f
    private var hasDisplayProgress: Boolean = false
    private var lastEmittedSec: Int = -1

    // Reusable drawing objects (zero allocations in onDraw!)
    private val unplayedPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = dp(3.4f)
    }
    private val playedPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = dp(3.6f)
    }
    private val backWavePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val frontWavePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val thumbFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.WHITE
    }
    private val thumbStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(2.5f)
    }

    private val backPath = Path()
    private val frontPath = Path()
    private var shaderDirty = true
    private var lastHeight = 0

    init {
        setWillNotDraw(false)
        isClickable = true
        isFocusable = true
    }

    fun setDurationSec(v: Double) {
        durationSec = max(0.0, v)
        postInvalidateOnAnimation()
    }

    fun setCurrentTimeSec(v: Double) {
        if (!isScrubbing) {
            anchorTimeSec = max(0.0, v)
            anchorUptimeMs = SystemClock.uptimeMillis()
            postInvalidateOnAnimation()
        }
    }

    fun setIsPlaying(playing: Boolean) {
        if (isPlaying != playing) {
            if (!playing) {
                anchorTimeSec = computeInterpolatedTime(SystemClock.uptimeMillis())
                anchorUptimeMs = SystemClock.uptimeMillis()
            } else {
                anchorUptimeMs = SystemClock.uptimeMillis()
                lastFrameMs = SystemClock.uptimeMillis()
            }
            isPlaying = playing
            postInvalidateOnAnimation()
        }
    }

    fun setPlaybackSpeed(speed: Double) {
        if (abs(playbackSpeed - speed) > 0.01) {
            anchorTimeSec = computeInterpolatedTime(SystemClock.uptimeMillis())
            anchorUptimeMs = SystemClock.uptimeMillis()
            playbackSpeed = max(0.25, speed)
        }
    }

    fun setVolumeFrac(vol: Double) {
        volumeFrac = vol.toFloat().coerceIn(0f, 1f)
        postInvalidateOnAnimation()
    }

    fun setAccentHex(hex: String?) {
        if (!hex.isNullOrBlank()) {
            try {
                val parsed = Color.parseColor(hex)
                targetAccentR = Color.red(parsed).toFloat()
                targetAccentG = Color.green(parsed).toFloat()
                targetAccentB = Color.blue(parsed).toFloat()
                if (!hasInitialColor) {
                    displayAccentR = targetAccentR
                    displayAccentG = targetAccentG
                    displayAccentB = targetAccentB
                    displayAccentColorInt = parsed
                    hasInitialColor = true
                }
                lastFrameMs = SystemClock.uptimeMillis()
                shaderDirty = true
                postInvalidateOnAnimation()
            } catch (_: Exception) {}
        }
    }

    private fun isColorTransitioning(): Boolean {
        return abs(displayAccentR - targetAccentR) > 0.4f ||
            abs(displayAccentG - targetAccentG) > 0.4f ||
            abs(displayAccentB - targetAccentB) > 0.4f
    }

    fun setLightTheme(light: Boolean) {
        lightTheme = light
        postInvalidateOnAnimation()
    }

    private fun computeInterpolatedTime(nowMs: Long): Double {
        if (durationSec <= 0.0) return 0.0
        if (!isPlaying) return anchorTimeSec.coerceIn(0.0, durationSec)
        val elapsedSec = ((nowMs - anchorUptimeMs).coerceAtLeast(0L) / 1000.0) * playbackSpeed
        return (anchorTimeSec + elapsedSec).coerceIn(0.0, durationSec)
    }

    private fun emitJsEvent(eventName: String, seconds: Double, scrubbing: Boolean) {
        val rc = context as? ReactContext ?: return
        try {
            val map = Arguments.createMap().apply {
                putDouble("seconds", seconds)
                putBoolean("scrubbing", scrubbing)
            }
            rc.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, map)
        } catch (_: Exception) {}
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val padX = dp(12f)
        val usableW = max(1f, width - padX * 2f)
        val pct = ((event.x - padX) / usableW).coerceIn(0f, 1f)

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                parent?.requestDisallowInterceptTouchEvent(true)
                isScrubbing = true
                hasDragged = false
                touchDownX = event.x
                scrubProgress = pct
                lastFrameMs = SystemClock.uptimeMillis()
                val sec = pct * durationSec
                val intSec = sec.toInt()
                lastEmittedSec = intSec
                emitJsEvent("OneUiWaveScrub", sec, true)
                postInvalidateOnAnimation()
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                parent?.requestDisallowInterceptTouchEvent(true)
                if (abs(event.x - touchDownX) > dp(6f)) {
                    hasDragged = true
                }
                scrubProgress = pct
                val sec = pct * durationSec
                val intSec = sec.toInt()
                if (intSec != lastEmittedSec) {
                    lastEmittedSec = intSec
                    emitJsEvent("OneUiWaveScrub", sec, true)
                }
                postInvalidateOnAnimation()
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                parent?.requestDisallowInterceptTouchEvent(false)
                scrubProgress = pct
                isScrubbing = false
                val targetSec = pct * durationSec
                anchorTimeSec = targetSec
                anchorUptimeMs = SystemClock.uptimeMillis()
                lastEmittedSec = targetSec.toInt()
                // Audio seeks immediately to targetSec, while displayProgress smoothly glides there (damped!)
                emitJsEvent("OneUiWaveSeek", targetSec, false)
                postInvalidateOnAnimation()
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    private fun updateShaders(baseY: Float) {
        val r = Color.red(displayAccentColorInt)
        val g = Color.green(displayAccentColorInt)
        val b = Color.blue(displayAccentColorInt)
        val topY = max(0f, baseY - dp(26f))

        backWavePaint.shader = LinearGradient(
            0f, topY, 0f, baseY,
            Color.argb(225, r, g, b),
            Color.argb(42, r, g, b),
            Shader.TileMode.CLAMP
        )
        frontWavePaint.shader = LinearGradient(
            0f, topY + dp(4f), 0f, baseY,
            Color.argb(185, 255, 255, 255),
            Color.argb(88, r, g, b),
            Shader.TileMode.CLAMP
        )
        shaderDirty = false
    }

    private fun buildSmoothWave(
        path: Path,
        padX: Float,
        playX: Float,
        usableW: Float,
        baseY: Float,
        ampScale: Float,
        speedMult: Double,
        phaseOffset: Double,
        maxAmpPx: Float,
        freq: Double
    ) {
        path.reset()
        val span = playX - padX
        if (span <= dp(3f) || ampScale <= 0.01f) return

        val steps = 36
        path.moveTo(padX, baseY)
        var prevX = padX
        var prevY = baseY

        for (i in 1..steps) {
            val t = i.toDouble() / steps.toDouble()
            val x = padX + (t * span).toFloat()
            val uGlobal = (x - padX) / usableW
            val env = sin(t * PI)
            val waveA = sin(uGlobal * PI * freq + phase * speedMult + phaseOffset)
            val waveB = sin(uGlobal * PI * (freq * 0.56) - phase * (speedMult * 0.68) + phaseOffset * 1.35)
            val hNorm = max(0.0, 0.56 + 0.34 * waveA + 0.24 * waveB)
            val y = baseY - (hNorm * env * maxAmpPx * ampScale).toFloat()

            val midX = (prevX + x) * 0.5f
            val midY = (prevY + y) * 0.5f
            path.quadTo(prevX, prevY, midX, midY)
            prevX = x
            prevY = y
        }
        path.lineTo(playX, baseY)
        path.close()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val now = SystemClock.uptimeMillis()
        val dtSec = ((now - lastFrameMs).coerceIn(1L, 50L)) / 1000.0
        lastFrameMs = now

        val padX = dp(12f)
        val usableW = max(1f, w - padX * 2f)
        val baseY = h - dp(12f)

        // Slowly melt wave & thumb accent color at 120fps (~1.35s floating-point exponential smoothing)
        val colorTransitioning = isColorTransitioning()
        if (colorTransitioning) {
            val alpha = (1.0 - exp(-dtSec * 2.35)).toFloat().coerceIn(0.005f, 1f)
            displayAccentR += (targetAccentR - displayAccentR) * alpha
            displayAccentG += (targetAccentG - displayAccentG) * alpha
            displayAccentB += (targetAccentB - displayAccentB) * alpha
            displayAccentColorInt = Color.rgb(
                displayAccentR.toInt().coerceIn(0, 255),
                displayAccentG.toInt().coerceIn(0, 255),
                displayAccentB.toInt().coerceIn(0, 255)
            )
            shaderDirty = true
        } else {
            displayAccentR = targetAccentR
            displayAccentG = targetAccentG
            displayAccentB = targetAccentB
            displayAccentColorInt = Color.rgb(
                targetAccentR.toInt().coerceIn(0, 255),
                targetAccentG.toInt().coerceIn(0, 255),
                targetAccentB.toInt().coerceIn(0, 255)
            )
        }

        if (shaderDirty || lastHeight != height) {
            lastHeight = height
            updateShaders(baseY)
        }

        // Smooth amplitude lerp (volume-reactive + settles gently on pause)
        val targetAmp = if (isPlaying) {
            if (volumeFrac <= 0.01f) 0f else (0.18f + volumeFrac * 1.15f)
        } else {
            if (volumeFrac <= 0.01f) 0f else 0.16f
        }
        currentAmp += (targetAmp - currentAmp) * min(1f, (dtSec * 10.0).toFloat())

        val targetThumb = if (isScrubbing) dp(9.5f) else dp(6.8f)
        currentThumbRadius += (targetThumb - currentThumbRadius) * min(1f, (dtSec * 16.0).toFloat())

        if (isPlaying) {
            phase = (phase + dtSec * 2.6) % (PI * 40.0)
        }

        val targetProg = if (isScrubbing) {
            scrubProgress
        } else if (durationSec > 0.0) {
            (computeInterpolatedTime(now) / durationSec).toFloat().coerceIn(0f, 1f)
        } else {
            0f
        }

        if (!hasDisplayProgress) {
            displayProgress = targetProg
            hasDisplayProgress = true
        } else {
            val diff = targetProg - displayProgress
            if (isScrubbing && hasDragged) {
                // Crisp near-1:1 tracking while actively dragging
                val k = (1.0 - exp(-dtSec * 34.0)).toFloat().coerceIn(0.15f, 1f)
                displayProgress += diff * k
            } else if (abs(diff) > 0.0012f) {
                // Smooth damped glide ("efeito amortecedor") when tapping to seek or settling!
                val k = (1.0 - exp(-dtSec * 12.5)).toFloat().coerceIn(0.04f, 1f)
                displayProgress += diff * k
            } else {
                displayProgress = targetProg
            }
        }
        val prog = displayProgress.coerceIn(0f, 1f)
        val progSettling = abs(targetProg - displayProgress) > 0.0012f

        val playX = padX + prog * usableW

        // Update timestamp text once per second while playing (1 bridge call/sec instead of 120!)
        if (!isScrubbing && isPlaying && durationSec > 0.0) {
            val sec = computeInterpolatedTime(now)
            val intSec = sec.toInt()
            if (intSec != lastEmittedSec) {
                lastEmittedSec = intSec
                emitJsEvent("OneUiWaveScrub", sec, false)
            }
        }

        // 1. Unplayed baseline
        unplayedPaint.color = if (lightTheme) {
            Color.argb(42, 20, 19, 24)
        } else {
            Color.argb(54, 255, 255, 255)
        }
        canvas.drawLine(padX, baseY, w - padX, baseY, unplayedPaint)

        // 2. Smooth layered One UI liquid waves
        if (currentAmp > 0.01f && playX > padX + dp(3f)) {
            buildSmoothWave(backPath, padX, playX, usableW, baseY, currentAmp, 0.85, 0.4, dp(22f), 4.2)
            buildSmoothWave(frontPath, padX, playX, usableW, baseY, currentAmp, 1.25, 2.1, dp(15f), 5.4)
            canvas.drawPath(backPath, backWavePaint)
            canvas.drawPath(frontPath, frontWavePaint)
        }

        // 3. Played baseline
        playedPaint.color = displayAccentColorInt
        canvas.drawLine(padX, baseY, playX, baseY, playedPaint)

        // 4. Crisp thumb circle
        thumbStrokePaint.color = displayAccentColorInt
        canvas.drawCircle(playX, baseY, currentThumbRadius, thumbFillPaint)
        canvas.drawCircle(playX, baseY, currentThumbRadius, thumbStrokePaint)

        // Keep running at native 60/120Hz display refresh rate only while visible & active or settling
        val stillSettling = progSettling || colorTransitioning || abs(targetAmp - currentAmp) > 0.005f || abs(targetThumb - currentThumbRadius) > 0.1f
        if (isAttachedToWindow && isShown && (isPlaying || isScrubbing || stillSettling)) {
            postInvalidateOnAnimation()
        }
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (visibility == VISIBLE && isAttachedToWindow && (isPlaying || isScrubbing)) {
            lastFrameMs = SystemClock.uptimeMillis()
            postInvalidateOnAnimation()
        }
    }
}
