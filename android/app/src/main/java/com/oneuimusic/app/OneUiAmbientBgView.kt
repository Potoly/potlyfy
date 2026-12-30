package com.oneuimusic.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.os.SystemClock
import android.view.View
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

/**
 * True 120fps GPU-accelerated native One UI ambient background view.
 * Smoothly melts RGB colors in floating-point space directly on Android's UI Choreographer:
 * - Zero bitmap blur stalls (no Fresco blurRadius overhead)
 * - Zero JS-thread bridge frames
 * - Zero layer snapping/popping even on rapid track skipping
 * - Dithered multi-stop vertical + radial ambient glow with zero visible banding
 */
class OneUiAmbientBgView(context: Context) : View(context) {

    // Target colors (floating-point 0..255 for silky sub-step precision)
    private var targetTopR = 210f
    private var targetTopG = 215f
    private var targetTopB = 225f

    private var targetAccentR = 215f
    private var targetAccentG = 85f
    private var targetAccentB = 55f

    private var targetIntensity = 0.72f
    private var lightTheme = false

    // Current interpolated colors
    private var curTopR = 210f
    private var curTopG = 215f
    private var curTopB = 225f

    private var curAccentR = 215f
    private var curAccentG = 85f
    private var curAccentB = 55f

    private var curIntensity = 0.72f
    private var hasInitialColor = false

    private var lastFrameMs = SystemClock.uptimeMillis()
    private var lastW = 0
    private var lastH = 0
    private var shaderDirty = true

