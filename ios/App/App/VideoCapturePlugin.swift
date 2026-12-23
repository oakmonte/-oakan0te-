import AVFoundation
import Capacitor
import UIKit
import UniformTypeIdentifiers

@objc(VideoCapturePlugin)
public class VideoCapturePlugin: CAPPlugin, CAPBridgedPlugin,
    UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    public let identifier = "VideoCapturePlugin"
    public let jsName = "OakmonteVideoCapture"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "record", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
    ]

    private var pendingCall: CAPPluginCall?
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent("video-captures", isDirectory: true)
    private let maxBytes = 150 * 1024 * 1024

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
        let mp4 = source.pathExtension.lowercased() == "mp4"
        let output = folder.appendingPathComponent(mp4 ? "capture.mp4" : "capture.mov")
        DispatchQueue.global(qos: .userInitiated).async {
            let manager = FileManager.default
            var copied = false
            do {
                let size = try source.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                if size > 0 && size <= self.maxBytes {
                    try manager.createDirectory(at: folder, withIntermediateDirectories: true)
                    try manager.copyItem(at: source, to: output)
                    copied = true
                }
            } catch {
                try? manager.removeItem(at: folder)
            }
            let succeeded = copied
            DispatchQueue.main.async {
                self.finish(picker) { call in
                    if succeeded {
                        call.resolve(["video": [
                            "id": id, "uri": output.absoluteString,
                            "mimeType": mp4 ? "video/mp4" : "video/quicktime",
                        ]])
                    } else {
                        call.reject("Couldn’t read the video. Try recording a shorter clip.")
                    }
                }
            }
        }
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
