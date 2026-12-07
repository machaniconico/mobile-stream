#include "CubismNativeLive2DRenderer.hpp"
#include "Live2DOffscreenGlTarget.hpp"

#include <CubismFramework.hpp>
#include <Effect/CubismPose.hpp>
#include <ICubismAllocator.hpp>
#include <Id/CubismId.hpp>
#include <Math/CubismMatrix44.hpp>
#include <Model/CubismModel.hpp>
#include <Model/CubismUserModel.hpp>
#include <Rendering/OpenGL/CubismRenderer_OpenGLES2.hpp>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <exception>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <unordered_map>
#include <utility>

namespace live2d {
namespace {

thread_local bool shaderFailure = false;

}

extern "C" void __real_glCompileShader(GLuint shader);
extern "C" void __real_glLinkProgram(GLuint program);

// The Framework reports compiler diagnostics even when compilation succeeds.
extern "C" void __wrap_glCompileShader(GLuint shader) {
    __real_glCompileShader(shader);
    GLint status = GL_FALSE;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &status);
    shaderFailure |= status != GL_TRUE;
}

extern "C" void __wrap_glLinkProgram(GLuint program) {
    __real_glLinkProgram(program);
    GLint status = GL_FALSE;
    glGetProgramiv(program, GL_LINK_STATUS, &status);
    shaderFailure |= status != GL_TRUE;
}

namespace {

namespace Core = Live2D::Cubism::Core;
using Csm::CubismFramework;
using Csm::Rendering::CubismRenderer_OpenGLES2;

class CountingAllocator final : public Csm::ICubismAllocator {
public:
    void* Allocate(Csm::csmSizeType size) override {
        auto* memory = std::malloc(std::max<Csm::csmSizeType>(size, 1));
        if (!memory) throw std::bad_alloc();
        ++count_;
        return memory;
    }

    void* AllocateAligned(Csm::csmSizeType size, Csm::csmUint32 alignment) override {
        void* memory = nullptr;
        if (posix_memalign(&memory, std::max<std::size_t>(alignment, sizeof(void*)),
                           std::max<Csm::csmSizeType>(size, 1)) != 0) {
            throw std::bad_alloc();
        }
        ++count_;
        return memory;
    }

    void Deallocate(void* memory) override {
        if (!memory) return;
        std::free(memory);
        --count_;
    }

    void DeallocateAligned(void* memory) override {
        Deallocate(memory);
    }

    std::int64_t count() const { return count_; }

private:
    std::int64_t count_ = 0;
};

CountingAllocator allocator;

Csm::csmByte* loadShader(const std::string name, Csm::csmSizeInt* size) {
    *size = 0;
    const auto source = embeddedShader(name);
    if (source.empty()) {
        shaderFailure = true;
        return nullptr;
    }
    auto* bytes = new Csm::csmByte[source.size() + 1];
    std::memcpy(bytes, source.data(), source.size());
    bytes[source.size()] = 0;
    *size = static_cast<Csm::csmSizeInt>(source.size());
    return bytes;
}

void releaseShader(Csm::csmByte* bytes) {
    delete[] bytes;
}

class Model final : public Csm::CubismUserModel {
public:
    Model() = default;

    ~Model() override {
        DeleteRenderer();
    }

    std::vector<std::string> initialize(
        const std::vector<std::uint8_t>& moc, const std::vector<std::uint8_t>& pose, int textureCount) {
        LoadModel(moc.data(), moc.size(), true);
        auto* model = GetModel();
        if (!model) throw std::invalid_argument("Invalid Live2D moc");

        Core::csmVector2 size{};
        Core::csmVector2 origin{};
        float pixelsPerUnit = 0;
        Core::csmReadCanvasInfo(model->GetModel(), &size, &origin, &pixelsPerUnit);
        canvasWidth_ = size.X / pixelsPerUnit;
        canvasHeight_ = size.Y / pixelsPerUnit;
        centerX_ = (size.X * 0.5f - origin.X) / pixelsPerUnit;
        centerY_ = (origin.Y - size.Y * 0.5f) / pixelsPerUnit;
        if (!(canvasWidth_ > 0 && canvasHeight_ > 0 && pixelsPerUnit > 0) ||
            !std::isfinite(canvasWidth_) || !std::isfinite(canvasHeight_) ||
            !std::isfinite(centerX_) || !std::isfinite(centerY_)) {
            throw std::invalid_argument("Invalid Live2D canvas");
        }
        for (int index = 0; index < model->GetDrawableCount(); ++index) {
            const auto texture = model->GetDrawableTextureIndex(index);
            if (texture < 0 || texture >= textureCount) {
                throw std::invalid_argument("Invalid Live2D drawable texture slot");
            }
        }

        if (!pose.empty()) {
            LoadPose(pose.data(), pose.size());
            if (!_pose) throw std::invalid_argument("Invalid Live2D pose3");
            _pose->UpdateParameters(model, 0);
            for (int index = 0; index < model->GetPartCount(); ++index) {
                partOpacities_.push_back(model->GetPartOpacity(index));
            }
        }
        model->SaveParameters();

        std::vector<std::string> ids;
        ids.reserve(model->GetParameterCount());
        for (int index = 0; index < model->GetParameterCount(); ++index) {
            ids.emplace_back(model->GetParameterId(index)->GetString().GetRawString());
            parameterIndices_.emplace(ids.back(), index);
        }

        shaderFailure = false;
        CreateRenderer(1, 1);
        checkGl("Cannot create the Cubism OpenGL ES renderer");
        auto* renderer = GetRenderer<CubismRenderer_OpenGLES2>();
        if (!renderer || shaderFailure) throw RendererStateError("Cannot initialize the Cubism renderer");
        renderer->IsPremultipliedAlpha(true);
        return ids;
    }

