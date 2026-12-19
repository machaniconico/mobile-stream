import Darwin
import Foundation
import ImageIO
import React
import UIKit
import UniformTypeIdentifiers
import Vision
import zlib

private let liveCasterSceneAppGroup = "group.com.mobilelivecaster.app"

@objc(LiveCasterSceneStore)
final class LiveCasterSceneStore: NSObject, UIDocumentPickerDelegate, RCTInvalidating {
    private let fileName = "mobile-live-caster-scene.json"
    private let sceneAssetsDirectoryName = "scene-assets"
    private let reservedSceneAssetPrefixes = [
        "live2d-package-",
        "live2d-staging-",
        "scene-asset-staging-",
        "layered-rig-"
    ]
    private let sessionSummariesStore = LiveCasterDiagnosticHistoryStore(
        encryptedFileName: "mobile-live-caster-session-summaries.encrypted-v1",
        legacyFileName: "mobile-live-caster-session-summaries.json",
        historyNamespace: "session-summaries-v1"
    )
    private let validationRunsStore = LiveCasterDiagnosticHistoryStore(
        encryptedFileName: "mobile-live-caster-validation-runs.encrypted-v1",
        legacyFileName: "mobile-live-caster-validation-runs.json",
        historyNamespace: "validation-runs-v1"
    )
    private var stillImagePickerResolve: RCTPromiseResolveBlock?
    private var stillImagePickerReject: RCTPromiseRejectBlock?
    private var stillImagePickerFilenameHint = "still-image"
    private var stillImagePickerAssetKind = SceneAssetKind.stillImage
    private weak var activeDocumentPicker: UIDocumentPickerViewController?
    private let sceneAssetIOQueue = DispatchQueue(
        label: "com.mobilelivecaster.scene-assets.io",
        qos: .userInitiated
    )
    private let sceneAssetStateLock = NSLock()
    private var pendingAssetOperations: [UUID: RCTPromiseRejectBlock] = [:]
    private var live2DImportInFlight = false
    private var moduleInvalidated = false

    @objc
    static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc
    func invalidate() {
        performPromiseSettlementSynchronously {
            sceneAssetStateLock.lock()
            moduleInvalidated = true
            live2DImportInFlight = false
            let pendingRejects = Array(pendingAssetOperations.values)
            pendingAssetOperations.removeAll()
            let pendingPicker = clearStillImagePickerLocked()
            sceneAssetStateLock.unlock()

            pendingRejects.forEach { reject in
                reject("scene_store_invalidated", "The scene store was invalidated", nil)
            }
            pendingPicker?.controller?.dismiss(animated: false)
            pendingPicker?.reject("scene_store_invalidated", "The scene store was invalidated", nil)
        }
    }

