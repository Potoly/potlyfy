package com.oneuimusic.app

import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

class OneUiGlassDistortionManager : SimpleViewManager<OneUiGlassDistortionView>() {

    override fun getName(): String = "OneUiGlassDistortion"

    override fun createViewInstance(reactContext: ThemedReactContext): OneUiGlassDistortionView {
        return OneUiGlassDistortionView(reactContext)
    }

    @ReactProp(name = "distortionActive", defaultBoolean = false)
    fun setDistortionActive(view: OneUiGlassDistortionView, value: Boolean) {
        view.setDistortionEnabled(value)
    }

    @ReactProp(name = "cornerRadius", defaultDouble = 40.0)
    fun setCornerRadius(view: OneUiGlassDistortionView, value: Double) {
        view.setCornerRadiusDp(value.toFloat())
    }

    @ReactProp(name = "strength", defaultDouble = 1.0)
    fun setStrength(view: OneUiGlassDistortionView, value: Double) {
        view.setStrength(value.toFloat())
    }

    @ReactProp(name = "blurAmount", defaultDouble = 6.0)
    fun setBlurAmount(view: OneUiGlassDistortionView, value: Double) {
        view.setBlurAmount(value.toFloat())
    }
}
