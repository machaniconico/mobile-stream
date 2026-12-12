package com.mobilelivecaster.streaming

import android.content.Context
import com.pedro.encoder.input.gl.render.filters.NoFilterRender

/**
 * RootEncoder adapter. RootEncoder's own ES2 pass copies the input unchanged; the rig is an extra pass composited
 * on top of that output. Any rig failure leaves the plain pass-through frame.
 */
internal class AndroidLayeredRigFilterRender(val core: AndroidLayeredRigGlFilterCore) : NoFilterRender() {
    override fun initGlFilter(context: Context?) {
        super.initGlFilter(context)
        core.onInit()
    }

    override fun draw() {
        super.draw()
        core.compositeOnto(renderHandler.fboId[0], width, height)
    }

    override fun release() {
        core.onRelease()
        super.release()
    }
}
