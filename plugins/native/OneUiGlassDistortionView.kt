package com.oneuimusic.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import java.lang.ref.WeakReference

/**
 * 120Hz Hardware RenderNode + AGSL iOS Liquid Glass optical refraction view (Android 13+ / API 33+).
 * Captures the live screen backdrop (ExpoBlurTargetView) at 1:1 full resolution directly into a GPU RenderNode,
 * applies optional crisp glass softening chained with real curved-edge lens refraction + RGB prismatic dispersion
 * (matching the liquid_glass_demo curve with ZERO artificial white rim/border).
 */
class OneUiGlassDistortionView(context: Context) : View(context) {

    private var distortionEnabled = false
    private var cornerRadiusDp = 40f
    private var strength = 1.0f
    private var blurAmount = 6f

    private var cachedTargetRef: WeakReference<View>? = null
    private var preDrawAttachedTo: WeakReference<ViewTreeObserver>? = null
    private var isRecording = false
    private var effectDirty = true

    private val clipPath = Path()
    private val clipRect = RectF()
    private val selfLoc = IntArray(2)
    private val targetLoc = IntArray(2)

    private val backdropNode: RenderNode? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            RenderNode("PotlyfyLiquidGlass")
        } else {
            null
        }

    private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
        if (distortionEnabled && isAttachedToWindow && visibility == VISIBLE && width > 0 && height > 0) {
            invalidate()
        }
        true
    }

    init {
        setWillNotDraw(false)
    }

    fun setDistortionEnabled(enabled: Boolean) {
        if (distortionEnabled == enabled) return
        distortionEnabled = enabled
        effectDirty = true
        if (enabled) {
            attachPreDrawListener()
        } else {
            detachPreDrawListener()
            clearBackdropNode()
        }
        invalidate()
    }

    fun setCornerRadiusDp(dp: Float) {
        val next = dp.coerceIn(0f, 80f)
        if (cornerRadiusDp == next) return
        cornerRadiusDp = next
        effectDirty = true
        updateClipPath()
        if (distortionEnabled) invalidate()
    }

    fun setStrength(value: Float) {
        val next = value.coerceIn(0f, 1.5f)
        if (strength == next) return
        strength = next
        effectDirty = true
        if (distortionEnabled) invalidate()
    }

    fun setBlurAmount(value: Float) {
        val next = value.coerceIn(0f, 55f)
        if (blurAmount == next) return
        blurAmount = next
        effectDirty = true
        if (distortionEnabled) invalidate()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        cachedTargetRef = null
        effectDirty = true
        if (distortionEnabled) {
            attachPreDrawListener()
            invalidate()
        }
    }

    override fun onDetachedFromWindow() {
        detachPreDrawListener()
        clearBackdropNode()
        cachedTargetRef = null
        super.onDetachedFromWindow()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        effectDirty = true
        updateClipPath()
        if (distortionEnabled && w > 0 && h > 0) {
            invalidate()
        }
    }

    private fun updateClipPath() {
        if (width <= 0 || height <= 0) return
        val radiusPx = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            cornerRadiusDp,
            resources.displayMetrics
        ).coerceAtMost(minOf(width, height) * 0.5f)
        clipRect.set(0f, 0f, width.toFloat(), height.toFloat())
        clipPath.reset()
        clipPath.addRoundRect(clipRect, radiusPx, radiusPx, Path.Direction.CW)
    }

    private fun attachPreDrawListener() {
        if (!isAttachedToWindow) return
        detachPreDrawListener()
        val vto = viewTreeObserver
        if (vto.isAlive) {
            vto.addOnPreDrawListener(preDrawListener)
            preDrawAttachedTo = WeakReference(vto)
        }
    }

    private fun detachPreDrawListener() {
        val vto = preDrawAttachedTo?.get()
        if (vto != null && vto.isAlive) {
            try {
                vto.removeOnPreDrawListener(preDrawListener)
            } catch (_: Throwable) {}
        }
        preDrawAttachedTo = null
    }

    private fun clearBackdropNode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                backdropNode?.setRenderEffect(null)
                backdropNode?.discardDisplayList()
            } catch (_: Throwable) {}
        }
    }

    private fun resolveTargetView(): View? {
        val existing = cachedTargetRef?.get()
        if (existing != null && existing.isAttachedToWindow) return existing
        val root = rootView ?: return null
        val found = findBlurTargetRecursive(root)
        if (found != null) {
            cachedTargetRef = WeakReference(found)
        }
        return found
    }

    private fun findBlurTargetRecursive(node: View): View? {
        val name = node.javaClass.name
        if (name == "expo.modules.blur.ExpoBlurTargetView" || name == "eightbitlab.com.blurview.BlurTarget") {
            return node
        }
        if (node is ViewGroup) {
            for (i in 0 until node.childCount) {
                val child = node.getChildAt(i)
                if (child === this) continue
                val res = findBlurTargetRecursive(child)
                if (res != null) return res
            }
        }
        return null
    }

    private fun rebuildEffectIfNeeded(node: RenderNode) {
        if (!effectDirty) return
        effectDirty = false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (!distortionEnabled || width <= 0 || height <= 0 || strength <= 0.01f) {
            node.setRenderEffect(null)
            return
        }
        try {
            val density = resources.displayMetrics.density
            val radiusPx = TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                cornerRadiusDp,
                resources.displayMetrics
            ).coerceAtMost(minOf(width, height) * 0.5f)

            val shader = RuntimeShader(LIQUID_GLASS_AGSL)
            shader.setFloatUniform("uSize", width.toFloat(), height.toFloat())
            shader.setFloatUniform("uRadius", radiusPx)
            shader.setFloatUniform("uStrength", strength)

            val glassEffect = RenderEffect.createRuntimeShaderEffect(shader, "contents")

            // Keep Liquid Glass softening crisp (matching blur(3..5px) in the demo) so curved edges visibly bend covers & text!
            val sigmaPx = (blurAmount * 0.14f * density).coerceIn(0f, 7.5f * density)
            val finalEffect = if (sigmaPx > 0.6f) {
                val blurEffect = RenderEffect.createBlurEffect(sigmaPx, sigmaPx, Shader.TileMode.CLAMP)
                RenderEffect.createChainEffect(glassEffect, blurEffect)
            } else {
                glassEffect
            }
            node.setRenderEffect(finalEffect)
        } catch (t: Throwable) {
            Log.e(TAG, "Liquid Glass AGSL error", t)
            try {
                node.setRenderEffect(null)
            } catch (_: Throwable) {}
        }
    }

    override fun onDraw(canvas: Canvas) {
        if (!distortionEnabled || isRecording) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (!canvas.isHardwareAccelerated || width <= 0 || height <= 0) return

        val node = backdropNode ?: return
        val target = resolveTargetView() ?: return
        if (target.visibility != VISIBLE || !target.isAttachedToWindow || target.width <= 0 || target.height <= 0) {
            return
        }

        getLocationInWindow(selfLoc)
        target.getLocationInWindow(targetLoc)
        val dx = (selfLoc[0] - targetLoc[0]).toFloat()
        val dy = (selfLoc[1] - targetLoc[1]).toFloat()

        isRecording = true
        try {
            node.setPosition(0, 0, width, height)
            rebuildEffectIfNeeded(node)
            val rec = node.beginRecording(width, height)
            try {
                rec.translate(-dx, -dy)
                target.draw(rec)
            } finally {
                node.endRecording()
            }

            if (clipPath.isEmpty) updateClipPath()
            val save = canvas.save()
            canvas.clipPath(clipPath)
            canvas.drawRenderNode(node)
            canvas.restoreToCount(save)
        } catch (t: Throwable) {
            Log.e(TAG, "Liquid Glass render error", t)
        } finally {
            isRecording = false
        }
    }

    companion object {
        private const val TAG = "OneUiGlass"

        private const val LIQUID_GLASS_AGSL = """
            uniform shader contents;
            uniform float2 uSize;
            uniform float uRadius;
            uniform float uStrength;

            float sdRoundedBox(float2 p, float2 b, float r) {
                float2 q = abs(p) - b + float2(r);
                return length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - r;
            }

            half4 main(float2 fragCoord) {
                float2 halfSize = uSize * 0.5;
                float2 p = fragCoord - halfSize;
                float minHalf = min(halfSize.x, halfSize.y);
                float r = min(uRadius, minHalf);
                float d = sdRoundedBox(p, halfSize, r);

                // Exact curved glass bevel band (62% of half-height, matching the Liquid Glass demo!)
                float bevel = max(16.0, minHalf * 0.62);
                float edge = clamp(1.0 - (-d) / bevel, 0.0, 1.0);
                float curve = edge * edge * (3.0 - 2.0 * edge);

                // Analytic outward normal of rounded pill perimeter
                float2 q = abs(p) - (halfSize - float2(r));
                float2 n = (q.x > 0.0 && q.y > 0.0)
                    ? normalize(q) * sign(p)
                    : ((q.x > q.y) ? float2(sign(p.x), 0.0) : float2(0.0, sign(p.y)));

                // Real curved-edge optical refraction (~24% of pill height at 100% strength, matching demo!)
                float disp = curve * (minHalf * 0.50) * uStrength;
                // Subtle prismatic RGB chromatic dispersion along curved edges
                float chroma = curve * (minHalf * 0.075) * uStrength;

                float2 minUv = float2(1.0, 1.0);
                float2 maxUv = max(minUv, uSize - float2(2.0, 2.0));

                float2 uvR = clamp(fragCoord - n * (disp + chroma), minUv, maxUv);
                float2 uvG = clamp(fragCoord - n * disp,            minUv, maxUv);
                float2 uvB = clamp(fragCoord - n * (disp - chroma), minUv, maxUv);

                half4 cR = contents.eval(uvR);
                half4 cG = contents.eval(uvG);
                half4 cB = contents.eval(uvB);

                // Vibrant optical glass saturation boost (1.30x like saturate(1.35) in the demo)
                half3 rgb = half3(cR.r, cG.g, cB.b);
                half luma = dot(rgb, half3(0.299, 0.587, 0.114));
                rgb = mix(half3(luma), rgb, 1.30);

                // ZERO white Fresnel rim — pure crystal curved glass refraction!
                half a = cG.a;
                rgb = clamp(rgb, half3(0.0), half3(a));
                return half4(rgb, a);
            }
        """
    }
}