    @objc(saveScene:resolver:rejecter:)
    func saveScene(
        _ sceneJson: String,
        resolver resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        guard let data = sceneJson.data(using: .utf8), let url = sceneURL() else {
            reject("scene_store_encode_failed", "Scene could not be encoded as UTF-8", nil)
            return
        }

        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
            resolve(true)
        } catch {
            reject("scene_store_save_failed", "Scene save failed", error)
        }
    }

    @objc(loadScene:rejecter:)
    func loadScene(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        guard let url = sceneURL() else {
            resolve(nil)
            return
        }

        guard FileManager.default.fileExists(atPath: url.path) else {
            resolve(nil)
            return
        }

        do {
            resolve(try String(contentsOf: url, encoding: .utf8))
        } catch {
            reject("scene_store_load_failed", "Scene load failed", error)
        }
    }

    @objc(clearScene:rejecter:)
    func clearScene(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        guard let url = sceneURL(), FileManager.default.fileExists(atPath: url.path) else {
            resolve(true)
            return
        }

        do {
            try FileManager.default.removeItem(at: url)
            resolve(true)
        } catch {
            reject("scene_store_clear_failed", "Scene clear failed", error)
        }
    }

    @objc(prepareStillImageAsset:filenameHint:resolver:rejecter:)
    func prepareStillImageAsset(
        _ sourceURI: String,
        filenameHint: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let trimmedURI = sourceURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedURI.isEmpty else {
            reject("scene_asset_empty_uri", "Still-image asset URI is empty", nil)
            return
        }

        guard let sourceURL = localSourceURL(trimmedURI) else {
            reject("scene_asset_unsupported_uri", "Still-image asset must be a file URL or absolute path on iOS", nil)
            return
        }

        enqueueSceneAssetCopy(
            sourceURL: sourceURL,
            filenameHint: filenameHint,
            assetKind: .stillImage,
            resolve: resolve,
            reject: reject
        )
    }

    @objc(pickStillImageAsset:resolver:rejecter:)
    func pickStillImageAsset(
        _ filenameHint: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        presentSceneAssetPicker(
            filenameHint: filenameHint,
            fallbackFilename: "still-image",
            assetKind: .stillImage,
            contentTypes: [.image],
            busyMessage: "A still-image picker is already open",
            unavailableMessage: "No view controller is available to present the image picker",
            resolve: resolve,
            reject: reject
        )
    }

    @objc(prepareVrmModelAsset:filenameHint:resolver:rejecter:)
    func prepareVrmModelAsset(
        _ sourceURI: String,
        filenameHint: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let trimmedURI = sourceURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedURI.isEmpty else {
            reject("scene_asset_empty_uri", "VRM model asset URI is empty", nil)
            return
        }

        guard let sourceURL = localSourceURL(trimmedURI) else {
            reject("scene_asset_unsupported_uri", "VRM model asset must be a file URL or absolute path on iOS", nil)
            return
        }

        enqueueSceneAssetCopy(
            sourceURL: sourceURL,
            filenameHint: filenameHint,
            assetKind: .vrmModel,
            resolve: resolve,
            reject: reject
        )
    }

    @objc(pickVrmModelAsset:resolver:rejecter:)
    func pickVrmModelAsset(
        _ filenameHint: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        presentSceneAssetPicker(
            filenameHint: filenameHint,
            fallbackFilename: "avatar.vrm",
            assetKind: .vrmModel,
            contentTypes: [
                UTType(filenameExtension: "vrm") ?? .data,
                UTType(filenameExtension: "glb") ?? .data
            ],
            busyMessage: "A scene asset picker is already open",
            unavailableMessage: "No view controller is available to present the VRM model picker",
            resolve: resolve,
            reject: reject
        )
    }

    @objc(prepareLive2DModelAsset:filenameHint:resolver:rejecter:)
    func prepareLive2DModelAsset(
        _ sourceURI: String,
        filenameHint: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let trimmedURI = sourceURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedURI.isEmpty else {
            reject("scene_asset_empty_uri", "Live2D model package URI is empty", nil)
            return
        }

        guard let sourceURL = localSourceURL(trimmedURI) else {
            reject("scene_asset_unsupported_uri", "Live2D model package must be a file URL or absolute directory on iOS", nil)
            return
        }

        enqueueLive2DModelPackageImport(
            sourceURL: sourceURL,
            filenameHint: filenameHint,
            resolve: resolve,
            reject: reject
        )
    }

    @objc(pickLive2DModelAsset:resolver:rejecter:)
    func pickLive2DModelAsset(
        _ filenameHint: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        presentSceneAssetPicker(
            filenameHint: filenameHint,
            fallbackFilename: "live2d-model",
            assetKind: .live2DModelPackage,
            contentTypes: [.folder],
            busyMessage: "A scene asset picker is already open",
            unavailableMessage: "No view controller is available to present the Live2D model picker",
            resolve: resolve,
            reject: reject
        )
    }

    @objc(discardLive2DModelAsset:resolver:rejecter:)
    func discardLive2DModelAsset(
        _ modelJsonURI: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard
            let modelJsonURL = localSourceURL(modelJsonURI.trimmingCharacters(in: .whitespacesAndNewlines)),
            let destinationDirectory = sceneAssetsURL()
        else {
            resolve(false)
            return
        }
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: false) else {
            reject("scene_asset_cleanup_unavailable", "Live2D model package cleanup is unavailable", nil)
            return
        }
        sceneAssetIOQueue.async { [self] in
            do {
                let removed = try LiveCasterLive2DModelPackage.discardImportedPackage(
                    modelJsonURL: modelJsonURL,
                    from: destinationDirectory
                )
                completeAssetOperation(operationID) { resolve(removed) }
            } catch {
                completeAssetOperation(operationID) {
                    reject("scene_asset_cleanup_failed", "Live2D model package cleanup failed", error)
                }
            }
        }
    }

    @objc(prepareLayeredRigPackage:retainPackageIds:resolver:rejecter:)
    func prepareLayeredRigPackage(
        _ sourceURI: String,
        retainPackageIds: [Any],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard LiveCasterLayeredRigFeature.isEnabled else {
            reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build", nil)
            return
        }
        let trimmedURI = sourceURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedURI.isEmpty, let sourceURL = localSourceURL(trimmedURI) else {
            reject("layered_rig_source_untrusted", "Layered rig package must use a local file URL", nil)
            return
        }
        stageLayeredRigPackage(
            input: .package(sourceURL, zipOnly: false),
            requestedRetainedPackageIDs: Self.layeredRigRetainIDs(retainPackageIds),
            resolve: resolve,
            reject: reject
        )
    }

    @objc(discardLayeredRigPackage:resolver:rejecter:)
    func discardLayeredRigPackage(
        _ packageId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let sceneAssetsDirectory = sceneAssetsURL() else {
            reject("layered_rig_storage_unavailable", "App Group scene asset storage is unavailable", nil)
            return
        }
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: false) else {
            reject("layered_rig_import_failed", "Layered rig package cleanup is unavailable", nil)
            return
        }
        sceneAssetIOQueue.async { [self] in
            do {
                let removed = try LiveCasterLayeredRigPackageStaging.discard(
                    packageID: packageId,
                    sceneAssetsDirectory: sceneAssetsDirectory
                )
                completeAssetOperation(operationID) { resolve(removed) }
            } catch {
                let failure = Self.layeredRigRejection(for: error)
                completeAssetOperation(operationID) {
                    reject(failure.code, failure.message, error)
                }
            }
        }
    }

    @objc(pickLayeredRigPackage:resolver:rejecter:)
    func pickLayeredRigPackage(
        _ retainPackageIds: [Any],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        pickLayeredRigSource(retainPackageIds, contentType: .folder, resolve: resolve, reject: reject)
    }

    @objc(pickLayeredRigZipPackage:resolver:rejecter:)
    func pickLayeredRigZipPackage(
        _ retainPackageIds: [Any],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        pickLayeredRigSource(retainPackageIds, contentType: .zip, resolve: resolve, reject: reject)
    }

    @objc(pickLayeredRigIllustration:rejecter:)
    func pickLayeredRigIllustration(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard LiveCasterLayeredRigFeature.isEnabled else {
            reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build", nil)
            return
        }
        presentSceneAssetPicker(
            filenameHint: "layered-rig-illustration",
            fallbackFilename: "layered-rig-illustration",
            assetKind: .layeredRigIllustration,
            contentTypes: [.png, .jpeg],
            busyMessage: "A scene asset picker is already open",
            unavailableMessage: "No view controller is available to present the layered rig illustration picker",
            resolve: resolve,
            reject: reject
        )
    }

    @objc(stageGeneratedLayeredRigZip:retainPackageIds:resolver:rejecter:)
    func stageGeneratedLayeredRigZip(
        _ zipBase64: String,
        retainPackageIds: [Any],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard LiveCasterLayeredRigFeature.isEnabled else {
            reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build", nil)
            return
        }
        stageLayeredRigPackage(
            input: .generatedZip(zipBase64),
            requestedRetainedPackageIDs: Self.layeredRigRetainIDs(retainPackageIds),
            resolve: resolve,
            reject: reject
        )
    }

    @objc(predictLayeredRigForegroundPrior:resolver:rejecter:)
    func predictLayeredRigForegroundPrior(
        _ requestJson: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard LiveCasterLayeredRigFeature.isEnabled else {
            reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build", nil)
            return
        }
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: false) else {
            reject("scene_store_invalidated", "The scene store was invalidated", nil)
            return
        }
        sceneAssetIOQueue.async { [self] in
            guard isAssetOperationActive(operationID) else { return }
            do {
                let responseJson = try LiveCasterLayeredRigMlSegmentationBridge().predictForegroundPrior(requestJson)
                completeAssetOperation(operationID) { resolve(responseJson) }
            } catch {
                typealias Failure = LiveCasterLayeredRigMlSegmentationBridge.Failure
                let failure = (error as? Failure) ?? .inferenceFailed
                completeAssetOperation(operationID) {
                    reject(failure.rawValue, "Layered rig foreground prior prediction failed", nil)
                }
            }
        }
    }

    private func pickLayeredRigSource(
        _ retainPackageIds: [Any],
        contentType: UTType,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard LiveCasterLayeredRigFeature.isEnabled else {
            reject("layered_rig_feature_disabled", "Layered rig sources are disabled in this build", nil)
            return
        }
        presentSceneAssetPicker(
            filenameHint: "layered-rig",
            fallbackFilename: "layered-rig",
            assetKind: .layeredRigPackage(
                retainPackageIDs: Self.layeredRigRetainIDs(retainPackageIds),
                zipOnly: contentType == .zip
            ),
            contentTypes: [contentType],
            busyMessage: "A scene asset picker is already open",
            unavailableMessage: "No view controller is available to present the layered rig package picker",
            resolve: resolve,
            reject: reject
        )
    }

    private static func layeredRigRetainIDs(_ raw: [Any]) -> Set<String> {
        Set(raw.compactMap { $0 as? String }.filter { BroadcastLayeredRigSourcePayload.isValidPackageID($0) })
    }

    private func stageLayeredRigPackage(
        input: LayeredRigPackageInput,
        requestedRetainedPackageIDs: Set<String>,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let sceneAssetsDirectory = sceneAssetsURL() else {
            reject("layered_rig_storage_unavailable", "App Group scene asset storage is unavailable", nil)
            return
        }
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: false) else {
            reject("layered_rig_import_failed", "Layered rig package import is unavailable", nil)
            return
        }

        sceneAssetIOQueue.async { [self] in
            let shouldContinue = { [weak self] in self?.isAssetOperationActive(operationID) == true }
            guard shouldContinue() else { return }
            do {
                let staged = try withLayeredRigPackageURL(input, shouldContinue: shouldContinue) { sourceURL, zipOnly in
                    if !FileManager.default.fileExists(atPath: sceneAssetsDirectory.path) {
                        try? FileManager.default.createDirectory(at: sceneAssetsDirectory, withIntermediateDirectories: true)
                    }
                    return try Self.withCoordinatedLayeredRigDirectory(
                        sourceURL,
                        zipOnly: zipOnly,
                        shouldContinue: shouldContinue
                    ) { directory in
                        try LiveCasterLayeredRigPackageStaging.stage(
                            sourceDirectory: directory,
                            sceneAssetsDirectory: sceneAssetsDirectory,
                            retainPackageIDs: {
                                requestedRetainedPackageIDs.union(LiveCasterLayeredRigBroadcastRetention.packageIDs())
                            },
                            retentionLock: LiveCasterLayeredRigBroadcastRetention.lock,
                            shouldContinue: shouldContinue
                        )
                    }
                }
                completeAssetOperation(operationID) {
                    resolve(["packageId": staged.packageID, "packageHash": staged.packageHash])
                }
            } catch {
                let failure = Self.layeredRigRejection(for: error)
                completeAssetOperation(operationID) {
                    switch input {
                    case .package:
                        reject(failure.code, failure.message, error is LayeredRigIngressError ? nil : error)
                    case .generatedZip:
                        reject(failure.code, failure.message, nil)
                    }
                }
            }
        }
    }

    private func withLayeredRigPackageURL<T>(
        _ input: LayeredRigPackageInput,
        shouldContinue: () -> Bool,
        _ stage: (URL, Bool) throws -> T
    ) throws -> T {
        switch input {
        case .package(let sourceURL, let zipOnly):
            return try withLayeredRigReadAccess(sourceURL) { try stage(sourceURL, zipOnly) }
        case .generatedZip(let base64):
            let data = try LayeredRigIngress.decodeGeneratedZip(base64)
            guard shouldContinue() else {
                throw LiveCasterLayeredRigPackageStaging.StagingError(code: LiveCasterLayeredRigPackageStaging.cancelledCode)
            }
            let scratchDirectory = FileManager.default.temporaryDirectory
                .appendingPathComponent("generated-layered-rig-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(
                at: scratchDirectory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700]
            )
            defer { try? FileManager.default.removeItem(at: scratchDirectory) }
            let scratchURL = scratchDirectory.appendingPathComponent("package.zip", isDirectory: false)
            try data.write(to: scratchURL, options: .withoutOverwriting)
            return try stage(scratchURL, true)
        }
    }

    private func withLayeredRigReadAccess<T>(_ sourceURL: URL, _ read: () throws -> T) throws -> T {
        let accessGranted = sourceURL.startAccessingSecurityScopedResource()
        defer {
            if accessGranted {
                sourceURL.stopAccessingSecurityScopedResource()
            }
        }
        guard accessGranted || isAppOwnedSourceURL(sourceURL) else {
            throw LayeredRigIngressError.untrustedSource
        }
        return try read()
    }

    private static func withCoordinatedLayeredRigDirectory<T>(
        _ url: URL,
        zipOnly: Bool,
        shouldContinue: () -> Bool,
        stage: (URL) throws -> T
    ) throws -> T {
        typealias Staging = LiveCasterLayeredRigPackageStaging
        return try withCoordinatedLayeredRigRead(url) { coordinatedURL in
            guard shouldContinue() else { throw Staging.StagingError(code: Staging.cancelledCode) }
            var info = stat()
            guard lstat(coordinatedURL.path, &info) == 0 else {
                throw Staging.StagingError(code: Staging.ioCode)
            }
            switch info.st_mode & mode_t(S_IFMT) {
            case mode_t(S_IFDIR) where !zipOnly:
                return try stage(coordinatedURL)
            case mode_t(S_IFREG):
                return try LiveCasterLayeredRigZipExtractor.withExtractedDirectory(
                    archiveURL: coordinatedURL,
                    shouldContinue: shouldContinue,
                    stage
                )
            default:
                throw Staging.StagingError(code: "E_FS_ROOT_INVALID")
            }
        }
    }

    private static func withCoordinatedLayeredRigRead<T>(_ url: URL, _ read: (URL) throws -> T) throws -> T {
        typealias Staging = LiveCasterLayeredRigPackageStaging
        let coordinator = NSFileCoordinator(filePresenter: nil)
        var coordinationError: NSError?
        var result: Result<T, Error>?
        coordinator.coordinate(readingItemAt: url, options: [.withoutChanges], error: &coordinationError) { coordinatedURL in
            result = Result { try read(coordinatedURL) }
        }
        guard coordinationError == nil, let result else { throw Staging.StagingError(code: Staging.ioCode) }
        return try result.get()
    }

    static func layeredRigRejection(for error: Error) -> (code: String, message: String) {
        if let ingressError = error as? LayeredRigIngressError {
            return ingressError.rejection
        }
        guard let stagingError = error as? LiveCasterLayeredRigPackageStaging.StagingError else {
            return ("layered_rig_import_failed", "Layered rig package import failed")
        }
        let code = stagingError.code
        switch code {
        case "E_RIG_STAGE_SOURCE_CHANGED", "E_RIG_STAGE_SOURCE_INVALID", "E_RIG_STAGE_PACKAGE_ID":
            return ("layered_rig_package_invalid", code)
        case "E_RIG_STAGE_ROOT_INVALID":
            return ("layered_rig_storage_unavailable", code)
        case "E_RIG_STAGE_QUOTA":
            return ("layered_rig_storage_quota", code)
        case "E_RIG_STAGE_CANCELLED":
            return ("layered_rig_import_cancelled", code)
        case "E_RIG_STAGE_IO":
            return ("layered_rig_import_failed", code)
        default:
            if code.hasPrefix("E_RIG_STAGE_") {
                return ("layered_rig_import_failed", code)
            }
            return ("layered_rig_package_invalid", code)
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        performPromiseSettlementSynchronously {
            guard let pending = takeStillImagePicker(matching: controller) else {
                return
            }
            pending.resolve(nil)
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        performPromiseSettlementSynchronously {
            guard let pending = takeStillImagePicker(matching: controller) else {
                return
            }
            guard let sourceURL = urls.first else {
                pending.resolve(nil)
                return
            }

            switch pending.assetKind {
            case .live2DModelPackage:
                enqueueLive2DModelPackageImport(
                    sourceURL: sourceURL,
                    filenameHint: pending.filenameHint,
                    resolve: pending.resolve,
                    reject: pending.reject
                )
            case .layeredRigPackage(let requestedRetainedPackageIDs, let zipOnly):
                stageLayeredRigPackage(
                    input: .package(sourceURL, zipOnly: zipOnly),
                    requestedRetainedPackageIDs: requestedRetainedPackageIDs,
                    resolve: pending.resolve,
                    reject: pending.reject
                )
            case .layeredRigIllustration:
                enqueueLayeredRigIllustrationRead(sourceURL, resolve: pending.resolve, reject: pending.reject)
            case .stillImage, .vrmModel:
                enqueueSceneAssetCopy(
                    sourceURL: sourceURL,
                    filenameHint: pending.filenameHint,
                    assetKind: pending.assetKind,
                    resolve: pending.resolve,
                    reject: pending.reject
                )
            }
        }
    }

    private func enqueueLayeredRigIllustrationRead(
        _ sourceURL: URL,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: false) else {
            reject("scene_asset_picker_unavailable", "The scene store is no longer available", nil)
            return
        }
        sceneAssetIOQueue.async { [self] in
            guard isAssetOperationActive(operationID) else { return }
            do {
                let snapshot = try withLayeredRigReadAccess(sourceURL) {
                    try Self.withCoordinatedLayeredRigRead(sourceURL, LayeredRigIngress.readIllustration)
                }
                guard isAssetOperationActive(operationID) else { return }
                let illustration = try LayeredRigIngress.decodeIllustration(snapshot)
                completeAssetOperation(operationID) { resolve(illustration) }
            } catch {
                let ingressError = (error as? LayeredRigIngressError) ?? .invalidIllustration
                let failure = (ingressError == .untrustedSource ? .invalidIllustration : ingressError).rejection
                completeAssetOperation(operationID) { reject(failure.code, failure.message, nil) }
            }
        }
    }

    @objc(analyzeStillImageAsset:resolver:rejecter:)
    func analyzeStillImageAsset(
        _ sourceURI: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let trimmedURI = sourceURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedURI.isEmpty, let sourceURL = localSourceURL(trimmedURI) else {
            resolve(nil)
            return
        }
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: false) else {
            reject("scene_asset_analysis_unavailable", "Still-image analysis is unavailable", nil)
            return
        }
        sceneAssetIOQueue.async { [self] in
            autoreleasepool {
                guard isAssetOperationActive(operationID) else {
                    return
                }
                guard let image = UIImage(contentsOfFile: sourceURL.path), let result = analyzeStillImage(image) else {
                    completeAssetOperation(operationID) { resolve(nil) }
                    return
                }
                do {
                    let data = try JSONSerialization.data(withJSONObject: result, options: [])
                    completeAssetOperation(operationID) {
                        resolve(String(data: data, encoding: .utf8))
                    }
                } catch {
                    completeAssetOperation(operationID) {
                        reject("scene_asset_analysis_failed", "Still-image asset analysis failed", error)
                    }
                }
            }
        }
    }

    @objc(saveSessionSummaries:resolver:rejecter:)
    func saveSessionSummaries(
        _ summariesJson: String,
        resolver resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            try sessionSummariesStore.save(summariesJson)
            resolve(true)
        } catch {
            reject("session_summary_store_save_failed", "Session summaries save failed", error)
        }
    }

    @objc(loadSessionSummaries:rejecter:)
    func loadSessionSummaries(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            resolve(try sessionSummariesStore.load())
        } catch {
            reject("session_summary_store_load_failed", "Session summaries load failed", error)
        }
    }

    @objc(clearSessionSummaries:rejecter:)
    func clearSessionSummaries(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            try sessionSummariesStore.clear()
            resolve(true)
        } catch {
            reject("session_summary_store_clear_failed", "Session summaries clear failed", error)
        }
    }

    @objc(saveValidationRuns:resolver:rejecter:)
    func saveValidationRuns(
        _ runsJson: String,
        resolver resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            try validationRunsStore.save(runsJson)
            resolve(true)
        } catch {
            reject("validation_run_store_save_failed", "Validation runs save failed", error)
        }
    }

    @objc(loadValidationRuns:rejecter:)
    func loadValidationRuns(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            resolve(try validationRunsStore.load())
        } catch {
            reject("validation_run_store_load_failed", "Validation runs load failed", error)
        }
    }

    @objc(clearValidationRuns:rejecter:)
    func clearValidationRuns(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            try validationRunsStore.clear()
            resolve(true)
        } catch {
            reject("validation_run_store_clear_failed", "Validation runs clear failed", error)
        }
    }

    private func sceneURL() -> URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.appendingPathComponent(fileName)
    }

    private func sceneAssetsURL() -> URL? {
        FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: liveCasterSceneAppGroup)?
            .appendingPathComponent(sceneAssetsDirectoryName, isDirectory: true)
    }

    private func localSourceURL(_ rawURI: String) -> URL? {
        if let url = URL(string: rawURI), url.isFileURL {
            return url
        }
        if rawURI.hasPrefix("/") {
            return URL(fileURLWithPath: rawURI)
        }
        return nil
    }

    private func isAppOwnedSourceURL(_ sourceURL: URL) -> Bool {
        let candidate = sourceURL.standardizedFileURL.resolvingSymlinksInPath().path
        var roots = [URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)]
        if let appGroupRoot = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: liveCasterSceneAppGroup
        ) {
            roots.append(appGroupRoot)
        }
        return roots.contains { root in
            let rootPath = root.standardizedFileURL.resolvingSymlinksInPath().path
            return candidate == rootPath || candidate.hasPrefix(rootPath + "/")
        }
    }

    private func sceneAssetDestinationFileName(sourceURL: URL, filenameHint: String, assetKind: SceneAssetKind) throws -> String {
        let sourceExtension = sourceURL.pathExtension.trimmingCharacters(in: .whitespacesAndNewlines)
        let hintExtension = URL(fileURLWithPath: filenameHint).pathExtension.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidateExtension = sourceExtension.isEmpty ? hintExtension : sourceExtension
        let allowedExtensionCharacters = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789")
        let sanitizedExtension = candidateExtension
            .lowercased()
            .unicodeScalars
            .filter { allowedExtensionCharacters.contains($0) }
            .prefix(16)
            .map(String.init)
            .joined()
        let fileExtension = sanitizedExtension.isEmpty ? assetKind.fallbackExtension : sanitizedExtension
        if assetKind == .vrmModel && fileExtension != "vrm" && fileExtension != "glb" {
            throw LiveCasterSceneStoreError.unsupportedVrmModelExtension
        }
        let sourceBaseName = sourceURL.deletingPathExtension().lastPathComponent
        let hintBaseName = URL(fileURLWithPath: filenameHint).deletingPathExtension().lastPathComponent
        let rawBaseName = sanitizedAssetFileComponent(
            sourceBaseName.isEmpty ? hintBaseName : sourceBaseName,
            fallback: assetKind.fallbackBaseName
        )
        let safeBaseName = reservedSceneAssetPrefixes.contains { prefix in
            rawBaseName.lowercased().hasPrefix(prefix)
        } ? "asset-\(rawBaseName)" : rawBaseName
        return "\(safeBaseName)-\(UUID().uuidString).\(fileExtension)"
    }

    private func copySceneAsset(
        sourceURL: URL,
        filenameHint: String,
        assetKind: SceneAssetKind,
        operationID: UUID
    ) throws -> URL {
        guard let destinationDirectory = sceneAssetsURL() else {
            throw LiveCasterSceneStoreError.appGroupUnavailable
        }

        let accessGranted = sourceURL.startAccessingSecurityScopedResource()
        defer {
            if accessGranted {
                sourceURL.stopAccessingSecurityScopedResource()
            }
        }
        guard accessGranted || isAppOwnedSourceURL(sourceURL) else {
            throw LiveCasterSceneStoreError.untrustedSceneAssetSource
        }

        let destinationFileName = try sceneAssetDestinationFileName(
            sourceURL: sourceURL,
            filenameHint: filenameHint,
            assetKind: assetKind
        )
        let coordinator = NSFileCoordinator(filePresenter: nil)
        var coordinationError: NSError?
        var copyResult: Result<URL, Error>?
        coordinator.coordinate(
            readingItemAt: sourceURL,
            options: [.withoutChanges],
            error: &coordinationError
        ) { coordinatedURL in
            copyResult = Result {
                try LiveCasterSceneAssetFile.copy(
                    from: coordinatedURL,
                    into: destinationDirectory,
                    destinationFileName: destinationFileName,
                    maximumBytes: assetKind.maximumBytes,
                    shouldContinue: { [weak self] in
                        self?.isAssetOperationActive(operationID) == true
                    }
                )
            }
        }
        if let coordinationError {
            throw coordinationError
        }
        guard let copyResult else {
            throw LiveCasterSceneStoreError.sourceMissing
        }
        return try copyResult.get()
    }

    private func enqueueSceneAssetCopy(
        sourceURL: URL,
        filenameHint: String,
        assetKind: SceneAssetKind,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: false) else {
            reject("scene_asset_copy_unavailable", "\(assetKind.label) asset copy is unavailable", nil)
            return
        }
        sceneAssetIOQueue.async { [self] in
            do {
                let destinationURL = try copySceneAsset(
                    sourceURL: sourceURL,
                    filenameHint: filenameHint,
                    assetKind: assetKind,
                    operationID: operationID
                )
                let settled = completeAssetOperation(operationID) {
                    resolve(destinationURL.absoluteString)
                }
                if !settled {
                    discardCopiedSceneAsset(destinationURL)
                }
            } catch {
                completeAssetOperation(operationID) {
                    reject("scene_asset_copy_failed", "\(assetKind.label) asset copy failed", error)
                }
            }
        }
    }

    private func discardCopiedSceneAsset(_ assetURL: URL) {
        guard let destinationDirectory = sceneAssetsURL() else {
            return
        }
        let destination = destinationDirectory.standardizedFileURL.resolvingSymlinksInPath()
        let candidate = assetURL.standardizedFileURL.resolvingSymlinksInPath()
        guard candidate.deletingLastPathComponent().path == destination.path else {
            return
        }
        try? FileManager.default.removeItem(at: candidate)
    }

    private func copyLive2DModelPackage(
        sourceURL: URL,
        filenameHint: String,
        operationID: UUID
    ) throws -> URL {
        guard let destinationDirectory = sceneAssetsURL() else {
            throw LiveCasterSceneStoreError.appGroupUnavailable
        }

        let accessGranted = sourceURL.startAccessingSecurityScopedResource()
        defer {
            if accessGranted {
                sourceURL.stopAccessingSecurityScopedResource()
            }
        }
        guard accessGranted || isAppOwnedSourceURL(sourceURL) else {
            throw LiveCasterSceneStoreError.untrustedLive2DSource
        }

        let coordinator = NSFileCoordinator(filePresenter: nil)
        var coordinationError: NSError?
        var importResult: Result<URL, Error>?
        coordinator.coordinate(
            readingItemAt: sourceURL,
            options: [.withoutChanges],
            error: &coordinationError
        ) { coordinatedURL in
            importResult = Result {
                try LiveCasterLive2DModelPackage.importPackage(
                    from: coordinatedURL,
                    into: destinationDirectory,
                    filenameHint: filenameHint,
                    shouldContinue: { [weak self] in
                        self?.isAssetOperationActive(operationID) == true
                    }
                )
            }
        }
        if let coordinationError {
            throw coordinationError
        }
        guard let importResult else {
            throw LiveCasterSceneStoreError.sourceMissing
        }
        return try importResult.get()
    }

    private func enqueueLive2DModelPackageImport(
        sourceURL: URL,
        filenameHint: String,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let operationID = registerAssetOperation(reject: reject, exclusiveLive2DImport: true) else {
            reject("scene_asset_import_busy", "A Live2D model package import is already running", nil)
            return
        }

        sceneAssetIOQueue.async { [self] in
            do {
                let manifestURL = try copyLive2DModelPackage(
                    sourceURL: sourceURL,
                    filenameHint: filenameHint,
                    operationID: operationID
                )
                let settled = completeAssetOperation(operationID, releaseExclusiveLive2DImport: true) {
                    resolve(manifestURL.absoluteString)
                }
                if !settled, let destinationDirectory = sceneAssetsURL() {
                    _ = try? LiveCasterLive2DModelPackage.discardImportedPackage(
                        modelJsonURL: manifestURL,
                        from: destinationDirectory
                    )
                }
            } catch {
                completeAssetOperation(operationID, releaseExclusiveLive2DImport: true) {
                    reject("scene_asset_copy_failed", "Live2D model package copy failed", error)
                }
            }
        }
    }

    private func registerAssetOperation(
        reject: @escaping RCTPromiseRejectBlock,
        exclusiveLive2DImport: Bool
    ) -> UUID? {
        sceneAssetStateLock.lock()
        defer { sceneAssetStateLock.unlock() }
        guard !moduleInvalidated, !exclusiveLive2DImport || !live2DImportInFlight else {
            return nil
        }
        if exclusiveLive2DImport {
            live2DImportInFlight = true
        }
        let operationID = UUID()
        pendingAssetOperations[operationID] = reject
        return operationID
    }

    private func isAssetOperationActive(_ operationID: UUID) -> Bool {
        sceneAssetStateLock.lock()
        defer { sceneAssetStateLock.unlock() }
        return !moduleInvalidated && pendingAssetOperations[operationID] != nil
    }

    @discardableResult
    private func completeAssetOperation(
        _ operationID: UUID,
        releaseExclusiveLive2DImport: Bool = false,
        completion: () -> Void
    ) -> Bool {
        performPromiseSettlementSynchronously {
            sceneAssetStateLock.lock()
            if releaseExclusiveLive2DImport {
                live2DImportInFlight = false
            }
            let shouldComplete = !moduleInvalidated &&
                pendingAssetOperations.removeValue(forKey: operationID) != nil
            sceneAssetStateLock.unlock()
            guard shouldComplete else {
                return false
            }
            completion()
            return true
        }
    }

    private func performPromiseSettlementSynchronously<T>(_ action: () -> T) -> T {
        if Thread.isMainThread {
            return action()
        }
        return DispatchQueue.main.sync(execute: action)
    }

    private func analyzeStillImage(_ image: UIImage) -> [String: Any]? {
        guard let sourceSize = orientedStillImagePixelSize(image) else {
            return nil
        }
        let maxAnalysisSize = 512
        let sourceWidth = sourceSize.width
        let sourceHeight = sourceSize.height
        let sourceMax = max(sourceWidth, sourceHeight)
        let scale = sourceMax > maxAnalysisSize ? CGFloat(maxAnalysisSize) / CGFloat(sourceMax) : 1
        let width = max(1, Int(round(CGFloat(sourceWidth) * scale)))
        let height = max(1, Int(round(CGFloat(sourceHeight) * scale)))
        guard let renderedImage = renderedStillImageCGImageForAnalysis(image, width: width, height: height) else {
            return nil
        }
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(
            data: &pixels,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return nil
        }
        context.interpolationQuality = .medium
        context.draw(renderedImage, in: CGRect(x: 0, y: 0, width: width, height: height))

        let sampleStep = max(1, Int(ceil(Double(max(width, height)) / 512.0)))
        let bounds = analyzeForegroundBounds(pixels: pixels, width: width, height: height, sampleStep: sampleStep)
        let imageAspectRatio = Double(width) / Double(height)
        let foregroundCoverage: Double = bounds?.foregroundCoverage ?? 0
        let confidence: Double = bounds?.confidence ?? 0
        let foregroundBounds: Any
        if let bounds {
            foregroundBounds = bounds.dictionary()
        } else {
            foregroundBounds = NSNull()
        }
        var result: [String: Any] = [
            "imageAspectRatio": imageAspectRatio,
            "imageAnalysis": [
                "imageAspectRatio": imageAspectRatio,
                "foregroundBounds": foregroundBounds,
                "foregroundCoverage": foregroundCoverage,
                "confidence": confidence
            ]
        ]
        if let landmarkAnalysis = createPixelFeatureLandmarks(pixels: pixels, width: width, height: height, sampleStep: sampleStep, bounds: bounds) {
            result["landmarkAnalysis"] = landmarkAnalysis
        }
        if let detectorInput = createVisionDetectorInput(image: renderedImage, width: width, height: height) {
            result["detectorInput"] = detectorInput
        }
        return result
    }

    private func orientedStillImagePixelSize(_ image: UIImage) -> (width: Int, height: Int)? {
        guard let cgImage = image.cgImage else {
            return nil
        }
        let swapsAxes = image.imageOrientation == .left
            || image.imageOrientation == .leftMirrored
            || image.imageOrientation == .right
            || image.imageOrientation == .rightMirrored
        let width = max(1, swapsAxes ? cgImage.height : cgImage.width)
        let height = max(1, swapsAxes ? cgImage.width : cgImage.height)
        return (width, height)
    }

    private func renderedStillImageCGImageForAnalysis(_ image: UIImage, width: Int, height: Int) -> CGImage? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let size = CGSize(width: width, height: height)
        let rendered = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        return rendered.cgImage
    }

    private func analyzeForegroundBounds(
        pixels: [UInt8],
        width: Int,
        height: Int,
        sampleStep: Int
    ) -> NativeRigBounds? {
        var minX = width
        var maxX = -1
        var minY = height
        var maxY = -1
        var foregroundSamples = 0
        var totalSamples = 0
        for y in stride(from: 0, to: height, by: sampleStep) {
            for x in stride(from: 0, to: width, by: sampleStep) {
                totalSamples += 1
                let alpha = pixels[(y * width + x) * 4 + 3]
                if alpha <= 16 {
                    continue
                }
                foregroundSamples += 1
                minX = min(minX, x)
                maxX = max(maxX, x)
                minY = min(minY, y)
                maxY = max(maxY, y)
            }
        }
        guard foregroundSamples > 0, totalSamples > 0 else {
            return nil
        }
        let left = Double(minX) / Double(width)
        let right = min(1, Double(maxX + sampleStep) / Double(width))
        let top = Double(minY) / Double(height)
        let bottom = min(1, Double(maxY + sampleStep) / Double(height))
        let boundWidth = max(0, right - left)
        let boundHeight = max(0, bottom - top)
        let foregroundCoverage = Double(foregroundSamples) / Double(totalSamples)
        return NativeRigBounds(
            left: left,
            right: right,
            top: top,
            bottom: bottom,
            width: boundWidth,
            height: boundHeight,
            foregroundCoverage: foregroundCoverage,
            confidence: clamp01(boundWidth * boundHeight > 0 ? foregroundCoverage / max(boundWidth * boundHeight, 0.01) : 0)
        )
    }

    private func createPixelFeatureLandmarks(
        pixels: [UInt8],
        width: Int,
        height: Int,
        sampleStep: Int,
        bounds: NativeRigBounds?
    ) -> [String: Any]? {
        let activeBounds = bounds ?? NativeRigBounds(
            left: 0,
            right: 1,
            top: 0,
            bottom: 1,
            width: 1,
            height: 1,
            foregroundCoverage: 1,
            confidence: 0
        )
        guard activeBounds.width >= 0.08, activeBounds.height >= 0.18 else {
            return nil
        }
        let minX = max(0, Int(activeBounds.left * Double(width)))
        let maxX = min(width - 1, Int(ceil(activeBounds.right * Double(width))))
        let minY = max(0, Int((activeBounds.top + activeBounds.height * 0.12) * Double(height)))
        let maxY = min(height - 1, Int(ceil((activeBounds.top + activeBounds.height * 0.78) * Double(height))))
        var candidates: [NativeRigFeatureCandidate] = []
        var foregroundSamples = 0
        var darkSamples = 0
        for y in stride(from: minY, through: maxY, by: sampleStep) {
            for x in stride(from: minX, through: maxX, by: sampleStep) {
                let offset = (y * width + x) * 4
                if pixels[offset + 3] <= 16 {
                    continue
                }
                foregroundSamples += 1
                let red = Double(pixels[offset])
                let green = Double(pixels[offset + 1])
                let blue = Double(pixels[offset + 2])
                let luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue
                let saturation = rgbSaturation(red: red, green: green, blue: blue)
                let darkStroke = luma <= 112
                let saturatedStroke = saturation >= 0.36 && luma <= 154
                if !darkStroke && !saturatedStroke {
                    continue
                }
                darkSamples += 1
                candidates.append(
                    NativeRigFeatureCandidate(
                        x: clamp01((Double(x) + Double(sampleStep) / 2) / Double(width)),
                        y: clamp01((Double(y) + Double(sampleStep) / 2) / Double(height)),
                        weight: clamp01((255 - luma) / 255 + saturation * 0.18)
                    )
                )
            }
        }
        guard foregroundSamples > 0, candidates.count >= 8 else {
            return nil
        }
        let centerX = activeBounds.left + activeBounds.width / 2
        let useLocalContrast = Double(darkSamples) / Double(foregroundSamples) > 0.42
        func filterCentralStrokes(_ points: [NativeRigFeatureCandidate], heightFraction: Double) -> [NativeRigFeatureCandidate] {
            let radius = activeBounds.width * 0.16
            let distance = max(1, Int((activeBounds.height * Double(height) * heightFraction).rounded()))
            func opaqueLuma(x: Int, y: Int) -> Double {
                let offset = (y * width + x) * 4
                guard pixels[offset + 3] > 16 else { return -255 }
                return 0.2126 * Double(pixels[offset]) + 0.7152 * Double(pixels[offset + 1]) + 0.0722 * Double(pixels[offset + 2])
            }
            return points.filter { point in
                guard abs(point.x - centerX) <= radius else { return false }
                let x = Int((point.x * Double(width) - Double(sampleStep) / 2).rounded())
                let y = Int((point.y * Double(height) - Double(sampleStep) / 2).rounded())
                return x >= 0 && x < width && y >= distance && y + distance < height &&
                    min(opaqueLuma(x: x, y: y - distance), opaqueLuma(x: x, y: y + distance)) - opaqueLuma(x: x, y: y) >= 35
            }
        }
        func hasGapBetweenEyes(_ points: [NativeRigFeatureCandidate], leftX: Double, rightX: Double) -> Bool {
            let sampleWidth = Double(sampleStep) / Double(width)
            let midpoint = (leftX + rightX) / 2
            let radius = max((rightX - leftX) * 0.15, sampleWidth)
            let start = midpoint - radius
            let end = midpoint + radius
            let columns = points.map { $0.x }.filter { $0 > start && $0 < end }.sorted()
            var previous = start
            for x in columns {
                if x - previous >= sampleWidth * 1.5 { return true }
                previous = x
            }
            return end - previous >= sampleWidth * 1.5
        }
        if useLocalContrast {
            candidates = filterCentralStrokes(candidates, heightFraction: 0.012)
            guard candidates.count >= 8 else { return nil }
        }
        guard let eyeLine = findFeatureLine(
            candidates: candidates,
            minY: activeBounds.top + activeBounds.height * 0.16,
            maxY: activeBounds.top + activeBounds.height * 0.52,
            imageHeight: height,
            sampleStep: sampleStep
        ) else {
            return nil
        }
        let mouthSearchTop = max(activeBounds.top + activeBounds.height * 0.36, eyeLine.y + max(0.08, activeBounds.height * 0.12))
        let mouthSearchBottom = activeBounds.top + activeBounds.height * 0.76
        let minMouthY = eyeLine.y + 0.1
        let maxMouthY = eyeLine.y + 0.34
        let leftEye = createFeaturePoint(candidates: eyeLine.candidates.filter { $0.x <= centerX })
        let rightEye = createFeaturePoint(candidates: eyeLine.candidates.filter { $0.x > centerX })
        var selectedMouthLine = findFeatureLine(
            candidates: candidates,
            minY: mouthSearchTop,
            maxY: mouthSearchBottom,
            imageHeight: height,
            sampleStep: sampleStep
        )
        var eyeMouthGap = selectedMouthLine.map { $0.y - eyeLine.y } ?? 0
        if eyeMouthGap < 0.1 || eyeMouthGap > 0.34, let leftEye, let rightEye {
            // Retry under the eye midpoint if a distant stroke wins the broad search.
            let midpoint = (leftEye.x + rightEye.x) / 2
            let radius = (rightEye.x - leftEye.x) / 5
            let minY = max(mouthSearchTop, minMouthY)
            let maxY = min(mouthSearchBottom, maxMouthY)
            selectedMouthLine = findFeatureLine(
                candidates: candidates.filter { abs($0.x - midpoint) <= radius && $0.y >= minY && $0.y <= maxY },
                minY: minY, maxY: maxY, imageHeight: height, sampleStep: sampleStep
            )
            eyeMouthGap = selectedMouthLine.map { $0.y - eyeLine.y } ?? 0
        }
        guard let mouthLine = selectedMouthLine, eyeMouthGap >= 0.1, eyeMouthGap <= 0.34 else {
            return nil
        }
        guard let mouthCenter = createFeaturePoint(candidates: mouthLine.candidates), leftEye != nil || rightEye != nil else {
            return nil
        }
        if useLocalContrast {
            guard let leftEye, let rightEye else { return nil }
            let spread = rightEye.x - leftEye.x
            let midpoint = (leftEye.x + rightEye.x) / 2
            guard spread >= activeBounds.width * 0.08, abs(mouthCenter.x - midpoint) <= spread / 3 else { return nil }
            guard hasGapBetweenEyes(eyeLine.candidates, leftX: leftEye.x, rightX: rightEye.x) else { return nil }
        }
        let eyePairSpread: Double
        if let leftEye, let rightEye {
            eyePairSpread = clamp01((rightEye.x - leftEye.x) / max(activeBounds.width * 0.28, Double.leastNonzeroMagnitude))
        } else {
            eyePairSpread = 0.45
        }
        let lineStrength = clamp01((eyeLine.weight + mouthLine.weight) / max(Double(candidates.count) * 0.34, 1))
        let score = 0.56 + lineStrength * 0.24 + eyePairSpread * 0.12 + clamp01(eyeMouthGap / 0.2) * 0.08
        let confidence = min(useLocalContrast ? 0.8 : 1, clamp01(score))
        var outputLeftEye = leftEye
        var outputRightEye = rightEye
        if !useLocalContrast, let leftEye, let rightEye, abs(mouthCenter.x - centerX) <= activeBounds.width * 0.08 {
            let central = filterCentralStrokes(eyeLine.candidates, heightFraction: 0.008)
            let leftStrokes = central.filter { $0.x <= centerX }
            let rightStrokes = central.filter { $0.x > centerX }
            let stepWidth = Double(sampleStep) / Double(width)
            if leftStrokes.count >= 2, rightStrokes.count >= 2,
               let refinedLeft = createFeaturePoint(candidates: leftStrokes),
               let refinedRight = createFeaturePoint(candidates: rightStrokes),
               refinedRight.x - refinedLeft.x >= activeBounds.width * 0.12,
               refinedLeft.x - leftEye.x >= stepWidth, rightEye.x - refinedRight.x >= stepWidth,
               abs(mouthCenter.x - (refinedLeft.x + refinedRight.x) / 2) <= (refinedRight.x - refinedLeft.x) / 4,
               hasGapBetweenEyes(central, leftX: refinedLeft.x, rightX: refinedRight.x) {
                outputLeftEye = NativeRigPoint(x: refinedLeft.x, y: leftEye.y, confidence: confidence)
                outputRightEye = NativeRigPoint(x: refinedRight.x, y: rightEye.y, confidence: confidence)
            }
        }
        var outputMouthCenter = mouthCenter
        if let leftSeed = outputLeftEye, let rightSeed = outputRightEye,
           let refined = LiveCasterStillImageAnchorRefiner.refine(
               pixels: pixels, width: width, height: height,
               leftEye: .init(x: leftSeed.x, y: leftSeed.y),
               rightEye: .init(x: rightSeed.x, y: rightSeed.y),
               mouthCenter: .init(x: mouthCenter.x, y: mouthCenter.y),
               foregroundBoundsHeight: bounds?.height,
               premultipliedAlpha: true
           ) {
            outputLeftEye = NativeRigPoint(x: refined.leftEye.x, y: refined.leftEye.y, confidence: confidence)
            outputRightEye = NativeRigPoint(x: refined.rightEye.x, y: refined.rightEye.y, confidence: confidence)
            outputMouthCenter = NativeRigPoint(x: refined.mouthCenter.x, y: refined.mouthCenter.y, confidence: confidence)
        }
        return [
            "confidence": confidence,
            "source": "pixel-features",
            "faceCenter": NativeRigPoint(
                x: mouthCenter.x,
                y: clamp(eyeLine.y + eyeMouthGap * 0.44, minValue: activeBounds.top + 0.08, maxValue: activeBounds.bottom - 0.08),
                confidence: confidence
            ).dictionary(),
            "leftEye": outputLeftEye?.withConfidence(confidence).dictionary() ?? NSNull(),
            "rightEye": outputRightEye?.withConfidence(confidence).dictionary() ?? NSNull(),
            "mouthCenter": outputMouthCenter.withConfidence(confidence).dictionary(),
            "hairLineY": clamp01(max(activeBounds.top, eyeLine.y - eyeMouthGap * 0.85)),
            "shoulderLineY": clamp01(min(activeBounds.bottom, mouthLine.y + eyeMouthGap * 1.45))
        ]
    }

    private func createVisionDetectorInput(image: CGImage, width: Int, height: Int) -> [String: Any]? {
        guard width > 0, height > 0 else {
            return nil
        }
        let request = VNDetectFaceLandmarksRequest()
        let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
        do {
            try handler.perform([request])
        } catch {
            return nil
        }
        let faces = (request.results ?? [])
            .filter { observation in observation.boundingBox.width > 0 && observation.boundingBox.height > 0 }
            .sorted { left, right in
                left.boundingBox.width * left.boundingBox.height * CGFloat(left.confidence) >
                    right.boundingBox.width * right.boundingBox.height * CGFloat(right.confidence)
            }
            .prefix(4)
            .map { observation -> [String: Any] in
                let box = observation.boundingBox
                var landmarks: [[String: Any]] = []
                if let leftEye = detectorLandmark(
                    type: "eye",
                    region: observation.landmarks?.leftEye,
                    faceBox: box,
                    width: width,
                    height: height
                ) {
                    landmarks.append(leftEye)
                }
                if let rightEye = detectorLandmark(
                    type: "eye",
                    region: observation.landmarks?.rightEye,
                    faceBox: box,
                    width: width,
                    height: height
                ) {
                    landmarks.append(rightEye)
                }
                if let mouth = detectorLandmark(
                    type: "mouth",
                    region: observation.landmarks?.outerLips,
                    faceBox: box,
                    width: width,
                    height: height
                ) {
                    landmarks.append(mouth)
                }
                return [
                    "boundingBox": [
                        "x": Double(box.minX) * Double(width),
                        "y": (1 - Double(box.maxY)) * Double(height),
                        "width": Double(box.width) * Double(width),
                        "height": Double(box.height) * Double(height)
                    ],
                    "confidence": clamp01(Double(observation.confidence)),
                    "landmarks": landmarks
                ]
            }
        guard !faces.isEmpty else {
            return nil
        }
        return ["width": width, "height": height, "faces": Array(faces)]
    }

    private func detectorLandmark(
        type: String,
        region: VNFaceLandmarkRegion2D?,
        faceBox: CGRect,
        width: Int,
        height: Int
    ) -> [String: Any]? {
        guard let region, region.pointCount > 0 else {
            return nil
        }
        let locations = region.normalizedPoints.prefix(64).map { point -> [String: Double] in
            let imageX = faceBox.minX + point.x * faceBox.width
            let imageY = faceBox.minY + point.y * faceBox.height
            return [
                "x": Double(imageX) * Double(width),
                "y": (1 - Double(imageY)) * Double(height)
            ]
        }
        return locations.isEmpty ? nil : ["type": type, "locations": locations]
    }

    private func sanitizedAssetFileComponent(_ value: String, fallback: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let sanitized = value.unicodeScalars
            .map { allowed.contains($0) ? String($0) : "-" }
            .joined()
            .trimmingCharacters(in: CharacterSet(charactersIn: "-_"))
        return sanitized.isEmpty ? fallback : String(sanitized.prefix(48))
    }

    private func presentSceneAssetPicker(
        filenameHint: String,
        fallbackFilename: String,
        assetKind: SceneAssetKind,
        contentTypes: [UTType],
        busyMessage: String,
        unavailableMessage: String,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async { [self] in
            guard let presenter = RCTPresentedViewController() else {
                reject("scene_asset_picker_unavailable", unavailableMessage, nil)
                return
            }

            let picker = UIDocumentPickerViewController(forOpeningContentTypes: contentTypes, asCopy: false)
            picker.allowsMultipleSelection = false
            picker.delegate = self
            let normalizedFilename = filenameHint.trimmingCharacters(in: .whitespacesAndNewlines)
            switch registerSceneAssetPicker(
                picker,
                filenameHint: normalizedFilename.isEmpty ? fallbackFilename : filenameHint,
                assetKind: assetKind,
                resolve: resolve,
                reject: reject
            ) {
            case .registered:
                presenter.present(picker, animated: true)
            case .busy:
                reject("scene_asset_picker_busy", busyMessage, nil)
            case .invalidated:
                reject("scene_asset_picker_unavailable", "The scene store is no longer available", nil)
            }
        }
    }

    private func registerSceneAssetPicker(
        _ controller: UIDocumentPickerViewController,
        filenameHint: String,
        assetKind: SceneAssetKind,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) -> SceneAssetPickerRegistrationResult {
        sceneAssetStateLock.lock()
        defer { sceneAssetStateLock.unlock() }
        guard !moduleInvalidated else {
            return .invalidated
        }
        guard stillImagePickerResolve == nil, stillImagePickerReject == nil, activeDocumentPicker == nil else {
            return .busy
        }
        stillImagePickerResolve = resolve
        stillImagePickerReject = reject
        stillImagePickerFilenameHint = filenameHint
        stillImagePickerAssetKind = assetKind
        activeDocumentPicker = controller
        return .registered
    }

    private func takeStillImagePicker(
        matching controller: UIDocumentPickerViewController
    ) -> PendingSceneAssetPicker? {
        sceneAssetStateLock.lock()
        defer { sceneAssetStateLock.unlock() }
        guard activeDocumentPicker === controller else {
            return nil
        }
        return clearStillImagePickerLocked()
    }

    private func clearStillImagePickerLocked() -> PendingSceneAssetPicker? {
        let controller = activeDocumentPicker
        activeDocumentPicker = nil
        guard let resolve = stillImagePickerResolve, let reject = stillImagePickerReject else {
            stillImagePickerResolve = nil
            stillImagePickerReject = nil
            stillImagePickerFilenameHint = "still-image"
            stillImagePickerAssetKind = .stillImage
            return nil
        }
        let pending = PendingSceneAssetPicker(
            resolve: resolve,
            reject: reject,
            filenameHint: stillImagePickerFilenameHint,
            assetKind: stillImagePickerAssetKind,
            controller: controller
        )
        stillImagePickerResolve = nil
        stillImagePickerReject = nil
        stillImagePickerFilenameHint = "still-image"
        stillImagePickerAssetKind = .stillImage
        return pending
    }
}

