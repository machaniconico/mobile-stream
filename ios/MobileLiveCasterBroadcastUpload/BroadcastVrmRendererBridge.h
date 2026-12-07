#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface BroadcastVrmRendererResult : NSObject

@property(nonatomic, readonly) CGImageRef image;
@property(nonatomic, readonly) BOOL modelLoaded;
@property(nonatomic, readonly) NSInteger appliedBoneCount;
@property(nonatomic, readonly) NSInteger appliedExpressionCount;
@property(nonatomic, readonly) BOOL productionCompatible;

- (instancetype)init NS_UNAVAILABLE;

@end

@interface BroadcastVrmRendererBridge : NSObject

- (nullable BroadcastVrmRendererResult *)renderModelAtURL:(NSURL *)modelURL
                                                  poseJSON:(NSString *)poseJSON
                                                     error:(NSError **)error;
- (void)releaseResources;

@end

NS_ASSUME_NONNULL_END
