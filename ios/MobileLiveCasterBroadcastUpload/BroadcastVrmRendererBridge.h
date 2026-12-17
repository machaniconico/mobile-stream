#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

#define BroadcastVrmRendererErrorDomain @"com.mobilelivecaster.vrm-renderer"

typedef NS_ENUM(NSInteger, BroadcastVrmRendererErrorCode) {
    BroadcastVrmRendererErrorInvalidURL = 1,
    BroadcastVrmRendererErrorSessionFailure = 2,
    BroadcastVrmRendererErrorTransientFrame = 3
};

@interface BroadcastVrmRendererResult : NSObject

@property(nonatomic, readonly) CGImageRef image;
@property(nonatomic, readonly) BOOL modelLoaded;
@property(nonatomic, readonly) NSInteger appliedBoneCount;
@property(nonatomic, readonly) NSInteger appliedExpressionCount;
@property(nonatomic, readonly) BOOL productionCompatible;
@property(nonatomic, readonly) NSInteger visibleAlphaSamples;
@property(nonatomic, readonly) BOOL transparentCorners;

- (instancetype)init NS_UNAVAILABLE;

@end

@interface BroadcastVrmRendererBridge : NSObject

- (nullable BroadcastVrmRendererResult *)renderModelAtURL:(NSURL *)modelURL
                                                  poseJSON:(NSString *)poseJSON
                                                     error:(NSError **)error;
- (void)releaseResources;

@end

NS_ASSUME_NONNULL_END
