import Foundation
import Photos
import Capacitor

/// "Save to phone" straight into Photos: the iOS half of the OakmonteGallery plugin that
/// src/lib/native/save-file.ts calls (Android's is GalleryPlugin.java). The page writes the file
/// to the app's cache with @capacitor/filesystem and passes its file:// URI here.
///
/// Asks for add-only access (NSPhotoLibraryAddUsageDescription), never for reading the library.
@objc(GalleryPlugin)
public class GalleryPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GalleryPlugin"
    public let jsName = "OakmonteGallery"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)
    ]

    @objc func save(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), let url = Self.fileURL(path),
              FileManager.default.fileExists(atPath: url.path) else {
            call.reject("No file at that path.", "NOT_FOUND")
            return
        }
        let mimeType = call.getString("mimeType") ?? ""
        let isVideo = mimeType.hasPrefix("video/")
        guard isVideo || mimeType.hasPrefix("image/") else {
            // save-file.ts falls back to the share sheet on UNAVAILABLE.
            call.reject("Only photos and videos go to Photos.", "UNAVAILABLE")
            return
        }

        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                call.reject("Oakmonte isn't allowed to add to Photos. Turn it on in Settings.", "DENIED")
                return
            }
            var placeholder: PHObjectPlaceholder?
            PHPhotoLibrary.shared().performChanges({
                let request = isVideo
                    ? PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
                    : PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
                placeholder = request?.placeholderForCreatedAsset
            }, completionHandler: { success, error in
                if success {
                    call.resolve(["uri": placeholder?.localIdentifier ?? ""])
                } else {
                    call.reject("Couldn't save to Photos.", "FAILED", error)
                }
            })
        }
    }

    private static func fileURL(_ path: String) -> URL? {
        if let url = URL(string: path), url.isFileURL { return url }
        if path.hasPrefix("/") { return URL(fileURLWithPath: path) }
        return nil
    }
}