/// Build-time layered-rig feature flag (`LiveCasterLayeredRigEnabled` = `$(LIVECASTER_LAYERED_RIG_ENABLED)`).
enum LiveCasterLayeredRigFeature {
    static let infoPlistKey = "LiveCasterLayeredRigEnabled"

    static let isEnabled: Bool =
        (Bundle.main.object(forInfoDictionaryKey: infoPlistKey) as? String) == "YES"
}

/// Packages referenced by the published handoff and by scenes the extension may still be using.
enum LiveCasterLayeredRigBroadcastRetention {
    fileprivate static let lock = NSRecursiveLock()
    static let pendingAckKey = "layeredRigPendingAckPackageIDs"

    static func withLock<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    static func packageIDs() -> Set<String> {
        withLock {
            guard let defaults = UserDefaults(suiteName: liveCasterSceneAppGroup),
                  let configuration = defaults.dictionary(forKey: broadcastConfigurationKey) else { return [] }
            return packageIDs(for: configuration, runtimeState: defaults.dictionary(forKey: broadcastRuntimeStateKey))
        }
    }

    static func packageIDs(for configuration: [String: Any], runtimeState: [String: Any]?) -> Set<String> {
        var ids = packageIDs(in: configuration["renderGraph"] as? String ?? "")
        if let transitionJSON = configuration["transitionJson"] as? String,
           LiveCasterLayeredRigSceneHandoff.mayContainLayeredRig(transitionJSON),
           let transition = (try? JSONSerialization.jsonObject(with: Data(transitionJSON.utf8))) as? [String: Any],
           let outgoingNodes = transition["outgoingRenderGraph"] as? [Any] {
            ids.formUnion(packageIDs(in: outgoingNodes))
        }

        if let handoffID = configuration["handoffId"] as? String, !handoffID.isEmpty,
           let runtimeState, runtimeState["handoffId"] as? String == handoffID {
            let composition = runtimeState["sceneComposition"] as? [String: Any]
            let publishedAt = (configuration["renderGraphUpdatedAt"] as? NSNumber)?.doubleValue ?? 0
            let activeAt = (composition?["activeRenderGraphUpdatedAt"] as? NSNumber)?.doubleValue
            let status = runtimeState["status"] as? String
            let finishedAt = (runtimeState["extensionFinishedAt"] as? NSNumber)?.doubleValue ?? 0
            let stopped = (status == "idle" || status == "failed") &&
                (finishedAt > 0 || runtimeState["publisherShutdownConfirmed"] as? Bool == true)
            if stopped || (publishedAt.isFinite && publishedAt > 0 && publishedAt == activeAt) {
                return ids
            }
        }

        let pendingAck = configuration[pendingAckKey] as? [String] ?? []
        ids.formUnion(pendingAck.filter { BroadcastLayeredRigSourcePayload.isValidPackageID($0) })
        return ids
    }

