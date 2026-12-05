#pragma once

#include <cstddef>
#include <string>

namespace margelo::nitro::t3highlights {

void appendUtf16AsUtf8(std::string& out, const char16_t* data, size_t length);

}
