import ARKit
import AVFoundation
import Foundation
import React
import Vision

@objc(LiveCasterFaceTracker)
final class LiveCasterFaceTracker: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, ARSessionDelegate, RCTInvalidating {
    private typealias Coordinator = FaceTrackerSessionCoordinator<[String: Any]>
    private let sessionQueue = DispatchQueue(label: "MobileLiveCaster.faceTracker.session")
    private let visionQueue = DispatchQueue(label: "MobileLiveCaster.faceTracker.vision")
    private var coordinator: Coordinator!

    override init() {
        super.init()
        coordinator = Coordinator(
            queue: sessionQueue,
            permission: {
                switch AVCaptureDevice.authorizationStatus(for: .video) {
                case .authorized: return .authorized
                case .notDetermined: return .notDetermined
                default: return .denied
                }
            },
            requestPermission: { AVCaptureDevice.requestAccess(for: .video, completionHandler: $0) },
            openCapture: { [weak self] in
                guard let self else { throw FaceTrackerError.trackerUnavailable }
                return try self.openCapture()
            }
        )
    }

    @objc
    static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(start:resolver:rejecter:)
    func start(
        _ optionsJson: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        coordinator.start { result in
            switch result {
            case .started:
                resolve(true)
            case .cancelled:
                resolve(false)
            case .permissionDenied:
                reject("camera_permission_denied", "Camera permission is required for face tracking", nil)
            case .failed(let error):
                if case .trackerUnavailable? = error as? FaceTrackerError {
                    reject("face_tracker_unavailable", "Face tracker is unavailable", nil)
                } else {
                    reject("face_tracker_start_failed", error.localizedDescription, error)
                }
            }
        }
    }

    @objc(stop:rejecter:)
    func stop(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        coordinator.stop { resolve(true) }
    }

    @objc(getLatestFrame:rejecter:)
    func getLatestFrame(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        resolve(coordinator.readFrame())
    }

    func invalidate() {
        coordinator.stop {}
    }

    private func openCapture() throws -> Coordinator.Capture {
        if ARFaceTrackingConfiguration.isSupported {
            let arSession = ARSession()
            arSession.delegate = self
            arSession.delegateQueue = sessionQueue
            let configuration = ARFaceTrackingConfiguration()
            configuration.isLightEstimationEnabled = false
            arSession.run(configuration, options: [.resetTracking, .removeExistingAnchors])
            return Coordinator.Capture(source: arSession, started: true) {
                arSession.delegate = nil
                arSession.pause()
            }
        }

        let session = AVCaptureSession()
        let output = try configureSession(session)
        let errorObserver = NotificationCenter.default.addObserver(
            forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: nil
        ) { [weak self, weak output] _ in
            guard let output else { return }
            self?.coordinator.fail(source: output)
        }
        session.startRunning()
        return Coordinator.Capture(source: output, started: session.isRunning) {
            NotificationCenter.default.removeObserver(errorObserver)
            output.setSampleBufferDelegate(nil, queue: nil)
            session.stopRunning()
        }
    }

    private func configureSession(_ session: AVCaptureSession) throws -> AVCaptureVideoDataOutput {
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        session.sessionPreset = .vga640x480

        guard
            let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
                ?? AVCaptureDevice.default(for: .video)
        else {
            throw FaceTrackerError.cameraUnavailable
        }

        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else {
            throw FaceTrackerError.cameraInputUnavailable
        }
        session.addInput(input)

        let output = AVCaptureVideoDataOutput()
        output.alwaysDiscardsLateVideoFrames = true
        output.videoSettings = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        ]
        guard session.canAddOutput(output) else {
            throw FaceTrackerError.cameraOutputUnavailable
        }
        session.addOutput(output)
        output.setSampleBufferDelegate(self, queue: visionQueue)
        output.connection(with: .video)?.videoOrientation = .portrait
        output.connection(with: .video)?.isVideoMirrored = true

