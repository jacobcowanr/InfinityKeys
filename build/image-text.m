// Offline Vision operations only. The gateway supplies one bounded raster via stdin, never a path or URL.
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <CoreML/CoreML.h>
#import <Vision/Vision.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

static const size_t maxBytes = 8 * 1024 * 1024;

static BOOL pinRequestToCPU(VNRequest *request) {
    // Avoid per-process Neural Engine compilation; keep execution on this machine's CPU.
    if (@available(macOS 14.0, *)) {
        NSDictionary<VNComputeStage, NSArray<id<MLComputeDeviceProtocol>> *> *stages =
            [request supportedComputeStageDevicesAndReturnError:NULL];
        if (!stages.count) return NO;
        for (VNComputeStage stage in stages) {
            id<MLComputeDeviceProtocol> cpu = nil;
            for (id<MLComputeDeviceProtocol> device in stages[stage]) {
                if ([(id)device isKindOfClass:[MLCPUComputeDevice class]]) { cpu = device; break; }
            }
            if (!cpu) return NO;
            [request setComputeDevice:cpu forComputeStage:stage];
        }
    } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        request.usesCPUOnly = YES;
#pragma clang diagnostic pop
    }
    return YES;
}

static int writeJSON(NSDictionary *result) {
    NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
    return json && fwrite(json.bytes, 1, json.length, stdout) == json.length ? 0 : 70;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        BOOL labels = argc == 3 && !strcmp(argv[2], "labels");
        if (argc != 2 && !labels) return 65;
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
        if (labels) {
            VNClassifyImageRequest *classification = [[VNClassifyImageRequest alloc] init];
            BOOL success = pinRequestToCPU(classification) && [handler performRequests:@[classification] error:NULL];
            CGImageRelease(image);
            if (!success) return 70;
            NSMutableArray<NSDictionary *> *matches = [NSMutableArray array];
            NSMutableSet<NSString *> *seen = [NSMutableSet set];
            // Vision returns results in descending confidence order. These are not calibrated probabilities.
            for (VNClassificationObservation *observation in classification.results) {
                float score = observation.confidence;
                NSString *label = observation.identifier;
                if (!isfinite(score) || score > 1 || score < 0.15f ||
                    !label.length || [label lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 128 ||
                    [label rangeOfCharacterFromSet:[NSCharacterSet controlCharacterSet]].location != NSNotFound ||
                    [seen containsObject:label]) continue;
                [matches addObject:@{ @"label": label, @"score": @((double)score) }];
                [seen addObject:label];
                if (matches.count == 8) break;
            }
            return writeJSON(@{ @"labels": matches, @"width": @(width), @"height": @(height) });
        }
        VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
        request.recognitionLevel = VNRequestTextRecognitionLevelFast;
        BOOL success = pinRequestToCPU(request) && [handler performRequests:@[request] error:NULL];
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
        return writeJSON(@{ @"text": [lines componentsJoinedByString:@"\n"], @"width": @(width), @"height": @(height) });
    }
}
