package com.oneuimusic.app

import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewGroupManager

class OneUiSwipeLockManager : ViewGroupManager<OneUiSwipeLockView>() {

    override fun getName(): String = "OneUiSwipeLock"

    override fun createViewInstance(reactContext: ThemedReactContext): OneUiSwipeLockView {
        return OneUiSwipeLockView(reactContext)
    }
}
