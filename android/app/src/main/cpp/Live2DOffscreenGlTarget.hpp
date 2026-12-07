#pragma once

#include <EGL/egl.h>
#include <GLES2/gl2.h>
#include <cstdint>

namespace live2d {

void checkGl(const char* operation);

class OffscreenGlTarget {
public:
    OffscreenGlTarget() = default;
    ~OffscreenGlTarget();
    OffscreenGlTarget(const OffscreenGlTarget&) = delete;
    OffscreenGlTarget& operator=(const OffscreenGlTarget&) = delete;

    void initialize();
    void makeCurrent() const;
    void beginFrame(int width, int height);
    std::int64_t readFrame(std::uint8_t* rgba) const;
    void deleteFramebuffer() noexcept;
    void unbindCurrent() const noexcept;
    void close() noexcept;

private:
    EGLDisplay display_ = EGL_NO_DISPLAY;
    EGLContext context_ = EGL_NO_CONTEXT;
    EGLSurface surface_ = EGL_NO_SURFACE;
    bool threadBound_ = false;
    GLuint framebuffer_ = 0;
    GLuint colorTexture_ = 0;
    int width_ = 0;
    int height_ = 0;
};

}