    private static func packageIDs(in renderGraphJSON: String) -> Set<String> {
        guard
            LiveCasterLayeredRigSceneHandoff.mayContainLayeredRig(renderGraphJSON),
            let data = renderGraphJSON.data(using: .utf8),
            let nodes = (try? JSONSerialization.jsonObject(with: data)) as? [Any]
        else {
            return []
        }
        return packageIDs(in: nodes)
    }

    private static func packageIDs(in nodes: [Any]) -> Set<String> {
        var ids = Set<String>()
        for case let node as [String: Any] in nodes {
            guard
                node["kind"] as? String == BroadcastLayeredRigSourcePayload.kind,
                let payload = node["payload"] as? [String: Any],
                let packageID = payload["packageDirectory"] as? String,
                BroadcastLayeredRigSourcePayload.isValidPackageID(packageID)
            else {
                continue
            }
            ids.insert(packageID)
        }
        return ids
    }
}

private enum SceneAssetPickerRegistrationResult {
    case registered
    case busy
    case invalidated
}

private struct PendingSceneAssetPicker {
    let resolve: RCTPromiseResolveBlock
    let reject: RCTPromiseRejectBlock
    let filenameHint: String
    let assetKind: SceneAssetKind
    let controller: UIDocumentPickerViewController?
}

