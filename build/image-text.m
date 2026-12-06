// Offline OCR only. The gateway supplies one bounded raster via stdin, never a path or URL.
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <CoreML/CoreML.h>
#import <Vision/Vision.h>
#include <stdio.h>
#include <string.h>

static const size_t maxBytes = 8 * 1024 * 1024;

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 65;
        NSString *type = !strcmp(argv[1], "png") ? @"public.png" :
                         !strcmp(argv[1], "jpeg") ? @"public.jpeg" : nil;
        if (!type) return 65;
        NSMutableData *bytes = [NSMutableData dataWithLength:maxBytes + 1];
        size_t count = fread(bytes.mutableBytes, 1, maxBytes + 1, stdin);
        if (ferror(stdin)) return 70;
        if (!count || count > maxBytes) return 65;
        bytes.length = count;
        NSDictionary *options = @{ (__bridge NSString *)kCGImageSourceShouldCache: @NO };
        CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)bytes, (__bridge CFDictionaryRef)options);
        if (!source) return 65;
        CFStringRef detected = CGImageSourceGetType(source);
        if (!detected || ![type isEqualToString:(__bridge NSString *)detected] ||
            CGImageSourceGetStatus(source) != kCGImageStatusComplete || CGImageSourceGetCount(source) != 1) {
            CFRelease(source);
            return 65;
        }
        NSDictionary *props = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, (__bridge CFDictionaryRef)options));
        NSUInteger width = [props[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedIntegerValue];
        NSUInteger height = [props[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedIntegerValue];
        if (!width || width > 4096 || !height || height > 4096 || width * height > 12000000) {
            CFRelease(source);
            return 65;
        }
        CGImageRef image = CGImageSourceCreateImageAtIndex(source, 0, (__bridge CFDictionaryRef)options);
        CGImageSourceStatus status = CGImageSourceGetStatusAtIndex(source, 0);
        CFRelease(source);
        if (!image) return 65;
        if (CGImageGetWidth(image) != width || CGImageGetHeight(image) != height || status != kCGImageStatusComplete) {
            CGImageRelease(image);
            return 65;
        }
        unsigned int o = [props[(__bridge NSString *)kCGImagePropertyOrientation] unsignedIntValue];
        CGImagePropertyOrientation orientation = o >= 1 && o <= 8 ? o : kCGImagePropertyOrientationUp;
        VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image orientation:orientation options:@{}];
        VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
        request.recognitionLevel = VNRequestTextRecognitionLevelFast;
        // Avoid per-process Neural Engine compilation and keep the small one-shot task predictable.
        if (@available(macOS 14.0, *)) {
            NSDictionary<VNComputeStage, NSArray<id<MLComputeDeviceProtocol>> *> *stages =
                [request supportedComputeStageDevicesAndReturnError:NULL];
            if (!stages.count) { CGImageRelease(image); return 70; }
            for (VNComputeStage stage in stages) {
                id<MLComputeDeviceProtocol> cpu = nil;
                for (id<MLComputeDeviceProtocol> device in stages[stage]) {
                    if ([(id)device isKindOfClass:[MLCPUComputeDevice class]]) { cpu = device; break; }
                }
                if (!cpu) { CGImageRelease(image); return 70; }
                [request setComputeDevice:cpu forComputeStage:stage];
            }
        } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
            request.usesCPUOnly = YES;
#pragma clang diagnostic pop
        }
        BOOL success = [handler performRequests:@[request] error:NULL];
        CGImageRelease(image);
        if (!success) return 70;
        NSMutableArray<NSString *> *lines = [NSMutableArray array];
        NSUInteger total = 0;
        for (VNRecognizedTextObservation *observation in request.results) {
            NSString *line = [observation topCandidates:1].firstObject.string;
            if (!line) continue;
            total += [line lengthOfBytesUsingEncoding:NSUTF8StringEncoding] + 1;
            if (total > 64 * 1024) return 65;
            [lines addObject:line];
        }
        NSDictionary *result = @{ @"text": [lines componentsJoinedByString:@"\n"], @"width": @(width), @"height": @(height) };
        NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
        return json && fwrite(json.bytes, 1, json.length, stdout) == json.length ? 0 : 70;
    }
}
