package com.oneuimusic.app

import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

class OneUiAmbientBgManager : SimpleViewManager<OneUiAmbientBgView>() {

    override fun getName(): String = "OneUiAmbientBg"

    override fun createViewInstance(reactContext: ThemedReactContext): OneUiAmbientBgView {
        return OneUiAmbientBgView(reactContext)
    }

    @ReactProp(name = "mirrorColor")
    fun setMirrorColor(view: OneUiAmbientBgView, value: String?) {
        view.setMirrorColorHex(value)
    }

    @ReactProp(name = "accentColor")
    fun setAccentColor(view: OneUiAmbientBgView, value: String?) {
        view.setAccentColorHex(value)
    }

    @ReactProp(name = "intensity", defaultDouble = 0.72)
    fun setIntensity(view: OneUiAmbientBgView, value: Double) {
        view.setIntensityValue(value)
    }

    @ReactProp(name = "lightTheme", defaultBoolean = false)
    fun setLightTheme(view: OneUiAmbientBgView, value: Boolean) {
        view.setLightThemeValue(value)
    }
}