private enum LiveCasterSceneStoreError: LocalizedError {
    case appGroupUnavailable
    case sourceMissing
    case untrustedSceneAssetSource
    case untrustedLive2DSource
    case unsupportedVrmModelExtension

    var errorDescription: String? {
        switch self {
        case .appGroupUnavailable:
            return "App Group scene asset storage is unavailable"
        case .sourceMissing:
            return "Scene asset file does not exist"
        case .untrustedSceneAssetSource:
            return "External scene assets must be selected through the system picker"
        case .untrustedLive2DSource:
            return "External Live2D folders must be selected through the system folder picker"
        case .unsupportedVrmModelExtension:
            return "VRM model asset must be a .vrm or .glb file"
        }
    }
}

private enum SceneAssetKind: Equatable {
    case stillImage
    case vrmModel
    case live2DModelPackage
    case layeredRigPackage(retainPackageIDs: Set<String>, zipOnly: Bool)
    case layeredRigIllustration

    var label: String {
        switch self {
        case .stillImage:
            return "Still-image"
        case .vrmModel:
            return "VRM model"
        case .live2DModelPackage:
            return "Live2D model package"
        case .layeredRigPackage:
            return "Layered rig package"
        case .layeredRigIllustration:
            return "Layered rig illustration"
        }
    }

