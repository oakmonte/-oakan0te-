import AVFoundation
import Capacitor
import UIKit
import UniformTypeIdentifiers

@objc(VideoCapturePlugin)
public class VideoCapturePlugin: CAPPlugin, CAPBridgedPlugin,
    UIImagePickerControllerDelegate, UIVideoEditorControllerDelegate, UINavigationControllerDelegate {
    public let identifier = "VideoCapturePlugin"
    public let jsName = "OakmonteVideoCapture"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "record", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
    ]

    private var pendingCall: CAPPluginCall?
    private var trimmingClip: CapturedClip?
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent("video-captures", isDirectory: true)
    private let maxBytes = 150 * 1024 * 1024

    private struct CapturedClip {
        let id: String
        let file: URL

        var result: [String: String] {
            [
                "id": id,
                "uri": file.absoluteString,
                "mimeType": file.pathExtension == "mov" ? "video/quicktime" : "video/mp4",
            ]
        }
    }

    @objc func record(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pendingCall == nil else {
                call.reject("The camera is already open.")
                return
            }
            guard UIImagePickerController.isSourceTypeAvailable(.camera),
                  UIImagePickerController.availableMediaTypes(for: .camera)?.contains(UTType.movie.identifier) == true else {
                call.reject("This device has no video camera.")
                return
            }
            self.pendingCall = call
            AVCaptureDevice.requestAccess(for: .video) { allowed in
                DispatchQueue.main.async {
                    guard allowed else {
                        self.pendingCall = nil
                        call.reject("Allow camera access in Oakmonte’s phone settings.", "PERMISSION_DENIED")
                        return
                    }
                    self.presentCamera(call)
                }
            }
        }
    }

    private func presentCamera(_ call: CAPPluginCall) {
        guard let host = bridge?.viewController, host.presentedViewController == nil else {
            pendingCall = nil
            call.reject("Couldn’t open the camera.")
            return
        }
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.mediaTypes = [UTType.movie.identifier]
        picker.cameraCaptureMode = .video
        picker.videoQuality = .typeHigh
        picker.videoMaximumDuration = TimeInterval(min(60, max(1, call.getInt("maxSeconds") ?? 60)))
        picker.modalPresentationStyle = .fullScreen
        picker.delegate = self
        host.present(picker, animated: true)
    }

    public func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        finish(picker) { $0.resolve() }
    }

    public func imagePickerController(_ picker: UIImagePickerController,
                                      didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        guard let source = info[.mediaURL] as? URL else {
            finish(picker) { $0.reject("The camera didn’t return a video.") }
            return
        }
        let id = UUID().uuidString
        let folder = root.appendingPathComponent(id, isDirectory: true)
        let output = outputURL(for: source, in: folder, name: "capture")
        DispatchQueue.global(qos: .userInitiated).async {
            let manager = FileManager.default
            let copy: CapturedClip?
            do {
                try manager.createDirectory(at: folder, withIntermediateDirectories: true)
                try self.copyVideo(source, to: output)
                copy = CapturedClip(id: id, file: output)
            } catch {
                try? manager.removeItem(at: folder)
                copy = nil
            }
            DispatchQueue.main.async {
                if let copy {
                    self.offerTrim(copy, picker: picker)
                } else {
                    self.finish(picker) { $0.reject("Couldn’t read the video. Try recording a shorter clip.") }
                }
            }
        }
    }

    private func offerTrim(_ clip: CapturedClip, picker: UIImagePickerController) {
        guard pendingCall?.getBool("offerTrim") == true,
              UIVideoEditorController.canEditVideo(atPath: clip.file.path),
              let host = picker.presentingViewController else {
            finish(picker) { $0.resolve(["video": clip.result]) }
            return
        }
        let editor = UIVideoEditorController()
        editor.videoPath = clip.file.path
        editor.videoMaximumDuration = picker.videoMaximumDuration
        editor.videoQuality = .typeHigh
        editor.delegate = self
        editor.modalPresentationStyle = .fullScreen
        trimmingClip = clip
        picker.dismiss(animated: true) {
            if host.presentedViewController == nil, host.viewIfLoaded?.window != nil {
                host.present(editor, animated: true)
            } else {
                self.completeTrim(clip)
            }
        }
    }

    public func videoEditorController(_ editor: UIVideoEditorController, didSaveEditedVideoToPath path: String) {
        guard let original = trimmingClip else { return }
        let source = URL(fileURLWithPath: path)
        let output = outputURL(for: source, in: original.file.deletingLastPathComponent(), name: "trimmed")
        DispatchQueue.global(qos: .userInitiated).async {
            let copied: Bool
            do {
                try self.copyVideo(source, to: output)
                copied = true
            } catch {
                try? FileManager.default.removeItem(at: output)
                copied = false
            }
            DispatchQueue.main.async {
                if copied {
                    let clip = CapturedClip(id: original.id, file: output)
                    editor.dismiss(animated: true) { self.completeTrim(clip) }
                } else {
                    self.showTrimError(editor)
                }
            }
        }
    }

    public func videoEditorControllerDidCancel(_ editor: UIVideoEditorController) {
        guard let original = trimmingClip else { return }
        editor.dismiss(animated: true) { self.completeTrim(original) }
    }

    public func videoEditorController(_ editor: UIVideoEditorController, didFailWithError error: Error) {
        showTrimError(editor)
    }

    private func showTrimError(_ editor: UIVideoEditorController) {
        let alert = UIAlertController(
            title: "Couldn’t export this clip",
            message: "You can continue editing the original recording.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Use original", style: .default) { [weak self, weak editor] _ in
            if let editor { self?.videoEditorControllerDidCancel(editor) }
        })
        editor.present(alert, animated: true)
    }

    private func completeTrim(_ clip: CapturedClip) {
        trimmingClip = nil
        let call = pendingCall
        pendingCall = nil
        call?.resolve(["video": clip.result])
    }

    private func outputURL(for source: URL, in folder: URL, name: String) -> URL {
        let ext = source.pathExtension.lowercased()
        return folder.appendingPathComponent(name).appendingPathExtension(["mp4", "m4v"].contains(ext) ? ext : "mov")
    }

    private func copyVideo(_ source: URL, to output: URL) throws {
        let size = try source.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard (1...maxBytes).contains(size) else { throw CocoaError(.fileReadTooLarge) }
        try FileManager.default.copyItem(at: source, to: output)
    }

    @objc func release(_ call: CAPPluginCall) {
        if let value = call.getString("id"), let id = UUID(uuidString: value) {
            try? FileManager.default.removeItem(at: root.appendingPathComponent(id.uuidString, isDirectory: true))
        }
        call.resolve()
    }

    private func finish(_ picker: UIImagePickerController, _ result: @escaping (CAPPluginCall) -> Void) {
        picker.dismiss(animated: true) {
            let call = self.pendingCall
            self.pendingCall = nil
            if let call { result(call) }
        }
    }
}
