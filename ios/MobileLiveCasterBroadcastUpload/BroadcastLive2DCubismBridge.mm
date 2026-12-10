#import "BroadcastLive2DCubismBridge.h"

#if MLC_LIVE2D_NATIVE_SDK_ENABLED
#error "The SDK-enabled Live2D Metal bridge requires D-PR5c."
#else

static void SetLive2DSdkUnavailable(NSError **error) {
    if (error != nullptr) {
        *error = [NSError errorWithDomain:@"MobileLiveCaster.Live2D" code:1
                               userInfo:@{NSLocalizedDescriptionKey: @"live2d-sdk-unavailable"}];
    }
}

@implementation BroadcastLive2DCubismFrame
@synthesize image = _image;
@synthesize visiblePixelCount = _visiblePixelCount;
@end

@implementation BroadcastLive2DCubismBridge

+ (NSInteger)rendererAbiVersion { return 0; }
+ (BOOL)compiledWithSdk { return NO; }
+ (NSInteger)sdkCoreVersion { return 0; }
+ (NSString *)sdkFingerprint { return @""; }
+ (NSString *)sdkMode { return @"none"; }
+ (BOOL)sdkReleaseTrustVerified { return NO; }
+ (NSInteger)outstandingAllocationCount { return -1; }

- (nullable instancetype)initWithError:(NSError **)error {
    SetLive2DSdkUnavailable(error);
#if !__has_feature(objc_arc)
    [self release];
#endif
    return nil;
}

- (nullable NSArray<NSString *> *)loadModelWithMoc3:(NSData *)moc3
                                         pose3JSON:(nullable NSData *)pose3
                                      textureCount:(NSInteger)count
                                             error:(NSError **)error {
    SetLive2DSdkUnavailable(error);
    return nil;
}

- (BOOL)bindTextureAtIndex:(NSInteger)index
        premultipliedRGBA:(NSData *)rgba
                   width:(NSInteger)width
                  height:(NSInteger)height
                   error:(NSError **)error {
    SetLive2DSdkUnavailable(error);
    return NO;
}

- (nullable BroadcastLive2DCubismFrame *)renderWithWidth:(NSInteger)width
                                                 height:(NSInteger)height
                                           parameterIds:(NSArray<NSString *> *)ids
                                                 values:(NSData *)float32Values
                                                  error:(NSError **)error {
    SetLive2DSdkUnavailable(error);
    return nil;
}

- (void)unloadModel {}
- (void)releaseResources {}

@end

#endif
