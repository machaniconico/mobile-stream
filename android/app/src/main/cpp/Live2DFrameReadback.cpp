#include "Live2DFrameReadback.hpp"

#include <algorithm>
#include <cstddef>
#include <limits>

namespace live2d::readback {

std::int64_t flipRowsAndCountVisible(std::uint8_t* rgba, int width, int height) {
    if (!rgba || width <= 0 || height <= 0) return 0;
    if (static_cast<std::size_t>(width) >
        std::numeric_limits<std::size_t>::max() / 4 / static_cast<std::size_t>(height)) {
        return 0;
    }
    const auto stride = static_cast<std::size_t>(width) * 4;
    for (int row = 0; row < height / 2; ++row) {
        auto* top = rgba + row * stride;
        auto* bottom = rgba + (height - 1 - row) * stride;
        std::swap_ranges(top, top + stride, bottom);
    }
    std::int64_t visible = 0;
    for (std::size_t index = 3; index < stride * height; index += 4) {
        if (rgba[index] > 8) ++visible;
    }
    return visible;
}

}
