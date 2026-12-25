#pragma once

#include "T3SourceTextShadowNode.h"

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {
using T3SourceTextComponentDescriptor =
    ConcreteComponentDescriptor<T3SourceTextShadowNode>;
}
