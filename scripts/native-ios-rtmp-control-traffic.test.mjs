import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const handlerPath = "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift";
const broadcastHandler = readFileSync(handlerPath, "utf8");
const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

describe("iOS RTMP post-publish control traffic", () => {
  it.skipIf(!swiftSdk)("executes parser and control-state behavior", () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-rtmp-control-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "rtmp-control-tests");
    const declarations = [
      swiftDeclarationBlock(broadcastHandler, "struct RTMPMessage"),
      swiftDeclarationBlock(broadcastHandler, "struct RTMPIncomingChunk"),
      swiftDeclarationBlock(broadcastHandler, "struct RTMPChunkParserState"),
      swiftDeclarationBlock(broadcastHandler, "struct RTMPOutboundFlowControlState"),
      swiftDeclarationBlock(broadcastHandler, "enum RTMPOutboundAdmission"),
      swiftDeclarationBlock(broadcastHandler, "final class RTMPOutboundFlowController"),
      swiftDeclarationBlock(broadcastHandler, "enum RTMPOutboundControlResponse"),
      swiftDeclarationBlock(broadcastHandler, "struct RTMPBoundedQueue"),
      swiftDeclarationBlock(broadcastHandler, "func rtmpTimestamp32("),
      swiftDeclarationBlock(broadcastHandler, "func checkedRTMPTimestampMilliseconds("),
      swiftDeclarationBlock(broadcastHandler, "func checkedRTMPRelativeTimestampMs("),
      swiftDeclarationBlock(broadcastHandler, "struct RTMPInboundControlUpdate"),
      swiftDeclarationBlock(broadcastHandler, "struct RTMPInboundControlState"),
    ].join("\n\n");

    writeFileSync(
      mainSource,
      `import Foundation

${declarations}

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

func uint32Payload(_ value: UInt32) -> Data {
    Data([
        UInt8((value >> 24) & 0xff),
        UInt8((value >> 16) & 0xff),
        UInt8((value >> 8) & 0xff),
        UInt8(value & 0xff)
    ])
}

func peerBandwidthPayload(_ value: UInt32, _ limitType: UInt8) -> Data {
    var payload = uint32Payload(value)
    payload.append(limitType)
    return payload
}

var boundedQueue = RTMPBoundedQueue<Int>(capacity: 3)
require(boundedQueue.append(1), "bounded queue must accept its first item")
require(boundedQueue.append(2), "bounded queue must accept its second item")
require(boundedQueue.append(3), "bounded queue must fill to capacity")
require(!boundedQueue.append(4), "bounded queue must reject overflow without growing")
require(boundedQueue.count == 3, "bounded queue count must remain capped")
require(boundedQueue.popFirst() == 1, "bounded queue must preserve FIFO order")
require(boundedQueue.append(4), "bounded queue must reuse wrapped storage")
require([boundedQueue.popFirst(), boundedQueue.popFirst(), boundedQueue.popFirst()] == [2, 3, 4], "wrapped queue must remain FIFO")
require(boundedQueue.popFirst() == nil, "empty bounded queue must return nil")
require(rtmpTimestamp32(-1) == 0, "negative RTMP timestamps must clamp to zero")
require(rtmpTimestamp32(Int(UInt32.max)) == UInt32.max, "maximum RTMP timestamp must remain exact")
require(rtmpTimestamp32(Int(UInt32.max) + 1) == 0, "RTMP timestamps must wrap without trapping")
require(checkedRTMPRelativeTimestampMs(10.125, relativeTo: 10) == 125, "finite relative timestamps must remain exact")
require(checkedRTMPRelativeTimestampMs(9, relativeTo: 10) == 0, "negative relative timestamps must clamp to zero")
require(checkedRTMPRelativeTimestampMs(.nan, relativeTo: 0) == nil, "NaN timestamps must be rejected")
require(checkedRTMPRelativeTimestampMs(.infinity, relativeTo: 0) == nil, "positive infinity timestamps must be rejected")
require(checkedRTMPRelativeTimestampMs(-.infinity, relativeTo: 0) == nil, "negative infinity timestamps must be rejected")
require(
    checkedRTMPRelativeTimestampMs(.greatestFiniteMagnitude, relativeTo: .greatestFiniteMagnitude) == nil,
    "finite presentation timestamps outside the Int millisecond range must be rejected"
)
require(
    checkedRTMPRelativeTimestampMs(0, relativeTo: .greatestFiniteMagnitude) == nil,
    "finite base timestamps outside the Int millisecond range must be rejected"
)
require(
    checkedRTMPRelativeTimestampMs(.greatestFiniteMagnitude, relativeTo: -.greatestFiniteMagnitude) == nil,
    "non-finite timestamp differences must be rejected"
)
require(
    checkedRTMPRelativeTimestampMs(Double(Int.max) / 500, relativeTo: 0) == nil,
    "millisecond values outside the Int range must be rejected"
)
let wrappingRelativeTimestampSeconds = Double(UInt64(UInt32.max) + 1) / 1_000
let wrappingRelativeTimestamp = checkedRTMPRelativeTimestampMs(wrappingRelativeTimestampSeconds, relativeTo: 0)
require(wrappingRelativeTimestamp == Int(UInt32.max) + 1, "finite timestamps above UInt32.max must remain representable")
require(rtmpTimestamp32(wrappingRelativeTimestamp ?? -1) == 0, "relative RTMP timestamps must retain UInt32 wrapping")

func uint24Bytes(_ value: UInt32) -> [UInt8] {
    [
        UInt8((value >> 16) & 0xff),
        UInt8((value >> 8) & 0xff),
        UInt8(value & 0xff)
    ]
}

func type0Header(timestamp: UInt32, length: UInt32, typeId: UInt8, streamId: UInt32 = 1) -> Data {
    var bytes = uint24Bytes(timestamp)
    bytes.append(contentsOf: uint24Bytes(length))
    bytes.append(typeId)
    bytes.append(UInt8(streamId & 0xff))
    bytes.append(UInt8((streamId >> 8) & 0xff))
    bytes.append(UInt8((streamId >> 16) & 0xff))
    bytes.append(UInt8((streamId >> 24) & 0xff))
    return Data(bytes)
}

func type1Header(delta: UInt32, length: UInt32, typeId: UInt8) -> Data {
    Data(uint24Bytes(delta) + uint24Bytes(length) + [typeId])
}

func type2Header(delta: UInt32) -> Data {
    Data(uint24Bytes(delta))
}

func parseChunk(
    _ parser: inout RTMPChunkParserState,
    format: UInt8,
    chunkStreamId: Int,
    header: Data,
    extendedTimestamp: UInt32?,
    payload: [UInt8],
    chunkSize: Int = 128
) throws -> RTMPMessage? {
    let plan = try parser.prepareChunk(
        format: format,
        chunkStreamId: chunkStreamId,
        messageHeader: header,
        inboundChunkSize: chunkSize
    )
    require(
        plan.requiresExtendedTimestamp == (extendedTimestamp != nil),
        "extended timestamp presence must match the inherited chunk header"
    )
    return try parser.completeChunk(
        plan,
        extendedTimestamp: extendedTimestamp,
        payload: Data(payload)
    )
}

var state = RTMPInboundControlState()
require(state.recordReceivedBytes(60).isEmpty, "setup bytes must be retained before window negotiation")
let window = state.process(typeId: 5, payload: uint32Payload(100))
require(window.acknowledgementWindowSize == 100, "window acknowledgement size must be negotiated")
require(window.responses.isEmpty, "window must not acknowledge before the threshold")
require(state.recordReceivedBytes(39).isEmpty, "window must not acknowledge early")
require(state.recordReceivedBytes(1) == [.acknowledgement(100)], "setup and post-setup bytes must share one counter")
require(state.recordReceivedBytes(100) == [.acknowledgement(200)], "each crossed window must acknowledge cumulative bytes")
require(RTMPOutboundControlResponse.acknowledgement(0x01020304).typeId == 3, "acknowledgement must use RTMP type 3")
require(Array(RTMPOutboundControlResponse.acknowledgement(0x01020304).payload) == [1, 2, 3, 4], "ack sequence must be big endian")

let chunkSize = state.process(typeId: 1, payload: uint32Payload(4096))
require(chunkSize.inboundChunkSize == 4096, "set chunk size must update the parser")
require(state.process(typeId: 1, payload: uint32Payload(0)).inboundChunkSize == nil, "zero chunk size must be rejected")
require(state.process(typeId: 1, payload: uint32Payload(0x80000001)).inboundChunkSize == nil, "reserved chunk-size bit must be rejected")

let hardBandwidth = state.process(typeId: 6, payload: peerBandwidthPayload(2_500_000, 0))
require(hardBandwidth.peerBandwidthWindowSize == 2_500_000, "hard peer bandwidth must be accepted")
require(hardBandwidth.responses == [.windowAcknowledgementSize(2_500_000)], "peer bandwidth must be advertised with type 5")
require(RTMPOutboundControlResponse.windowAcknowledgementSize(2_500_000).typeId == 5, "window response must use RTMP type 5")
let dynamicBandwidth = state.process(typeId: 6, payload: peerBandwidthPayload(1_250_000, 2))
require(dynamicBandwidth.peerBandwidthWindowSize == 1_250_000, "dynamic bandwidth after hard must act as hard")
require(dynamicBandwidth.responses == [.windowAcknowledgementSize(1_250_000)], "changed effective bandwidth must be advertised")
let softBandwidth = state.process(typeId: 6, payload: peerBandwidthPayload(2_500_000, 1))
require(softBandwidth.peerBandwidthWindowSize == 1_250_000, "soft bandwidth must keep the smaller active limit")
require(softBandwidth.responses.isEmpty, "unchanged effective bandwidth must not be re-advertised")
let ignoredDynamic = state.process(typeId: 6, payload: peerBandwidthPayload(625_000, 2))
require(ignoredDynamic.peerBandwidthWindowSize == nil, "dynamic bandwidth after soft must be ignored")

let peerAcknowledgement = state.process(typeId: 3, payload: uint32Payload(0x01020304))
require(peerAcknowledgement.peerAcknowledgementSequence == 0x01020304, "type 3 must expose the peer acknowledgement sequence")

var flowState = RTMPOutboundFlowControlState()
flowState.setPeerBandwidthWindow(100)
let productionControlReserveBytes = 16_384
require(
    flowState.maximumReservationByteCount(
        requestedByteCount: 4_096,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes
    ) == 100,
    "writes larger than a small peer window must be segmented to that window"
)
require(
    flowState.canAdmit(
        byteCount: 100,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes
    ),
    "media must be able to fill the complete peer window"
)
flowState.recordSentBytes(100)
require(
    !flowState.canAdmit(
        byteCount: 1,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes
    ),
    "media must wait once the peer window is full"
)
require(
    flowState.canAdmit(
        byteCount: 20,
        isControlResponse: true,
        controlReserveBytes: productionControlReserveBytes
    ),
    "small control responses must retain bounded priority after media fills the window"
)
flowState.recordSentBytes(20)
require(flowState.sentButUnacknowledgedBytes == 120, "sent bytes must consume peer bandwidth")
require(flowState.recordAcknowledgement(100), "a forward peer acknowledgement must be accepted")
require(flowState.sentButUnacknowledgedBytes == 20, "peer acknowledgements must release bandwidth")
require(!flowState.recordAcknowledgement(50), "stale peer acknowledgements must be ignored")

var partiallyOccupiedFlow = RTMPOutboundFlowControlState()
partiallyOccupiedFlow.setPeerBandwidthWindow(100)
partiallyOccupiedFlow.recordSentBytes(40)
require(
    partiallyOccupiedFlow.maximumReservationByteCount(
        requestedByteCount: 4_096,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes
    ) == 60,
    "segmentation must use the remaining peer-window capacity instead of waiting for a full window"
)

var wrappingFlow = RTMPOutboundFlowControlState()
wrappingFlow.recordSentBytes(Int(UInt64(UInt32.max) + 33))
require(wrappingFlow.recordAcknowledgement(0xfffffff0), "pre-wrap acknowledgement must be accepted")
require(wrappingFlow.recordAcknowledgement(0x20), "wrapped acknowledgement must advance monotonically")
require(wrappingFlow.totalBytesAcknowledged == UInt64(UInt32.max) + 33, "wrapped acknowledgement must unwrap to the sent byte count")

let boundedController = RTMPOutboundFlowController()
boundedController.setPeerBandwidthWindow(100)
require(
    boundedController.reserve(
        byteCount: 100,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes,
        timeoutMilliseconds: 0
    ) == .admitted,
    "controller must admit the complete peer window for media"
)
let timeoutStarted = Date()
require(
    boundedController.reserve(
        byteCount: 1,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes,
        timeoutMilliseconds: 40
    ) == .timedOut,
    "controller must time out instead of waiting indefinitely"
)
require(Date().timeIntervalSince(timeoutStarted) < 0.5, "peer acknowledgement wait must stay bounded")
require(
    boundedController.reserve(
        byteCount: 20,
        isControlResponse: true,
        controlReserveBytes: productionControlReserveBytes,
        timeoutMilliseconds: 0
    ) == .admitted,
    "control responses must remain admissible through the bounded priority allowance"
)

let partialController = RTMPOutboundFlowController()
partialController.setPeerBandwidthWindow(100)
require(
    partialController.reserve(
        byteCount: 40,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes,
        timeoutMilliseconds: 0
    ) == .admitted,
    "partial-window setup must be admitted"
)
let partialReservation = partialController.reserveAvailableByteCount(
    maximumByteCount: 4_096,
    isControlResponse: false,
    controlReserveBytes: productionControlReserveBytes,
    timeoutMilliseconds: 0
)
require(partialReservation.admission == .admitted, "remaining window capacity must be reservable")
require(partialReservation.byteCount == 60, "reservation must atomically claim only the remaining capacity")

let setupController = RTMPOutboundFlowController(enforcementEnabled: false)
setupController.setPeerBandwidthWindow(100)
let setupReservation = setupController.reserveAvailableByteCount(
    maximumByteCount: 4_096,
    isControlResponse: false,
    controlReserveBytes: productionControlReserveBytes,
    timeoutMilliseconds: 0
)
require(setupReservation.admission == .admitted, "setup writes must not wait before a receive pump exists")
require(setupReservation.byteCount == 4_096, "setup writes must remain whole while still counting sent bytes")
require(setupController.snapshot().totalBytesSent == 4_096, "setup bypass must retain acknowledgement accounting")
setupController.enableEnforcement()

let wakingController = RTMPOutboundFlowController()
wakingController.setPeerBandwidthWindow(100)
require(
    wakingController.reserve(
        byteCount: 100,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes,
        timeoutMilliseconds: 0
    ) == .admitted,
    "media may fill the full peer window"
)
DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(20)) {
    _ = wakingController.recordAcknowledgement(100)
}
require(
    wakingController.reserve(
        byteCount: 80,
        isControlResponse: false,
        controlReserveBytes: productionControlReserveBytes,
        timeoutMilliseconds: 500
    ) == .admitted,
    "receive-side acknowledgement must wake bounded publisher admission"
)

let pingTimestamp: UInt32 = 0x12345678
var pingPayload = Data([0, 6])
pingPayload.append(uint32Payload(pingTimestamp))
let ping = state.process(typeId: 4, payload: pingPayload)
require(ping.pingRequestTimestamp == pingTimestamp, "ping request timestamp must be parsed")
require(ping.responses == [.pingResponse(pingTimestamp)], "ping request must produce a matching response")
require(RTMPOutboundControlResponse.pingResponse(pingTimestamp).typeId == 4, "ping response must use RTMP type 4")
require(Array(RTMPOutboundControlResponse.pingResponse(pingTimestamp).payload) == [0, 7, 0x12, 0x34, 0x56, 0x78], "ping response must preserve timestamp and use event 7")

var absoluteParser = RTMPChunkParserState()
let absoluteTimestamp: UInt32 = 0x01000010
let absoluteMessage = try parseChunk(
    &absoluteParser,
    format: 0,
    chunkStreamId: 6,
    header: type0Header(timestamp: 0x00ffffff, length: 1, typeId: 9),
    extendedTimestamp: absoluteTimestamp,
    payload: [0xa1]
)
require(absoluteMessage?.timestamp == Int(absoluteTimestamp), "fmt 0 must parse an absolute extended timestamp")

let extendedDelta: UInt32 = 0x01000020
let deltaMessage = try parseChunk(
    &absoluteParser,
    format: 1,
    chunkStreamId: 6,
    header: type1Header(delta: 0x00ffffff, length: 1, typeId: 9),
    extendedTimestamp: extendedDelta,
    payload: [0xa2]
)
require(
    deltaMessage?.timestamp == Int(absoluteTimestamp &+ extendedDelta),
    "fmt 1 must add its extended timestamp delta"
)

let secondExtendedDelta: UInt32 = 0x01000030
let secondDeltaMessage = try parseChunk(
    &absoluteParser,
    format: 2,
    chunkStreamId: 6,
    header: type2Header(delta: 0x00ffffff),
    extendedTimestamp: secondExtendedDelta,
    payload: [0xa3]
)
require(
    secondDeltaMessage?.timestamp == Int(absoluteTimestamp &+ extendedDelta &+ secondExtendedDelta),
    "fmt 2 must add its extended timestamp delta"
)

var continuationParser = RTMPChunkParserState()
let continuedTimestamp: UInt32 = 0x01000100
let firstFragment = try parseChunk(
    &continuationParser,
    format: 0,
    chunkStreamId: 7,
    header: type0Header(timestamp: 0x00ffffff, length: 4, typeId: 8),
    extendedTimestamp: continuedTimestamp,
    payload: [1, 2],
    chunkSize: 2
)
require(firstFragment == nil, "first partial chunk must not emit a message")
require(continuationParser.hasPartialMessage(chunkStreamId: 7), "partial assembly must be tracked")
let continuedMessage = try parseChunk(
    &continuationParser,
    format: 3,
    chunkStreamId: 7,
    header: Data(),
    extendedTimestamp: continuedTimestamp,
    payload: [3, 4],
    chunkSize: 2
)
require(continuedMessage?.timestamp == Int(continuedTimestamp), "fmt 3 continuation must retain its timestamp")
require(Array(continuedMessage?.payload ?? Data()) == [1, 2, 3, 4], "fmt 3 continuation must complete the same payload")

var compressedParser = RTMPChunkParserState()
_ = try parseChunk(
    &compressedParser,
    format: 0,
    chunkStreamId: 8,
    header: type0Header(timestamp: 1_000, length: 1, typeId: 8),
    extendedTimestamp: nil,
    payload: [1]
)
let deltaCompressed = try parseChunk(
    &compressedParser,
    format: 2,
    chunkStreamId: 8,
    header: type2Header(delta: 20),
    extendedTimestamp: nil,
    payload: [2]
)
require(deltaCompressed?.timestamp == 1_020, "fmt 2 must store its timestamp delta")
let nextCompressed = try parseChunk(
    &compressedParser,
    format: 3,
    chunkStreamId: 8,
    header: Data(),
    extendedTimestamp: nil,
    payload: [3]
)
require(nextCompressed?.timestamp == 1_040, "new fmt 3 message must advance by the stored delta")

var absoluteCompressedParser = RTMPChunkParserState()
let absoluteCompressed = try parseChunk(
    &absoluteCompressedParser,
    format: 0,
    chunkStreamId: 11,
    header: type0Header(timestamp: 1_000, length: 1, typeId: 8),
    extendedTimestamp: nil,
    payload: [1]
)
let repeatedAbsoluteCompressed = try parseChunk(
    &absoluteCompressedParser,
    format: 3,
    chunkStreamId: 11,
    header: Data(),
    extendedTimestamp: nil,
    payload: [2]
)
require(absoluteCompressed?.timestamp == 1_000, "fmt 0 must establish an absolute timestamp")
require(
    repeatedAbsoluteCompressed?.timestamp == 2_000,
    "new fmt 3 message after fmt 0 must use the fmt 0 timestamp as its inherited delta"
)

var extendedAbsoluteCompressedParser = RTMPChunkParserState()
let extendedAbsoluteTimestamp: UInt32 = 0x01000200
_ = try parseChunk(
    &extendedAbsoluteCompressedParser,
    format: 0,
    chunkStreamId: 12,
    header: type0Header(timestamp: 0x00ffffff, length: 1, typeId: 8),
    extendedTimestamp: extendedAbsoluteTimestamp,
    payload: [1]
)
let repeatedExtendedAbsolute = try parseChunk(
    &extendedAbsoluteCompressedParser,
    format: 3,
    chunkStreamId: 12,
    header: Data(),
    extendedTimestamp: extendedAbsoluteTimestamp,
    payload: [2]
)
require(
    repeatedExtendedAbsolute?.timestamp == Int(extendedAbsoluteTimestamp &+ extendedAbsoluteTimestamp),
    "new fmt 3 message after extended fmt 0 must inherit the extended absolute value as its delta"
)

var extendedCompressedParser = RTMPChunkParserState()
_ = try parseChunk(
    &extendedCompressedParser,
    format: 0,
    chunkStreamId: 9,
    header: type0Header(timestamp: 100, length: 1, typeId: 8),
    extendedTimestamp: nil,
    payload: [1]
)
let compressedExtendedDelta: UInt32 = 0x01000000
let extendedCompressed = try parseChunk(
    &extendedCompressedParser,
    format: 2,
    chunkStreamId: 9,
    header: type2Header(delta: 0x00ffffff),
    extendedTimestamp: compressedExtendedDelta,
    payload: [2]
)
let nextExtendedCompressed = try parseChunk(
    &extendedCompressedParser,
    format: 3,
    chunkStreamId: 9,
    header: Data(),
    extendedTimestamp: compressedExtendedDelta,
    payload: [3]
)
require(
    nextExtendedCompressed?.timestamp == (extendedCompressed?.timestamp ?? 0) + Int(compressedExtendedDelta),
    "new fmt 3 message must inherit and apply an extended delta"
)

var abortedParser = RTMPChunkParserState()
_ = try parseChunk(
    &abortedParser,
    format: 0,
    chunkStreamId: 10,
    header: type0Header(timestamp: 0, length: 4, typeId: 9),
    extendedTimestamp: nil,
    payload: [1, 2],
    chunkSize: 2
)
let abortUpdate = state.process(typeId: 2, payload: uint32Payload(10))
require(abortUpdate.abortChunkStreamId == 10, "type 2 must parse its target chunk stream id")
abortedParser.abort(chunkStreamId: abortUpdate.abortChunkStreamId ?? -1)
require(!abortedParser.hasPartialMessage(chunkStreamId: 10), "abort must clear partial assembly")
do {
    _ = try abortedParser.prepareChunk(
        format: 3,
        chunkStreamId: 10,
        messageHeader: Data(),
        inboundChunkSize: 2
    )
    require(false, "fmt 3 after abort must require a new header")
} catch {
    // Expected: abort removes the compressed-header context with the partial message.
}

print("iOS RTMP control traffic behavioral tests passed")
`,
      "utf8",
    );

    try {
      const compilation = spawnSync(
        "xcrun",
        ["--sdk", "macosx", "swiftc", "-sdk", swiftSdk, mainSource, "-o", executable],
        { encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);
      const execution = spawnSync(executable, [], { encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS RTMP control traffic behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("keeps one generation-scoped post-publish reader and ordered control writes", () => {
    const connectAndPublish = swiftFunctionBlock(
      broadcastHandler,
      "private func connectAndPublish(",
    );
    const receivePump = swiftFunctionBlock(
      broadcastHandler,
      "private func runPostPublishReceivePump(",
    );
    const enqueueResponse = swiftFunctionBlock(
      broadcastHandler,
      "private func enqueueControlResponse(",
    );
    const drainResponses = swiftFunctionBlock(
      broadcastHandler,
      "private func drainPendingControlResponsesOnPublisherQueue(",
    );
    const sendMessage = swiftFunctionBlock(broadcastHandler, "private func sendMessage(");
    const write = swiftFunctionBlock(broadcastHandler, "private func write(");
    const sendNetworkSegment = swiftFunctionBlock(
      broadcastHandler,
      "private func sendNetworkSegment(",
    );
    const readMessage = swiftFunctionBlock(broadcastHandler, "private func readMessage(");
    const applyControlUpdate = swiftFunctionBlock(
      broadcastHandler,
      "private func applyInboundControlUpdate(",
    );
    const readExactly = swiftFunctionBlock(broadcastHandler, "private func readExactly(");
    const setupReader = swiftFunctionBlock(
      broadcastHandler,
      "private func readMessageDuringSetup(",
    );
    const trackedRead = swiftFunctionBlock(broadcastHandler, "private func readRTMPBytes(");
    const publishVideoFrame = swiftFunctionBlock(
      broadcastHandler,
      "private func publishVideoFrameLocked(",
    );
    const publishAudioFrame = swiftFunctionBlock(
      broadcastHandler,
      "private func publishAudioFrameLocked(",
    );
    const relativeTimestamp = swiftFunctionBlock(
      broadcastHandler,
      "private func relativeTimestampMs(",
    );
    const checkedTimestamp = swiftFunctionBlock(
      broadcastHandler,
      "private func checkedRTMPTimestampMilliseconds(",
    );
    const audioPCMConversion = swiftFunctionBlock(
      broadcastHandler,
      "func convert(sampleBuffer: CMSampleBuffer)",
    );
    const encodeAudio = swiftFunctionBlock(broadcastHandler, "private func encodeAudio(");
    const handleAudioEncoderFailure = swiftFunctionBlock(
      broadcastHandler,
      "private func handleAudioEncoderFailure(",
    );

    expect(broadcastHandler).toContain(
      'private let receiveQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.rtmp.receive")',
    );
    expect(connectAndPublish).toContain("stats.recordPublishedStream(streamId)");
    expect(connectAndPublish.indexOf("stats.recordPublishedStream(streamId)")).toBeLessThan(
      connectAndPublish.indexOf("startPostPublishReceivePump(session)"),
    );
    expect(connectAndPublish.indexOf("session.outboundFlowController.enableEnforcement()")).toBeLessThan(
      connectAndPublish.indexOf("startPostPublishReceivePump(session)"),
    );
    expect(receivePump).toContain("while isCurrentConnection(session)");
    expect(receivePump).toContain("readMessage(session, timeoutMilliseconds: nil)");
    expect(receivePump).toContain("enqueueControlResponse(response, session: session)");
    expect(receivePump).toContain("guard let self, self.isCurrentConnection(session)");
    expect(enqueueResponse).toContain("queue.async");
    expect(enqueueResponse).toContain("pendingControlResponseLock.performLocked");
    expect(enqueueResponse).toContain("pendingControlResponses.append(");
    expect(enqueueResponse).toContain("pendingControlResponseDrainScheduled");
    expect(enqueueResponse).toContain("pendingControlResponseOverflowed = true");
    expect(enqueueResponse).toContain("drainPendingControlResponsesOnPublisherQueue()");
    expect(drainResponses).toContain("pendingControlResponses.popFirst()");
    expect(drainResponses).toContain("BroadcastRTMPPublisherError.controlResponseQueueOverflow");
    expect(drainResponses).not.toContain("pendingControlResponses.removeFirst()");
    expect(drainResponses).toContain("guard isCurrentConnection(pending.session)");
    expect(sendMessage.indexOf("drainPendingControlResponsesOnPublisherQueue()")).toBeLessThan(
      sendMessage.indexOf("try write("),
    );
    expect(readMessage).toContain("session.chunkParserState.prepareChunk(");
    expect(readMessage).toContain("session.chunkParserState.completeChunk(");
    expect(applyControlUpdate).toContain("session.chunkParserState.abort(");
    expect(applyControlUpdate).toContain("session.outboundFlowController.recordAcknowledgement(");
    expect(applyControlUpdate).toContain("session.outboundFlowController.setPeerBandwidthWindow(");
    expect(write).toContain("FlowControlPolicy.acknowledgementWaitMilliseconds");
    expect(write).toContain("session.outboundFlowController.reserveAvailableByteCount(");
    expect(write).toContain("try sendNetworkSegment(segment, session: session)");
    expect(write).toContain("drainPendingControlResponsesOnPublisherQueue()");
    expect(write).toContain("guard isCurrentConnection(session)");
    expect(sendNetworkSegment).toContain("session.connection.send(");
    expect(broadcastHandler).toContain("static let controlReserveBytes = 16_384");
    expect(broadcastHandler).toContain("static let maximumItems = 128");
    expect(broadcastHandler).toContain("let wireTimestamp = rtmpTimestamp32(timestamp)");
    expect(broadcastHandler).not.toContain("UInt32(timestamp)");
    expect(relativeTimestamp).toContain("-> Int?");
    expect(relativeTimestamp).toContain(
      "checkedRTMPTimestampMilliseconds(presentationTimeSeconds) != nil",
    );
    expect(relativeTimestamp).toContain("checkedRTMPRelativeTimestampMs(");
    expect(checkedTimestamp).toContain("seconds.isFinite");
    expect(checkedTimestamp).toContain("milliseconds.isFinite");
    expect(checkedTimestamp).toContain("Int(exactly:");
    expect(publishVideoFrame).toContain(
      "guard let timestampMs = relativeTimestampMs(frame.presentationTimeSeconds)",
    );
    expect(publishVideoFrame).toContain("recordDroppedVideoFrame()");
    expect(publishAudioFrame).toContain(
      "guard let timestampMs = relativeTimestampMs(frame.presentationTimeSeconds)",
    );
    expect(publishAudioFrame).toContain("recordDroppedAudioFrame()");
    expect(audioPCMConversion).toContain(
      "guard presentationTime.isValid, presentationTime.isNumeric",
    );
    expect(audioPCMConversion).toContain("guard presentationTimeSeconds.isFinite");
    expect(encodeAudio).toContain("guard presentationTime.isValid, presentationTime.isNumeric");
    expect(encodeAudio).toContain("guard presentationTimeSeconds.isFinite");
    expect(encodeAudio).toContain("stats.dropSample()");
    expect(encodeAudio).toContain("handleAudioEncoderFailure(.invalidPresentationTime)");
    expect(handleAudioEncoderFailure).toContain("stats.recordAudioEncodeFailure(error)");
    expect(handleAudioEncoderFailure).toContain("encoderFailurePolicy.recordFailure(");
    expect(broadcastHandler).not.toContain(
      "Int((presentationTimeSeconds - base) * 1000)",
    );
    expect(broadcastHandler).toContain(
      "let outboundFlowController = RTMPOutboundFlowController(enforcementEnabled: false)",
    );
    expect(setupReader).toContain("try readMessage(session)");
    expect(setupReader).toContain("try self.sendControlResponse(response, session: session)");
    expect(trackedRead).toContain("session.inboundControlState.recordReceivedBytes(data.count)");
    expect(readExactly).toContain("session.connection.receive(");
    expect(readExactly).toContain("guard isCurrentConnection(session)");
    expect(readExactly).toContain("if let timeoutMilliseconds");
    expect(readExactly).toContain("while semaphore.wait(timeout: .now() + .seconds(1)) != .success");
    expect(broadcastHandler).not.toContain("private func readMessage() throws");
    expect(broadcastHandler.match(/startPostPublishReceivePump\(session\)/g)).toHaveLength(1);
    expect(broadcastHandler.match(/readMessage\(session\)/g)).toHaveLength(1);
    expect(broadcastHandler.match(/readMessage\(session, timeoutMilliseconds: nil\)/g)).toHaveLength(1);
  });

  it("exposes control-traffic evidence in publisher diagnostics", () => {
    const publisherStats = swiftDeclarationBlock(
      broadcastHandler,
      "struct BroadcastRTMPPublisherStats",
    );
    const dictionary = swiftFunctionBlock(publisherStats, "func asDictionary()");

    for (const key of [
      "connectionGeneration",
      "currentConnectionInboundBytesRead",
      "acknowledgementWindowSize",
      "peerBandwidthWindowSize",
      "acknowledgementsSent",
      "pingRequestsReceived",
      "pingResponsesSent",
      "postPublishReceivePumpStarts",
    ]) {
      expect(dictionary).toContain(`"${key}": ${key}`);
    }
  });
});

function swiftDeclarationBlock(swiftText, signature) {
  const signatureIndex = swiftText.indexOf(signature);
  expect(signatureIndex).toBeGreaterThanOrEqual(0);
  const openingBraceIndex = swiftText.indexOf("{", signatureIndex + signature.length);
  expect(openingBraceIndex).toBeGreaterThanOrEqual(0);

  let depth = 0;
  for (let index = openingBraceIndex; index < swiftText.length; index += 1) {
    if (swiftText[index] === "{") {
      depth += 1;
    } else if (swiftText[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return swiftText.slice(signatureIndex, index + 1);
      }
    }
  }
  throw new Error(`unterminated Swift declaration ${signature}`);
}

function swiftFunctionBlock(swiftText, signature) {
  return swiftDeclarationBlock(swiftText, signature);
}