        return output
    }

    func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        guard let generation = coordinator.generation(for: output) else { return }
        let observedAt = (Date().timeIntervalSince1970 * 1000).rounded(.down)
        let request = VNDetectFaceLandmarksRequest()
        let handler = VNImageRequestHandler(cmSampleBuffer: sampleBuffer, orientation: .leftMirrored)
        let frame: [String: Any]
        do {
            try handler.perform([request])
            frame = request.results?.first.map { Self.frame(from: $0, observedAt: observedAt) }
                ?? Self.lostFrame(observedAt: observedAt)
        } catch {
            frame = Self.lostFrame(observedAt: observedAt)
        }
        coordinator.publish(frame, generation: generation)
    }

    func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
        guard let generation = coordinator.generation(for: session) else { return }
        let observedAt = (Date().timeIntervalSince1970 * 1000).rounded(.down)
        let frame = anchors.compactMap { $0 as? ARFaceAnchor }.first.map { Self.frame(from: $0, observedAt: observedAt) }
            ?? Self.lostFrame(observedAt: observedAt)
        coordinator.publish(frame, generation: generation)
    }

    func session(_ session: ARSession, didFailWithError error: Error) {
        coordinator.fail(source: session)
    }

    private static func frame(from anchor: ARFaceAnchor, observedAt: Double) -> [String: Any] {
        let pose = eulerAngles(from: anchor.transform)
        let leftBlink = blend(anchor, .eyeBlinkLeft)
        let rightBlink = blend(anchor, .eyeBlinkRight)
        let smile = (blend(anchor, .mouthSmileLeft) + blend(anchor, .mouthSmileRight)) * 0.5
        let browRaise = (
            blend(anchor, .browInnerUp) * 0.5
                + blend(anchor, .browOuterUpLeft) * 0.25
                + blend(anchor, .browOuterUpRight) * 0.25
        )
        let mouthOpen = clamp(
            blend(anchor, .jawOpen)
                + blend(anchor, .mouthFunnel) * 0.35
                + blend(anchor, .mouthPucker) * 0.2,
            min: 0,
            max: 1
        )

        return [
            "yaw": clamp(pose.yaw / 0.75, min: -1, max: 1),
            "pitch": clamp(pose.pitch / 0.65, min: -1, max: 1),
            "roll": clamp(pose.roll / 0.75, min: -1, max: 1),
            "mouthOpen": mouthOpen,
            "leftBlink": clamp(leftBlink, min: 0, max: 1),
            "rightBlink": clamp(rightBlink, min: 0, max: 1),
            "smile": clamp(smile, min: 0, max: 1),
            "browRaise": clamp(browRaise, min: 0, max: 1),
            "confidence": 0.98,
            "timestamp": observedAt
        ]
    }

    private static func frame(from observation: VNFaceObservation, observedAt: Double) -> [String: Any] {
        let yaw = clamp(observation.yaw?.doubleValue ?? centerOffset(observation.boundingBox.midX), min: -1, max: 1)
        let roll = clamp((observation.roll?.doubleValue ?? 0) / .pi, min: -1, max: 1)
        let pitch = estimatedPitch(observation)
        let mouthOpen = mouthOpenness(observation.landmarks?.outerLips)
        let leftBlink = blinkValue(observation.landmarks?.leftEye)
        let rightBlink = blinkValue(observation.landmarks?.rightEye)
        let smile = smileValue(observation.landmarks?.outerLips)
        let browRaise = clamp(max(0, -pitch) * 0.6 + 0.18, min: 0, max: 1)

        var frame: [String: Any] = [
            "yaw": yaw,
            "pitch": pitch,
            "roll": roll,
            "mouthOpen": mouthOpen,
            "leftBlink": leftBlink,
            "rightBlink": rightBlink,
            "smile": smile,
            "browRaise": browRaise,
            "confidence": Double(observation.confidence),
            "timestamp": observedAt
        ]
        if let landmarkAnalysis = landmarkAnalysis(from: observation) {
            frame["faceLandmarkAnalysis"] = landmarkAnalysis
        }
        return frame
    }

    private static func estimatedPitch(_ observation: VNFaceObservation) -> Double {
        if #available(iOS 15.0, *), let pitch = observation.pitch?.doubleValue {
            return clamp(pitch / .pi, min: -1, max: 1)
        }
        return clamp(centerOffset(observation.boundingBox.midY) * -0.85, min: -1, max: 1)
    }

    private static func mouthOpenness(_ region: VNFaceLandmarkRegion2D?) -> Double {
        guard let region, region.pointCount > 2 else {
            return 0.18
        }
        let bounds = boundsFor(region.normalizedPoints)
        return clamp((bounds.height / max(bounds.width, 0.01) - 0.22) * 1.8, min: 0, max: 1)
    }

    private static func blinkValue(_ region: VNFaceLandmarkRegion2D?) -> Double {
        guard let region, region.pointCount > 2 else {
            return 0
        }
        let bounds = boundsFor(region.normalizedPoints)
        return clamp(1 - (bounds.height / max(bounds.width, 0.01)) * 4.2, min: 0, max: 1)
    }

    private static func smileValue(_ region: VNFaceLandmarkRegion2D?) -> Double {
        guard let region, region.pointCount > 2 else {
            return 0.25
        }
        let bounds = boundsFor(region.normalizedPoints)
        return clamp((bounds.width - bounds.height * 1.7) * 1.9 + 0.25, min: 0, max: 1)
    }

    private static func landmarkAnalysis(from observation: VNFaceObservation) -> [String: Any]? {
        let box = observation.boundingBox
        guard box.width > 0, box.height > 0 else {
            return nil
        }
        let top = clamp(1 - Double(box.maxY), min: 0, max: 1)
        let height = clamp(Double(box.height), min: 0, max: 1)
        var analysis: [String: Any] = [
            "confidence": clamp(Double(observation.confidence), min: 0, max: 1),
            "faceCenter": [
                "x": clamp(Double(box.midX), min: 0, max: 1),
                "y": clamp(top + height * 0.54, min: 0, max: 1),
                "confidence": clamp(Double(observation.confidence), min: 0, max: 1)
            ],
            "hairLineY": clamp(top - height * 0.18, min: 0, max: 1),
            "shoulderLineY": clamp(top + height * 1.58, min: 0, max: 1)
        ]
        if let leftEye = centerPoint(observation.landmarks?.leftEye, in: box, confidence: Double(observation.confidence)) {
            analysis["leftEye"] = leftEye
        }
        if let rightEye = centerPoint(observation.landmarks?.rightEye, in: box, confidence: Double(observation.confidence)) {
            analysis["rightEye"] = rightEye
        }
        if let mouth = centerPoint(observation.landmarks?.outerLips, in: box, confidence: Double(observation.confidence)) {
            analysis["mouthCenter"] = mouth
        }
        return analysis
    }

    private static func centerPoint(
        _ region: VNFaceLandmarkRegion2D?,
        in box: CGRect,
        confidence: Double
    ) -> [String: Double]? {
        guard let region, region.pointCount > 0 else {
            return nil
        }
        let points = region.normalizedPoints
        let x = points.map(\.x).reduce(CGFloat(0), +) / CGFloat(points.count)
        let y = points.map(\.y).reduce(CGFloat(0), +) / CGFloat(points.count)
        let imageX = box.minX + x * box.width
        let imageY = box.minY + y * box.height
        return [
            "x": clamp(Double(imageX), min: 0, max: 1),
            "y": clamp(1 - Double(imageY), min: 0, max: 1),
            "confidence": clamp(confidence, min: 0, max: 1)
        ]
    }

    private static func boundsFor(_ points: [CGPoint]) -> CGRect {
        let xs = points.map(\.x)
        let ys = points.map(\.y)
        let minX = xs.min() ?? 0
        let maxX = xs.max() ?? 0
        let minY = ys.min() ?? 0
        let maxY = ys.max() ?? 0
        return CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
    }

    private static func centerOffset(_ value: CGFloat) -> Double {
        Double((value - 0.5) * 2)
    }

    private static func blend(_ anchor: ARFaceAnchor, _ key: ARFaceAnchor.BlendShapeLocation) -> Double {
        anchor.blendShapes[key]?.doubleValue ?? 0
    }

    private static func eulerAngles(from transform: simd_float4x4) -> (yaw: Double, pitch: Double, roll: Double) {
        let q = simd_quatf(transform)
        let x = Double(q.imag.x)
        let y = Double(q.imag.y)
        let z = Double(q.imag.z)
        let w = Double(q.real)
        let roll = atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))
        let pitchInput = clamp(2 * (w * y - z * x), min: -1, max: 1)
        let pitch = asin(pitchInput)
        let yaw = atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
        return (yaw: yaw, pitch: pitch, roll: roll)
    }

    private static func lostFrame(observedAt: Double) -> [String: Any] {
        [
            "yaw": 0,
            "pitch": 0,
            "roll": 0,
            "mouthOpen": 0,
            "leftBlink": 0,
            "rightBlink": 0,
            "smile": 0,
            "browRaise": 0,
            "confidence": 0,
            "timestamp": observedAt
        ]
    }

    private static func clamp(_ value: Double, min: Double, max: Double) -> Double {
        Swift.max(min, Swift.min(max, value.isFinite ? value : min))
    }

    private enum FaceTrackerError: LocalizedError {
        case trackerUnavailable
        case cameraUnavailable
        case cameraInputUnavailable
        case cameraOutputUnavailable

        var errorDescription: String? {
            switch self {
            case .trackerUnavailable:
                return "Face tracker is unavailable"
            case .cameraUnavailable:
                return "Front camera is unavailable"
            case .cameraInputUnavailable:
                return "Camera input cannot be attached"
            case .cameraOutputUnavailable:
                return "Camera output cannot be attached"
            }
        }
    }
}
