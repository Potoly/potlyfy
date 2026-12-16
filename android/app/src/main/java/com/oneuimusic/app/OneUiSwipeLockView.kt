package com.oneuimusic.app

import android.content.Context
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.FrameLayout
import kotlin.math.abs

/**
 * Native Android One UI directional touch lock for vertical lists nested inside a horizontal paging ScrollView.
 * Prevents accidental sideways tab switches while scrolling vertically (Songs, Artists, Albums, Explore):
 * - Immediately blocks horizontal pager interception on ACTION_DOWN.
 * - Locks to VERTICAL as soon as vertical movement is detected (even diagonal ~45° thumb flicks).
 * - Only releases to the parent horizontal pager on deliberate horizontal swipes (>2.2x touchSlop AND dx > dy * 2.35),
 *   while still respecting nested horizontal carousels inside ExploreView.
 */
class OneUiSwipeLockView(context: Context) : FrameLayout(context) {

    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat().coerceAtLeast(16f)
    private var startX = 0f
    private var startY = 0f
    private var lockedAxis = AXIS_NONE
    private var childRequestedDisallow = false

    override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
        childRequestedDisallow = disallowIntercept
        if (disallowIntercept) {
            // A nested horizontal carousel (e.g. inside ExploreView) claimed the gesture — keep parent locked!
            parent?.requestDisallowInterceptTouchEvent(true)
        }
        super.requestDisallowInterceptTouchEvent(disallowIntercept)
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                startX = ev.rawX
                startY = ev.rawY
                lockedAxis = AXIS_NONE
                childRequestedDisallow = false
                // Prevent parent horizontal pager from stealing early micro-jitter
                parent?.requestDisallowInterceptTouchEvent(true)
            }

            MotionEvent.ACTION_MOVE -> {
                if (lockedAxis == AXIS_NONE && !childRequestedDisallow) {
                    val dx = abs(ev.rawX - startX)
                    val dy = abs(ev.rawY - startY)

                    // Vertical bias: any vertical or slightly diagonal scroll locks to VERTICAL for the whole gesture
                    if (dy > touchSlop * 0.85f && dy >= dx * 0.72f) {
                        lockedAxis = AXIS_VERTICAL
                        parent?.requestDisallowInterceptTouchEvent(true)
                    } else if (dx > touchSlop * 2.2f && dx > dy * 2.35f) {
                        // Deliberate horizontal swipe: hand off smoothly to parent horizontal tab pager
                        lockedAxis = AXIS_HORIZONTAL
                        parent?.requestDisallowInterceptTouchEvent(false)
                    }
                } else if (lockedAxis == AXIS_VERTICAL || childRequestedDisallow) {
                    parent?.requestDisallowInterceptTouchEvent(true)
                }
            }

            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                lockedAxis = AXIS_NONE
                childRequestedDisallow = false
                parent?.requestDisallowInterceptTouchEvent(false)
            }
        }
        return super.dispatchTouchEvent(ev)
    }

    companion object {
        private const val AXIS_NONE = 0
        private const val AXIS_VERTICAL = 1
        private const val AXIS_HORIZONTAL = 2
    }
}
