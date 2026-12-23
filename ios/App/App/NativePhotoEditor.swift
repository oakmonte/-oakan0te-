import CoreImage
import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers

final class NativePhotoState: ObservableObject {
    @Published var image: CGImage?
    @Published var busy = false
    @Published var error: String?
}

struct NativePhotoEdits {
    enum Crop: String, CaseIterable {
        case original = "Original"
        case square = "1:1"
        case portrait = "4:5"
        case tall = "9:16"

        var ratio: CGFloat? {
            switch self {
            case .original: nil
            case .square: 1
            case .portrait: 4.0 / 5.0
            case .tall: 9.0 / 16.0
            }
        }
    }

    var crop: Crop = .original
    private var turns = 0
    private static let orientations: [CGImagePropertyOrientation] = [.up, .right, .down, .left]

    mutating func rotateRight() {
        turns = (turns + 1) % Self.orientations.count
    }

    var orientation: CGImagePropertyOrientation { Self.orientations[turns] }

    func aspect(of image: CGImage) -> CGFloat {
        if let ratio = crop.ratio { return ratio }
        let natural = CGFloat(image.width) / CGFloat(image.height)
        return turns.isMultiple(of: 2) ? natural : 1 / natural
    }

    func preview(_ image: CGImage) -> UIImage {
        let orientations: [UIImage.Orientation] = [.up, .right, .down, .left]
        return UIImage(cgImage: image, scale: 1, orientation: orientations[turns])
    }

    func cropRect(in extent: CGRect) -> CGRect {
        guard let ratio = crop.ratio else { return extent }
        let width = min(extent.width, (extent.height * ratio).rounded(.down))
        let height = min(extent.height, (extent.width / ratio).rounded(.down))
        return CGRect(
            x: (extent.midX - width / 2).rounded(.down),
            y: (extent.midY - height / 2).rounded(.down),
            width: max(1, width),
            height: max(1, height)
        ).intersection(extent)
    }
}

enum NativePhotoRenderer {
    private static let maxSide = 2560
    private static let context = CIContext()

    static func decodeLibraryPhoto(_ url: URL) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxSide,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        let index = CGImageSourceGetPrimaryImageIndex(source)
        return CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary)
    }

    static func decodeCamera(_ pixels: CGImage, orientation: UIImage.Orientation) -> CGImage? {
        let exif: CGImagePropertyOrientation
        switch orientation {
        case .up: exif = .up
        case .down: exif = .down
        case .left: exif = .left
        case .right: exif = .right
        case .upMirrored: exif = .upMirrored
        case .downMirrored: exif = .downMirrored
        case .leftMirrored: exif = .leftMirrored
        case .rightMirrored: exif = .rightMirrored
        @unknown default: exif = .up
        }
        let source = CIImage(cgImage: pixels).oriented(forExifOrientation: Int32(exif.rawValue))
        let scale = min(1, CGFloat(maxSide) / max(source.extent.width, source.extent.height))
        let resized = source.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        return context.createCGImage(resized, from: resized.extent.integral)
    }

    static func saveJPEG(_ image: CGImage, edits: NativePhotoEdits, to url: URL) -> Bool {
        let rotated = CIImage(cgImage: image).oriented(forExifOrientation: Int32(edits.orientation.rawValue))
        let crop = edits.cropRect(in: rotated.extent)
        let matte = CIImage(color: CIColor(red: 1, green: 1, blue: 1)).cropped(to: crop)
        let flattened = rotated.cropped(to: crop).composited(over: matte)
        guard let result = context.createCGImage(flattened, from: crop),
              let destination = CGImageDestinationCreateWithURL(
                url as CFURL, UTType.jpeg.identifier as CFString, 1, nil
              ) else { return false }
        CGImageDestinationAddImage(destination, result, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
        return CGImageDestinationFinalize(destination)
    }
}

struct NativePhotoCreateView: View {
    @ObservedObject var state: NativePhotoState
    let cameraAvailable: Bool
    let takePhoto: () -> Void
    let choosePhoto: () -> Void
    let openStudio: () -> Void
    let cancel: () -> Void
    let save: (CGImage, NativePhotoEdits) -> Void
    @State private var edits = NativePhotoEdits()

    var body: some View {
        NavigationView {
            VStack {
                if let image = state.image {
                    editor(image)
                } else {
                    sourceOptions
                }
                if state.busy {
                    ProgressView(state.image == nil ? "Opening photo…" : "Preparing photo…")
                        .padding(.vertical, 8)
                }
            }
            .navigationTitle(state.image == nil ? "Photo post" : "Edit photo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: cancel)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if let image = state.image {
                        Button("Next") { save(image, edits) }
                            .disabled(state.busy)
                    }
                }
            }
            .alert("Photo", isPresented: Binding(
                get: { state.error != nil },
                set: { if !$0 { state.error = nil } }
            )) {
                Button("OK", role: .cancel) { state.error = nil }
            } message: {
                Text(state.error ?? "")
            }
        }
        .navigationViewStyle(.stack)
    }

    private var sourceOptions: some View {
        VStack(alignment: .leading, spacing: 16) {
            if cameraAvailable {
                Button(action: takePhoto) {
                    Label("Take photo", systemImage: "camera")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 8)
                }
                .buttonStyle(.borderedProminent)
            }
            Button(action: choosePhoto) {
                Label("Choose from Photos", systemImage: "photo.on.rectangle")
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 8)
            }
            .buttonStyle(.bordered)

            Button("Open Photo Studio", action: openStudio)
                .frame(minHeight: 44)
            Spacer(minLength: 0)
        }
        .disabled(state.busy)
        .padding()
    }

    private func editor(_ image: CGImage) -> some View {
        VStack(spacing: 12) {
            GeometryReader { geometry in
                let aspect = edits.aspect(of: image)
                let width = min(geometry.size.width, geometry.size.height * aspect)
                let height = width / aspect
                Image(uiImage: edits.preview(image))
                    .resizable()
                    .scaledToFill()
                    .frame(width: width, height: height)
                    .background(.white)
                    .clipped()
                    .accessibilityLabel("Photo crop preview")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .background(.black)

            Picker("Crop", selection: $edits.crop) {
                ForEach(NativePhotoEdits.Crop.allCases, id: \.self) { crop in
                    Text(crop.rawValue).tag(crop)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal)

            HStack {
                Button {
                    edits.rotateRight()
                } label: {
                    Label("Rotate", systemImage: "rotate.right")
                }
                .frame(minHeight: 44)
                Spacer()
                Button("Change photo") {
                    edits = NativePhotoEdits()
                    state.image = nil
                }
                .frame(minHeight: 44)
            }
            .padding(.horizontal)
        }
        .disabled(state.busy)
    }
}
