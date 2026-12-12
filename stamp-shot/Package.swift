// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "StampShot",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "StampShot", path: "Sources/StampShot"),
        .testTarget(name: "StampShotTests", dependencies: ["StampShot"], path: "Tests/StampShotTests"),
    ]
)
