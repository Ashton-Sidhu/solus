#pragma once

#include <NitroModules/JSIConverter.hpp>
#include <string>

#include "Utf16ToUtf8.hpp"

namespace margelo::nitro::t3highlights {

struct SourceText {
  std::string utf8;
};

}

namespace margelo::nitro {


template <>
struct JSIConverter<t3highlights::SourceText> final {
  static inline t3highlights::SourceText fromJSI(jsi::Runtime& runtime, const jsi::Value& arg) {
    t3highlights::SourceText source;
    auto read = [&source](bool ascii, const void* data, size_t length) {
      if (ascii) {
        source.utf8.append(static_cast<const char*>(data), length);
      } else {
        t3highlights::appendUtf16AsUtf8(source.utf8, static_cast<const char16_t*>(data), length);
      }
    };
    arg.asString(runtime).getStringData(runtime, read);
    return source;
  }
  static inline jsi::Value toJSI(jsi::Runtime& runtime, const t3highlights::SourceText& arg) {
    return jsi::String::createFromUtf8(runtime, arg.utf8);
  }
  static inline bool canConvert(jsi::Runtime&, const jsi::Value& value) {
    return value.isString();
  }
};

}