    var fallbackExtension: String {
        switch self {
        case .stillImage:
            return "png"
        case .vrmModel:
            return "vrm"
        case .live2DModelPackage:
            return "model3.json"
        case .layeredRigPackage:
            return "json"
        case .layeredRigIllustration:
            return "png"
        }
    }

    var fallbackBaseName: String {
        switch self {
        case .stillImage:
            return "still-image"
        case .vrmModel:
            return "avatar"
        case .live2DModelPackage:
            return "live2d-model"
        case .layeredRigPackage:
            return "layered-rig"
        case .layeredRigIllustration:
            return "layered-rig-illustration"
        }
    }

    var maximumBytes: Int64 {
        switch self {
        case .stillImage:
            return 64 * 1024 * 1024
        case .vrmModel:
            return 80 * 1024 * 1024
        case .live2DModelPackage:
            return 256 * 1024 * 1024
        case .layeredRigPackage:
            return 3 * 1024 * 1024
        case .layeredRigIllustration:
            return Int64(LayeredRigIngress.maximumSourceBytes)
        }
    }
}

private enum LayeredRigPackageInput {
    case package(URL, zipOnly: Bool)
    case generatedZip(String)
}

private enum LayeredRigIngressError: Error, Equatable {
    case untrustedSource
    case unsupportedIllustration
    case oversizedIllustration
    case invalidIllustration
    case invalidGeneratedZip
    case oversizedGeneratedZip

