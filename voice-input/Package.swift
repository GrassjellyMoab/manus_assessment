// swift-tools-version:5.8
import PackageDescription

let package = Package(
    name: "VoiceInput",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "VoiceInputCore"),
        .executableTarget(name: "VoiceInput", dependencies: ["VoiceInputCore"]),
        .executableTarget(name: "VoiceInputCLI", dependencies: ["VoiceInputCore"]),
        .testTarget(
            name: "VoiceInputCoreTests",
            dependencies: ["VoiceInputCore"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
