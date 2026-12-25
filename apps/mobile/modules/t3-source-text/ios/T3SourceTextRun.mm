#import "T3SourceTextRun.h"
#import "T3SourceTextRunComponentDescriptor.h"
#import <react/renderer/components/T3SourceTextSpec/Props.h>
#import <react/renderer/components/T3SourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface T3SourceTextRun () <RCTT3SourceTextRunViewProtocol>

@end

@implementation T3SourceTextRun

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      T3SourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const T3SourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

@end
