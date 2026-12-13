// PR 6 acceptance harness: SPEC section 8.11, X-1 (cross-platform digest parity).
// Compiled together with BroadcastLayeredRigPackageContract.swift and BroadcastLayeredRigPackageDigest.swift.
// It builds the golden inputs G1, G2 and G3 of SPEC section 3.1 and prints the package digest the Swift implementation returns.
// Output: one tab-separated line per golden input, `DIGEST<TAB><id><TAB><hex digest | nil>`, plus `PACKAGEID` and `CONSTANT` lines.
import Foundation

typealias Digest = BroadcastLayeredRigPackageDigest
typealias Contract = BroadcastLayeredRigPackageContract

typealias PackageFile = (name: String, bytes: Data)

func emit(_ line: String) {
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

func reportDigest(_ id: String, _ files: [PackageFile]) {
    emit("DIGEST\t\(id)\t\(Digest.digest(files: files) ?? "nil")")
}

let fileNames = Digest.fileNames
let layerIds = Contract.layerIds

emit("CONSTANT\tfileCount\t\(fileNames.count)")
emit("CONSTANT\tdomainTag\t\(Digest.domainTag.utf8.count)")
emit("CONSTANT\tpackageIDPrefix\t\(Digest.packageIDPrefix)")

// G1: all 21 files are empty.
let g1: [PackageFile] = fileNames.map { (name: $0, bytes: Data()) }
reportDigest("G1", g1)
if let digest = Digest.digest(files: g1) {
    emit("PACKAGEID\tG1\t\(Digest.packageID(forDigest: digest))")
}

// G2: rig.json is ASCII `{}`, every <id>.png holds the ASCII bytes of <id>.
var g2: [PackageFile] = []
for (index, name) in fileNames.enumerated() {
    let bytes = index == 0 ? Data("{}".utf8) : Data(layerIds[index - 1].utf8)
    g2.append((name: name, bytes: bytes))
}
reportDigest("G2", g2)

// G3: rig.json is `{}`; the i-th PNG (0-based) is byte value i repeated (i + 1) * 1000 times.
var g3: [PackageFile] = []
for (index, name) in fileNames.enumerated() {
    let bytes = index == 0 ? Data("{}".utf8) : Data(repeating: UInt8(index - 1), count: index * 1000)
    g3.append((name: name, bytes: bytes))
}
reportDigest("G3", g3)
