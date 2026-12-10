#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>

NS_ASSUME_NONNULL_BEGIN

@interface BroadcastLive2DCubismFrame : NSObject
@property(nonatomic, readonly) CGImageRef image;
@property(nonatomic, readonly) NSInteger visiblePixelCount;

- (instancetype)init NS_UNAVAILABLE;
@end

@interface BroadcastLive2DCubismBridge : NSObject
+ (NSInteger)rendererAbiVersion;
+ (BOOL)compiledWithSdk;
+ (NSInteger)sdkCoreVersion;
+ (NSString *)sdkFingerprint;
+ (NSString *)sdkMode;
+ (BOOL)sdkReleaseTrustVerified;
+ (NSInteger)outstandingAllocationCount;

- (nullable instancetype)initWithError:(NSError **)error NS_SWIFT_NAME(init());
- (nullable NSArray<NSString *> *)loadModelWithMoc3:(NSData *)moc3
                                         pose3JSON:(nullable NSData *)pose3
                                      textureCount:(NSInteger)count
                                             error:(NSError **)error;
- (BOOL)bindTextureAtIndex:(NSInteger)index
        premultipliedRGBA:(NSData *)rgba
                   width:(NSInteger)width
                  height:(NSInteger)height
                   error:(NSError **)error;
- (nullable BroadcastLive2DCubismFrame *)renderWithWidth:(NSInteger)width
                                                 height:(NSInteger)height
                                           parameterIds:(NSArray<NSString *> *)ids
                                                 values:(NSData *)float32Values
                                                  error:(NSError **)error;
- (void)unloadModel;
- (void)releaseResources;
@end

NS_ASSUME_NONNULL_END
