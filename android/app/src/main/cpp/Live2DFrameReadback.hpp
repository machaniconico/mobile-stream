#pragma once

#include <cstdint>

namespace live2d::readback {
std::int64_t flipRowsAndCountVisible(std::uint8_t* rgba, int width, int height);
}