    var rejection: (code: String, message: String) {
        switch self {
        case .untrustedSource:
            return ("layered_rig_source_untrusted", "External layered rig packages must be selected through the system picker")
        case .unsupportedIllustration:
            return ("E_IMAGE_FORMAT", "Select a PNG or JPEG illustration")
        case .oversizedIllustration:
            return ("E_IMAGE_TOO_LARGE", "The illustration exceeds the file or pixel limit")
        case .invalidIllustration:
            return ("E_IMAGE_DECODE_FAILED", "The illustration could not be decoded")
        case .invalidGeneratedZip:
            return ("E_IMAGE_SYNTHESIS_FAILED", "The generated ZIP could not be decoded")
        case .oversizedGeneratedZip:
            return ("E_RIG_GENERATED_ZIP_TOO_LARGE", "The generated ZIP exceeds the size limit")
        }
    }
}

private enum LayeredRigIngress {
    static let maximumSourceBytes = 16 * 1024 * 1024
    private static let maximumSourceAxis = 4_096
    private static let maximumSourcePixels = 8_388_608
    private static let maximumOutputAxis = 768
    private static let maximumGeneratedZipBytes = 2_621_440
    private static let maximumGeneratedZipBase64 = 3_495_256

    static func readIllustration(_ url: URL) throws -> Data {
        let descriptor = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { throw LayeredRigIngressError.invalidIllustration }
        let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? file.close() }

        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG, metadata.st_size > 0 else {
            throw LayeredRigIngressError.invalidIllustration
        }
        guard metadata.st_size <= maximumSourceBytes else {
            throw LayeredRigIngressError.oversizedIllustration
        }