    private val basePaint = Paint(Paint.DITHER_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val verticalBloomPaint = Paint(Paint.DITHER_FLAG or Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val radialGlowPaint = Paint(Paint.DITHER_FLAG or Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val secondaryGlowPaint = Paint(Paint.DITHER_FLAG or Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    init {
        setWillNotDraw(false)
        isClickable = false
        isFocusable = false
    }

    fun setMirrorColorHex(hex: String?) {
        if (hex.isNullOrBlank()) return
        try {
            val c = Color.parseColor(hex)
            targetTopR = Color.red(c).toFloat()
            targetTopG = Color.green(c).toFloat()
            targetTopB = Color.blue(c).toFloat()
            if (!hasInitialColor) {
                curTopR = targetTopR
                curTopG = targetTopG
                curTopB = targetTopB
                hasInitialColor = true
            }
            lastFrameMs = SystemClock.uptimeMillis()
            shaderDirty = true
            postInvalidateOnAnimation()
        } catch (_: Exception) {}
    }

    fun setAccentColorHex(hex: String?) {
        if (hex.isNullOrBlank()) return
        try {
            val c = Color.parseColor(hex)
            targetAccentR = Color.red(c).toFloat()
            targetAccentG = Color.green(c).toFloat()
            targetAccentB = Color.blue(c).toFloat()
            if (!hasInitialColor) {
                curAccentR = targetAccentR
                curAccentG = targetAccentG
                curAccentB = targetAccentB
            }
            lastFrameMs = SystemClock.uptimeMillis()
            shaderDirty = true
            postInvalidateOnAnimation()
        } catch (_: Exception) {}
    }

    fun setIntensityValue(v: Double) {
        val clamped = v.toFloat().coerceIn(0f, 0.90f)
        targetIntensity = clamped
        if (!hasInitialColor) {
            curIntensity = clamped
        }
        lastFrameMs = SystemClock.uptimeMillis()
        shaderDirty = true
        postInvalidateOnAnimation()
    }

    fun setLightThemeValue(light: Boolean) {
        if (lightTheme != light) {
            lightTheme = light
            shaderDirty = true
            postInvalidateOnAnimation()
        }
    }

    private fun isTransitioning(): Boolean {
        return abs(curTopR - targetTopR) > 0.35f ||
            abs(curTopG - targetTopG) > 0.35f ||
            abs(curTopB - targetTopB) > 0.35f ||
            abs(curAccentR - targetAccentR) > 0.35f ||
            abs(curAccentG - targetAccentG) > 0.35f ||
            abs(curAccentB - targetAccentB) > 0.35f ||
            abs(curIntensity - targetIntensity) > 0.004f
    }

    private fun rebuildShaders(w: Float, h: Float) {
        val tr = curTopR.toInt().coerceIn(0, 255)
        val tg = curTopG.toInt().coerceIn(0, 255)
        val tb = curTopB.toInt().coerceIn(0, 255)

        val ar = curAccentR.toInt().coerceIn(0, 255)
        val ag = curAccentG.toInt().coerceIn(0, 255)
        val ab = curAccentB.toInt().coerceIn(0, 255)

        // Blend mirror + accent so the backdrop carries rich cover tone without harsh neon
        val br = if (lightTheme) ar else ((tr * 0.62f + ar * 0.38f).toInt().coerceIn(0, 255))
        val bg = if (lightTheme) ag else ((tg * 0.62f + ag * 0.38f).toInt().coerceIn(0, 255))
        val bb = if (lightTheme) ab else ((tb * 0.62f + ab * 0.38f).toInt().coerceIn(0, 255))

        val inten = curIntensity.coerceIn(0f, 0.90f)

        basePaint.color = if (lightTheme) Color.rgb(243, 244, 247) else Color.rgb(11, 11, 14)

        // 1. Primary top-to-bottom Gaussian-like ambient wash (zero hard stop!)
        val topAlpha = if (lightTheme) inten * 0.34f else inten * 0.64f
        val vColors = intArrayOf(
            Color.argb((topAlpha * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb((topAlpha * 0.80f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb((topAlpha * 0.52f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb((topAlpha * 0.28f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb((topAlpha * 0.11f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb((topAlpha * 0.03f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb(0, br, bg, bb)
        )
        val vStops = floatArrayOf(0f, 0.16f, 0.34f, 0.52f, 0.70f, 0.86f, 1.0f)
        verticalBloomPaint.shader = LinearGradient(
            0f, 0f, 0f, h * 0.92f,
            vColors, vStops, Shader.TileMode.CLAMP
        )

        // 2. Soft centered radial ambient bloom behind the artwork area (YouTube Ambient feel)
        val radAlpha = if (lightTheme) inten * 0.24f else inten * 0.42f
        val radRadius = max(w * 0.92f, h * 0.46f)
        val rColors = intArrayOf(
            Color.argb((radAlpha * 255f).toInt().coerceIn(0, 255), ar, ag, ab),
            Color.argb((radAlpha * 0.62f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb((radAlpha * 0.24f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb((radAlpha * 0.06f * 255f).toInt().coerceIn(0, 255), br, bg, bb),
            Color.argb(0, br, bg, bb)
        )
        val rStops = floatArrayOf(0f, 0.32f, 0.62f, 0.84f, 1.0f)
        radialGlowPaint.shader = RadialGradient(
            w * 0.50f, h * 0.27f, radRadius,
            rColors, rStops, Shader.TileMode.CLAMP
        )

        // 3. Subtle upper-corner secondary atmospheric light for depth
        val secAlpha = if (lightTheme) inten * 0.14f else inten * 0.22f
        val secRadius = max(w * 0.78f, h * 0.36f)
        val sColors = intArrayOf(
            Color.argb((secAlpha * 255f).toInt().coerceIn(0, 255), tr, tg, tb),
            Color.argb((secAlpha * 0.35f * 255f).toInt().coerceIn(0, 255), tr, tg, tb),
            Color.argb(0, tr, tg, tb)
        )
        val sStops = floatArrayOf(0f, 0.50f, 1.0f)
        secondaryGlowPaint.shader = RadialGradient(
            w * 0.18f, h * 0.10f, secRadius,
            sColors, sStops, Shader.TileMode.CLAMP
        )

        shaderDirty = false
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val now = SystemClock.uptimeMillis()
        val dtSec = ((now - lastFrameMs).coerceIn(1L, 48L)) / 1000.0
        lastFrameMs = now

        val transitioning = isTransitioning()
        if (transitioning) {
            // Frame-rate independent exponential smoothing (~1.35s smooth organic melt at 60/120fps)
            val alpha = (1.0 - exp(-dtSec * 2.35)).toFloat().coerceIn(0.005f, 1f)
            curTopR += (targetTopR - curTopR) * alpha
            curTopG += (targetTopG - curTopG) * alpha
            curTopB += (targetTopB - curTopB) * alpha
            curAccentR += (targetAccentR - curAccentR) * alpha
            curAccentG += (targetAccentG - curAccentG) * alpha
            curAccentB += (targetAccentB - curAccentB) * alpha
            curIntensity += (targetIntensity - curIntensity) * min(1f, (dtSec * 4.0).toFloat())
            shaderDirty = true
        } else {
            curTopR = targetTopR
            curTopG = targetTopG
            curTopB = targetTopB
            curAccentR = targetAccentR
            curAccentG = targetAccentG
            curAccentB = targetAccentB
            curIntensity = targetIntensity
        }

        if (shaderDirty || lastW != width || lastH != height) {
            lastW = width
            lastH = height
            rebuildShaders(w, h)
        }

        canvas.drawRect(0f, 0f, w, h, basePaint)
        if (curIntensity > 0.005f) {
            canvas.drawRect(0f, 0f, w, h, verticalBloomPaint)
            canvas.drawRect(0f, 0f, w, h, radialGlowPaint)
            canvas.drawRect(0f, 0f, w, h, secondaryGlowPaint)
        }

        if (transitioning && isAttachedToWindow && isShown) {
            postInvalidateOnAnimation()
        }
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (visibility == VISIBLE && isAttachedToWindow && isTransitioning()) {
            lastFrameMs = SystemClock.uptimeMillis()
            postInvalidateOnAnimation()
        }
    }
}
