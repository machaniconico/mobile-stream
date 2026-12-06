import AVFoundation
import Foundation
import React

@objc(LiveCasterSpeech)
final class LiveCasterSpeech: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {
    private static let maximumPendingUtterances = 24
    private let synthesizer = AVSpeechSynthesizer()
    private var activeRequest: (request: SpeechRequest, utterance: AVSpeechUtterance)?
    private var requestQueue: [SpeechRequest] = []

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    @objc
    static func requiresMainQueueSetup() -> Bool {
        true
    }

    @objc(speak:rate:pitch:volume:resolver:rejecter:)
    func speak(
        _ text: String,
        rate: NSNumber,
        pitch: NSNumber,
        volume: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            resolve(false)
            return
        }

        let request = SpeechRequest(
            text: String(text.prefix(400)),
            rate: rate.doubleValue,
            pitch: pitch.doubleValue,
            volume: volume.doubleValue,
            resolve: resolve
        )
        performOnMain { [weak self] in
            guard let self else {
                request.resolve(false)
                return
            }
            guard self.requestQueue.count + (self.activeRequest == nil ? 0 : 1) < Self.maximumPendingUtterances else {
                reject("speech_queue_full", "Text-to-speech queue is full", nil)
                return
            }
            self.requestQueue.append(request)
            self.drainQueue()
        }
    }

    @objc(stop:rejecter:)
    func stop(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        performOnMain { [weak self] in
            guard let self else {
                resolve(true)
                return
            }
            self.requestQueue.forEach { request in request.resolve(false) }
            self.requestQueue.removeAll()
            let activeRequest = self.activeRequest?.request
            self.activeRequest = nil
            activeRequest?.resolve(false)
            let needsStop = activeRequest != nil || self.synthesizer.isSpeaking
            let acknowledged = !needsStop || self.synthesizer.stopSpeaking(at: .immediate) || !self.synthesizer.isSpeaking
            resolve(acknowledged)
        }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        completeOnMain(utterance, completed: true)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        completeOnMain(utterance, completed: false)
    }

    private func completeOnMain(_ utterance: AVSpeechUtterance, completed: Bool) {
        let callback = SpeechCallback(utterance: utterance)
        performOnMain { [weak self] in
            self?.completeActiveRequest(callback.utterance, completed: completed)
        }
    }

    private func drainQueue() {
        dispatchPrecondition(condition: .onQueue(.main))
        guard activeRequest == nil, !synthesizer.isSpeaking, !requestQueue.isEmpty else {
            return
        }

        let request = requestQueue.removeFirst()
        let utterance = AVSpeechUtterance(string: request.text)
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * Float(clamp(request.rate, min: 0.5, max: 1.5))
        utterance.pitchMultiplier = Float(clamp(request.pitch, min: 0.5, max: 1.5))
        utterance.volume = Float(clamp(request.volume, min: 0, max: 1))
        utterance.voice = AVSpeechSynthesisVoice(language: Locale.preferredLanguages.first ?? "en-US")
        activeRequest = (request, utterance)
        synthesizer.speak(utterance)
    }

    private func completeActiveRequest(_ utterance: AVSpeechUtterance, completed: Bool) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let activeRequest else {
            drainQueue()
            return
        }
        guard activeRequest.utterance === utterance else { return }
        self.activeRequest = nil
        activeRequest.request.resolve(completed)
        drainQueue()
    }

    private func performOnMain(_ work: @escaping @Sendable () -> Void) {
        if Thread.isMainThread {
            work()
        } else {
            DispatchQueue.main.async(execute: work)
        }
    }

    private func clamp(_ value: Double, min: Double, max: Double) -> Double {
        Swift.max(min, Swift.min(max, value.isFinite ? value : min))
    }

    private struct SpeechRequest {
        let text: String
        let rate: Double
        let pitch: Double
        let volume: Double
        let resolve: RCTPromiseResolveBlock
    }

    // Retain the callback object across the queue hop; only compare its identity on main.
    private struct SpeechCallback: @unchecked Sendable {
        let utterance: AVSpeechUtterance
    }
}