        var snapshot = Data()
        snapshot.reserveCapacity(Int(metadata.st_size))
        while let chunk = try file.read(upToCount: min(64 * 1024, maximumSourceBytes - snapshot.count + 1)),
              !chunk.isEmpty {
            guard chunk.count <= maximumSourceBytes - snapshot.count else {
                throw LayeredRigIngressError.oversizedIllustration
            }
            snapshot.append(chunk)
        }
        guard snapshot.count == metadata.st_size else { throw LayeredRigIngressError.invalidIllustration }
        return snapshot
    }

    static func decodeIllustration(_ snapshot: Data) throws -> [String: Any] {
        guard snapshot.count <= maximumSourceBytes else {
            throw LayeredRigIngressError.oversizedIllustration
        }
        let format: UTType
        if snapshot.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) {
            guard hasCompletePNGChunks(snapshot) else { throw LayeredRigIngressError.invalidIllustration }
            format = .png
        } else if snapshot.starts(with: [0xff, 0xd8, 0xff]) {
            guard hasCompleteJPEGScans(snapshot) else {
                throw LayeredRigIngressError.invalidIllustration
            }
            format = .jpeg
        } else {
            throw LayeredRigIngressError.unsupportedIllustration
        }

        guard let source = CGImageSourceCreateWithData(
            snapshot as CFData, [kCGImageSourceShouldCache: false] as CFDictionary
        ),
            CGImageSourceGetType(source) as String? == format.identifier,
            CGImageSourceGetStatus(source) == .statusComplete,
            let bounds = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let sourceWidth = bounds[kCGImagePropertyPixelWidth] as? Int, sourceWidth > 0,
            let sourceHeight = bounds[kCGImagePropertyPixelHeight] as? Int, sourceHeight > 0 else {
            throw LayeredRigIngressError.invalidIllustration
        }
        let sourceAxis = max(sourceWidth, sourceHeight)
        guard sourceAxis <= maximumSourceAxis, sourceWidth * sourceHeight <= maximumSourcePixels else {
            throw LayeredRigIngressError.oversizedIllustration
        }

        let outputAxis = min(sourceAxis, maximumOutputAxis)
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: outputAxis,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary),
              CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete,
              image.width > 0, image.height > 0, max(image.width, image.height) <= outputAxis,
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
            throw LayeredRigIngressError.invalidIllustration
        }
        let width = image.width
        let height = image.height
        var pixels = Data(count: width * height * 4)
        try pixels.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
            guard let context = CGContext(
                data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
            ) else {
                throw LayeredRigIngressError.invalidIllustration
            }
            context.setBlendMode(.copy)
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))

            // Core Graphics' bitmap rows already start at the top of the image.
            for offset in stride(from: 0, to: bytes.count, by: 4) {
                let alpha = Int(bytes[offset + 3])
                if alpha == 0 {
                    bytes[offset] = 0
                    bytes[offset + 1] = 0
                    bytes[offset + 2] = 0
                } else if alpha < 255 {
                    for channel in offset..<(offset + 3) {
                        bytes[channel] = UInt8(min(255, (Int(bytes[channel]) * 255 + alpha / 2) / alpha))
                    }
                }
            }
        }
        return ["width": width, "height": height, "rgbaBase64": pixels.base64EncodedString()]
    }

    private static func hasCompleteJPEGScans(_ snapshot: Data) -> Bool {
        snapshot.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            var offset = 2 // Skip the already matched SOI marker.
            var inScan = false
            var sawScan = false
            var hasScanData = false

            while offset < bytes.count {
                let value = bytes[offset]
                offset += 1
                if inScan && value != 0xff {
                    hasScanData = true
                    continue
                }

                guard value == 0xff else { return false }
                while offset < bytes.count && bytes[offset] == 0xff { offset += 1 }
                guard offset < bytes.count else { return false }
                let marker = bytes[offset]
                offset += 1

                if inScan && (marker == 0 || (0xd0...0xd7).contains(marker)) {
                    // A stuffed FF contributes scan data. Restart markers only delimit it.
                    if marker == 0 { hasScanData = true }
                    continue
                }
                guard !inScan || hasScanData else { return false }
                inScan = false
                if marker == 0xd9 { return sawScan } // EOI can precede metadata trailers.

                guard (0xc0...0xfe).contains(marker), !(0xd0...0xd8).contains(marker),
                      bytes.count - offset >= 2 else { return false }
                let length = (Int(bytes[offset]) << 8) | Int(bytes[offset + 1])
                guard length >= 2, length <= bytes.count - offset else { return false }
                offset += length
                if marker == 0xda { // SOS
                    inScan = true
                    sawScan = true
                    hasScanData = false
                }
            }
            return false
        }
    }

    // ImageIO can report complete status for thumbnails with missing or corrupt PNG data.
    private static func hasCompletePNGChunks(_ snapshot: Data) -> Bool {
        snapshot.withUnsafeBytes { rawBytes in
            let bytes = rawBytes.bindMemory(to: UInt8.self)
            guard let base = bytes.baseAddress else { return false }
            func uint32(at index: Int) -> UInt32 {
                UInt32(bytes[index]) << 24 | UInt32(bytes[index + 1]) << 16 |
                    UInt32(bytes[index + 2]) << 8 | UInt32(bytes[index + 3])
            }

            var offset = 8
            var hasImageData = false
            while offset <= bytes.count - 12 {
                let length = Int(uint32(at: offset))
                guard length <= bytes.count - offset - 12 else { return false }
                let type = uint32(at: offset + 4)
                let checksumOffset = offset + 8 + length
                guard crc32(0, base.advanced(by: offset + 4), uInt(length + 4)) == uint32(at: checksumOffset) else {
                    return false
                }
                offset = checksumOffset + 4
                if type == 0x49444154 { hasImageData = true } // IDAT
                if type == 0x49454E44 { // IEND
                    return hasImageData && length == 0 && offset == bytes.count
                }
            }
            return false
        }
    }

    static func decodeGeneratedZip(_ base64: String) throws -> Data {
        let bytes = base64.utf8
        let length = bytes.count
        guard length <= maximumGeneratedZipBase64 else { throw LayeredRigIngressError.oversizedGeneratedZip }
        guard length > 0, length % 4 == 0 else { throw LayeredRigIngressError.invalidGeneratedZip }

        let padding = bytes.last == 61 ? (bytes.dropLast().last == 61 ? 2 : 1) : 0
        let expectedSize = length / 4 * 3 - padding
        guard expectedSize <= maximumGeneratedZipBytes else { throw LayeredRigIngressError.oversizedGeneratedZip }

        var lastValue: UInt8 = 0
        for byte in bytes.dropLast(padding) {
            switch byte {
            case 65...90: lastValue = byte - 65
            case 97...122: lastValue = byte - 97 + 26
            case 48...57: lastValue = byte - 48 + 52
            case 43: lastValue = 62
            case 47: lastValue = 63
            default: throw LayeredRigIngressError.invalidGeneratedZip
            }
        }
        let paddingBits: UInt8 = padding == 2 ? 15 : padding == 1 ? 3 : 0
        guard lastValue & paddingBits == 0,
              let data = Data(base64Encoded: base64), data.count == expectedSize else {
            throw LayeredRigIngressError.invalidGeneratedZip
        }
        return data
    }
}

private struct NativeRigBounds {
    let left: Double
    let right: Double
    let top: Double
    let bottom: Double
    let width: Double
    let height: Double
    let foregroundCoverage: Double
    let confidence: Double

    func dictionary() -> [String: Any] {
        [
            "left": left,
            "right": right,
            "top": top,
            "bottom": bottom,
            "width": width,
            "height": height
        ]
    }
}

private struct NativeRigFeatureCandidate {
    let x: Double
    let y: Double
    let weight: Double
}

private struct NativeRigFeatureLine {
    let y: Double
    let weight: Double
    let candidates: [NativeRigFeatureCandidate]
}

private struct NativeRigPoint {
    let x: Double
    let y: Double
    let confidence: Double

    func withConfidence(_ confidence: Double) -> NativeRigPoint {
        NativeRigPoint(x: x, y: y, confidence: confidence)
    }

    func dictionary() -> [String: Any] {
        [
            "x": x,
            "y": y,
            "confidence": confidence
        ]
    }
}

private final class NativeRigFeatureRow {
    var y = 0.0
    var weight = 0.0
    var count = 0
}

private func findFeatureLine(
    candidates: [NativeRigFeatureCandidate],
    minY: Double,
    maxY: Double,
    imageHeight: Int,
    sampleStep: Int
) -> NativeRigFeatureLine? {
    var rows: [Int: NativeRigFeatureRow] = [:]
    for candidate in candidates where candidate.y >= minY && candidate.y <= maxY {
        let rowKey = Int((candidate.y * Double(imageHeight)) / Double(max(1, sampleStep)))
        let row = rows[rowKey] ?? NativeRigFeatureRow()
        row.y = (row.y * Double(row.count) + candidate.y) / Double(row.count + 1)
        row.weight += candidate.weight
        row.count += 1
        rows[rowKey] = row
    }
    guard let peak = rows.values.max(by: { $0.weight < $1.weight }) else {
        return nil
    }
    let searchedRowCount = max(1, Int(ceil(((maxY - minY) * Double(imageHeight)) / Double(max(1, sampleStep)))))
    let averageWeight = rows.values.reduce(0) { $0 + $1.weight } / Double(searchedRowCount)
    guard peak.count >= 2, peak.weight >= averageWeight * 1.45 else {
        return nil
    }
    let band = max(0.012, (Double(sampleStep) / Double(max(imageHeight, 1))) * 2.5)
    let lineCandidates = candidates.filter { abs($0.y - peak.y) <= band }
    let lineWeight = lineCandidates.reduce(0) { $0 + $1.weight }
    guard lineCandidates.count >= 2, lineWeight > 0 else {
        return nil
    }
    return NativeRigFeatureLine(
        y: lineCandidates.reduce(0) { $0 + $1.y * $1.weight } / lineWeight,
        weight: lineWeight,
        candidates: lineCandidates
    )
}

private func createFeaturePoint(candidates: [NativeRigFeatureCandidate]) -> NativeRigPoint? {
    let weight = candidates.reduce(0) { $0 + $1.weight }
    guard !candidates.isEmpty, weight > 0 else {
        return nil
    }
    return NativeRigPoint(
        x: clamp01(candidates.reduce(0) { $0 + $1.x * $1.weight } / weight),
        y: clamp01(candidates.reduce(0) { $0 + $1.y * $1.weight } / weight),
        confidence: clamp01(0.55 + min(0.4, weight / 18))
    )
}

private func rgbSaturation(red: Double, green: Double, blue: Double) -> Double {
    let maxValue = max(red, max(green, blue))
    let minValue = min(red, min(green, blue))
    return maxValue <= 0 ? 0 : clamp01((maxValue - minValue) / maxValue)
}

private func clamp01(_ value: Double) -> Double {
    clamp(value, minValue: 0, maxValue: 1)
}

private func clamp(_ value: Double, minValue: Double, maxValue: Double) -> Double {
    max(minValue, min(maxValue, value))
}