    void bind(int index, GLuint texture) {
        GetRenderer<CubismRenderer_OpenGLES2>()->BindTexture(index, texture);
    }

    void draw(int width, int height, const std::vector<std::string>& ids, const std::vector<float>& values) {
        auto* model = GetModel();
        model->LoadParameters();
        for (std::size_t index = 0; index < ids.size(); ++index) {
            const auto parameter = parameterIndices_.find(ids[index]);
            if (parameter == parameterIndices_.end()) {
                throw std::invalid_argument("Unknown resolved Live2D parameter ID");
            }
            model->SetParameterValue(parameter->second, values[index]);
        }
        if (_pose) {
            // Cubism's zero-time pose update still reads the previous part opacities.
            for (std::size_t index = 0; index < partOpacities_.size(); ++index) {
                model->SetPartOpacity(index, partOpacities_[index]);
            }
            _pose->UpdateParameters(model, 0);
        }
        model->Update();

        const float pixelsPerUnit = std::min(width / canvasWidth_, height / canvasHeight_);
        const float x = 2 * pixelsPerUnit / width;
        const float y = 2 * pixelsPerUnit / height;
        Csm::CubismMatrix44 mvp;
        mvp.Scale(x, y);
        mvp.Translate(-centerX_ * x, -centerY_ * y);
        auto* renderer = GetRenderer<CubismRenderer_OpenGLES2>();
        renderer->SetRenderTargetSize(width, height);
        renderer->SetMvpMatrix(&mvp);
        shaderFailure = false;
        renderer->DrawModel();
        checkGl("Cubism OpenGL ES drawing failed");
        if (shaderFailure) throw RendererStateError("Cubism shader or renderer failed");
    }

private:
    std::unordered_map<std::string, int> parameterIndices_;
    std::vector<float> partOpacities_;
    float canvasWidth_ = 0;
    float canvasHeight_ = 0;
    float centerX_ = 0;
    float centerY_ = 0;
};

class Renderer {
public:
    explicit Renderer(std::int64_t handle) : id(handle) {}

    void initialize() {
        target_.initialize();
        options_.LoggingLevel = CubismFramework::Option::LogLevel_Off;
        options_.LoadFileFunction = loadShader;
        options_.ReleaseBytesFunction = releaseShader;
        priorLog_ = Core::csmGetLogFunction();
        frameworkAttempted_ = true;
        if (!CubismFramework::StartUp(&allocator, &options_)) {
            throw RendererStateError("Cannot start the Cubism Framework");
        }
        CubismFramework::Initialize();
        if (!CubismFramework::IsInitialized()) throw RendererStateError("Cannot initialize the Cubism Framework");
    }

    void close() {
        std::exception_ptr failure;
        if (frameworkAttempted_) {
            try {
                target_.makeCurrent();
            } catch (...) {
                failure = std::current_exception();
                target_.unbindCurrent();
            }
            unload();
            target_.deleteFramebuffer();
            if (CubismFramework::IsInitialized()) CubismFramework::Dispose();
            CubismFramework::CleanUp();
            Core::csmSetLogFunction(priorLog_);
            frameworkAttempted_ = false;
        }
        target_.close();
        if (failure) std::rethrow_exception(failure);
    }

    std::vector<std::string> load(
        const std::vector<std::uint8_t>& moc, const std::vector<std::uint8_t>& pose, int textureCount) {
        target_.makeCurrent();
        if (model_) throw RendererStateError("A Live2D model is already loaded");
        if (moc.size() < 64) throw std::invalid_argument("Invalid Live2D moc size");
        std::vector<GLuint> textures(textureCount);
        auto candidate = std::make_unique<Model>();
        auto ids = candidate->initialize(moc, pose, textureCount);
        textures_ = std::move(textures);
        model_ = std::move(candidate);
        return ids;
    }

