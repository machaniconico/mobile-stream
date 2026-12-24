import AVKit
import React

@objc(LiveCasterTestRecordingPlayerViewManager)
final class LiveCasterTestRecordingPlayerViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool { true }
    override func view() -> UIView! { LiveCasterTestRecordingPlayerView() }
}

private final class LiveCasterTestRecordingPlayerView: UIView {
    private let controller = AVPlayerViewController()
    @objc var clipId: String? { didSet { refresh() } }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        refresh()
    }

    private func refresh() {
        controller.player?.pause()
        controller.player = nil
        controller.willMove(toParent: nil)
        controller.view.removeFromSuperview()
        controller.removeFromParent()
        guard let parent = window?.rootViewController, let store = LiveCasterTestRecordingClipStore.shared(),
              let url = LiveCasterTestRecordingPlayerSource.resolve(store: store, clipId: clipId) else { return }
        parent.addChild(controller)
        controller.allowsPictureInPicturePlayback = false
        controller.view.frame = bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(controller.view)
        controller.didMove(toParent: parent)
        let player = AVPlayer(url: url)
        player.allowsExternalPlayback = false
        controller.player = player
    }
}
