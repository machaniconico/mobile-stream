#include "Live2DOffscreenGlTarget.hpp"

#include "CubismNativeLive2DRenderer.hpp"
#include "Live2DFrameReadback.hpp"

#include <new>

namespace live2d {
namespace {

void requireEgl(bool ok, const char* operation) {
    if (ok) return;
    const EGLint error = eglGetError();
    if (error == EGL_CONTEXT_LOST) throw RendererStateError("Live2D EGL context lost");
    throw RendererStateError(operation);
}

EGLDisplay sharedDisplay() {
    // Keep one process-lifetime initialization without accumulating a display
    // reference for every renderer generation.
    static const EGLDisplay display = [] {
        const EGLDisplay candidate = eglGetDisplay(EGL_DEFAULT_DISPLAY);
        requireEgl(candidate != EGL_NO_DISPLAY, "Cannot get the Live2D EGL display");
        requireEgl(eglInitialize(candidate, nullptr, nullptr), "Cannot initialize the Live2D EGL display");
        return candidate;
    }();
    return display;
}

}

void checkGl(const char* operation) {
    bool failed = false;
    bool outOfMemory = false;
    for (GLenum error = glGetError(); error != GL_NO_ERROR; error = glGetError()) {
        failed = true;
        outOfMemory |= error == GL_OUT_OF_MEMORY;
    }
    if (outOfMemory) throw std::bad_alloc();
    if (failed) throw RendererStateError(operation);
}

OffscreenGlTarget::~OffscreenGlTarget() {
    close();
}

void OffscreenGlTarget::initialize() {
    display_ = sharedDisplay();
    requireEgl(eglBindAPI(EGL_OPENGL_ES_API), "Cannot select OpenGL ES for Live2D");
    threadBound_ = true;

    constexpr EGLint configAttrs[] = {
        EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
        EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, 8, EGL_NONE
    };
    EGLConfig config = nullptr;
    EGLint configCount = 0;
    requireEgl(eglChooseConfig(display_, configAttrs, &config, 1, &configCount) && configCount > 0,
               "Cannot find a Live2D RGBA pbuffer configuration");
    constexpr EGLint surfaceAttrs[] = {EGL_WIDTH, 1, EGL_HEIGHT, 1, EGL_NONE};
    surface_ = eglCreatePbufferSurface(display_, config, surfaceAttrs);
    requireEgl(surface_ != EGL_NO_SURFACE, "Cannot create the Live2D pbuffer");
    constexpr EGLint contextAttrs[] = {EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE};
    context_ = eglCreateContext(display_, config, EGL_NO_CONTEXT, contextAttrs);
    requireEgl(context_ != EGL_NO_CONTEXT, "Cannot create the Live2D EGL context");
    makeCurrent();
}

void OffscreenGlTarget::makeCurrent() const {
    if (context_ == EGL_NO_CONTEXT) throw RendererStateError("Live2D EGL context is missing");
    if (eglGetCurrentContext() != context_ ||
        eglGetCurrentSurface(EGL_DRAW) != surface_ || eglGetCurrentSurface(EGL_READ) != surface_) {
        requireEgl(eglMakeCurrent(display_, surface_, surface_, context_), "Cannot make Live2D EGL current");
    }
}

void OffscreenGlTarget::beginFrame(int width, int height) {
    if (width_ != width || height_ != height) {
        deleteFramebuffer();
        try {
            glGenTextures(1, &colorTexture_);
            glBindTexture(GL_TEXTURE_2D, colorTexture_);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
            glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
            glGenFramebuffers(1, &framebuffer_);
            glBindFramebuffer(GL_FRAMEBUFFER, framebuffer_);
            glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, colorTexture_, 0);
            checkGl("Cannot create the Live2D framebuffer");
            if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) {
                throw RendererStateError("Incomplete Live2D framebuffer");
            }
            width_ = width;
            height_ = height;
        } catch (...) {
            deleteFramebuffer();
            throw;
        }
    }
    glBindFramebuffer(GL_FRAMEBUFFER, framebuffer_);
    glViewport(0, 0, width_, height_);
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_DITHER);
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    glClearColor(0.0f, 0.0f, 0.0f, 0.0f);
    glClear(GL_COLOR_BUFFER_BIT);
    checkGl("Cannot clear the Live2D framebuffer");
}

std::int64_t OffscreenGlTarget::readFrame(std::uint8_t* rgba) const {
    glBindFramebuffer(GL_FRAMEBUFFER, framebuffer_);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(0, 0, width_, height_, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
    checkGl("Cannot read Live2D pixels");
    return readback::flipRowsAndCountVisible(rgba, width_, height_);
}

void OffscreenGlTarget::deleteFramebuffer() noexcept {
    if (eglGetCurrentContext() == context_ && context_ != EGL_NO_CONTEXT) {
        if (framebuffer_ != 0) glDeleteFramebuffers(1, &framebuffer_);
        if (colorTexture_ != 0) glDeleteTextures(1, &colorTexture_);
    }
    framebuffer_ = 0;
    colorTexture_ = 0;
    width_ = 0;
    height_ = 0;
}

void OffscreenGlTarget::unbindCurrent() const noexcept {
    if (const EGLDisplay current = eglGetCurrentDisplay(); current != EGL_NO_DISPLAY) {
        eglMakeCurrent(current, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    }
}

void OffscreenGlTarget::close() noexcept {
    if (context_ != EGL_NO_CONTEXT && eglGetCurrentContext() == context_) {
        eglMakeCurrent(display_, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    }
    if (surface_ != EGL_NO_SURFACE) eglDestroySurface(display_, surface_);
    if (context_ != EGL_NO_CONTEXT) eglDestroyContext(display_, context_);
    if (threadBound_) eglReleaseThread();
    surface_ = EGL_NO_SURFACE;
    context_ = EGL_NO_CONTEXT;
    display_ = EGL_NO_DISPLAY;
    threadBound_ = false;
}

}