    void bind(int index, const std::uint8_t* rgba, int width, int height) {
        target_.makeCurrent();
        requireModel();
        if (index < 0 || static_cast<std::size_t>(index) >= textures_.size()) {
            throw std::invalid_argument("Invalid Cubism texture slot");
        }
        if (textures_[index] != 0) throw RendererStateError("Live2D texture slot is already bound");
        GLuint texture = 0;
        glGenTextures(1, &texture);
        try {
            glBindTexture(GL_TEXTURE_2D, texture);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
            glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
            glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
            // Cubism samples model textures using a mipmapped minification filter.
            glGenerateMipmap(GL_TEXTURE_2D);
            checkGl("Cannot upload Live2D texture");
            model_->bind(index, texture);
            textures_[index] = texture;
        } catch (...) {
            if (texture != 0) glDeleteTextures(1, &texture);
            throw;
        }
    }

    std::int64_t render(int width, int height, const std::vector<std::string>& ids,
                        const std::vector<float>& values, std::uint8_t* rgba) {
        target_.makeCurrent();
        requireModel();
        if (std::find(textures_.begin(), textures_.end(), 0) != textures_.end()) {
            throw RendererStateError("A Live2D model texture is missing");
        }
        target_.beginFrame(width, height);
        model_->draw(width, height, ids, values);
        return target_.readFrame(rgba);
    }

    void unloadCurrent() {
        target_.makeCurrent();
        unload();
        checkGl("Cannot unload Live2D model");
    }

    const std::int64_t id;

private:
    void requireModel() const {
        if (!model_) throw RendererStateError("No Live2D model is loaded");
    }

    void unload() noexcept {
        model_.reset();
        if (!textures_.empty()) {
            glDeleteTextures(textures_.size(), textures_.data());
            textures_.clear();
        }
    }

    OffscreenGlTarget target_;
    CubismFramework::Option options_{};
    Core::csmLogFunction priorLog_ = nullptr;
    bool frameworkAttempted_ = false;
    std::unique_ptr<Model> model_;
    std::vector<GLuint> textures_;
};

std::mutex rendererMutex;
// The JNI owner releases the renderer explicitly on its EGL thread.
Renderer* activeRenderer = nullptr;
std::int64_t lastRendererId = 0;
// A new thread starts with no lease, even if the operating system reused its ID.
thread_local std::int64_t ownedRendererId = 0;

Renderer& getOwnedRenderer(std::int64_t id) {
    if (!activeRenderer || activeRenderer->id != id) throw RendererStateError("Invalid Live2D renderer handle");
    if (ownedRendererId != id) {
        throw RendererStateError("Live2D renderer called from a different thread");
    }
    return *activeRenderer;
}

}

std::int64_t createRenderer() {
    const std::lock_guard lock(rendererMutex);
    if (activeRenderer) throw RendererStateError("The Cubism renderer is already leased");
    if (lastRendererId == std::numeric_limits<std::int64_t>::max()) {
        throw RendererStateError("No Live2D renderer handles remain");
    }
    auto candidate = std::make_unique<Renderer>(++lastRendererId);
    try {
        candidate->initialize();
    } catch (...) {
        try { candidate->close(); } catch (...) {}
        throw;
    }
    activeRenderer = candidate.release();
    ownedRendererId = lastRendererId;
    return lastRendererId;
}

void requireRendererOwner(std::int64_t id) {
    const std::lock_guard lock(rendererMutex);
    getOwnedRenderer(id);
}

std::vector<std::string> loadModel(
    std::int64_t id, const std::vector<std::uint8_t>& moc,
    const std::vector<std::uint8_t>& pose, int textureCount) {
    const std::lock_guard lock(rendererMutex);
    return getOwnedRenderer(id).load(moc, pose, textureCount);
}

void bindTexture(std::int64_t id, int index, const std::uint8_t* rgba, int width, int height) {
    const std::lock_guard lock(rendererMutex);
    getOwnedRenderer(id).bind(index, rgba, width, height);
}

std::int64_t render(
    std::int64_t id, int width, int height, const std::vector<std::string>& ids,
    const std::vector<float>& values, std::uint8_t* rgba) {
    const std::lock_guard lock(rendererMutex);
    return getOwnedRenderer(id).render(width, height, ids, values, rgba);
}

void unloadModel(std::int64_t id) {
    const std::lock_guard lock(rendererMutex);
    getOwnedRenderer(id).unloadCurrent();
}

void destroyRenderer(std::int64_t id) {
    const std::lock_guard lock(rendererMutex);
    std::unique_ptr<Renderer> renderer(&getOwnedRenderer(id));
    activeRenderer = nullptr;
    ownedRendererId = 0;
    renderer->close();
}

std::int64_t outstandingAllocationCount() {
    const std::lock_guard lock(rendererMutex);
    return allocator.count();
}

}
