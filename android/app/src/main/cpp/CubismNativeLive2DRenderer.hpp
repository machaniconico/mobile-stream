#pragma once

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace live2d {

class RendererStateError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

std::int64_t createRenderer();
void unloadModel(std::int64_t id);
void destroyRenderer(std::int64_t id);
std::int64_t outstandingAllocationCount();
void requireRendererOwner(std::int64_t id);

std::vector<std::string> loadModel(
    std::int64_t id, const std::vector<std::uint8_t>& moc,
    const std::vector<std::uint8_t>& pose, int textureCount);
void bindTexture(std::int64_t id, int index, const std::uint8_t* rgba, int width, int height);
std::int64_t render(
    std::int64_t id, int width, int height, const std::vector<std::string>& ids,
    const std::vector<float>& values, std::uint8_t* rgba);

// Defined by the shader table generated from the verified SDK tree.
std::string_view embeddedShader(std::string_view name);

}
