package com.oneuimusic.app

import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

class OneUiWaveBarManager : SimpleViewManager<OneUiWaveBarView>() {

    override fun getName(): String = "OneUiWaveBar"

    override fun createViewInstance(reactContext: ThemedReactContext): OneUiWaveBarView {
        return OneUiWaveBarView(reactContext)
    }

    @ReactProp(name = "duration", defaultDouble = 0.0)
    fun setDuration(view: OneUiWaveBarView, value: Double) {
        view.setDurationSec(value)
    }

    @ReactProp(name = "currentTime", defaultDouble = 0.0)
    fun setCurrentTime(view: OneUiWaveBarView, value: Double) {
        view.setCurrentTimeSec(value)
    }

    @ReactProp(name = "isPlaying", defaultBoolean = false)
    fun setIsPlaying(view: OneUiWaveBarView, value: Boolean) {
        view.setIsPlaying(value)
    }

    @ReactProp(name = "playbackSpeed", defaultDouble = 1.0)
    fun setPlaybackSpeed(view: OneUiWaveBarView, value: Double) {
        view.setPlaybackSpeed(value)
    }

    @ReactProp(name = "volume", defaultDouble = 0.75)
    fun setVolume(view: OneUiWaveBarView, value: Double) {
        view.setVolumeFrac(value)
    }

    @ReactProp(name = "accentColor")
    fun setAccentColor(view: OneUiWaveBarView, value: String?) {
        view.setAccentHex(value)
    }

    @ReactProp(name = "lightTheme", defaultBoolean = false)
    fun setLightTheme(view: OneUiWaveBarView, value: Boolean) {
        view.setLightTheme(value)
    }
}
