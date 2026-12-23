import AVFoundation
import Capacitor
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

@objc(PhotoCreatePlugin)
public final class PhotoCreatePlugin: CAPPlugin, CAPBridgedPlugin,
    PHPickerViewControllerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate
{
    public let identifier = "PhotoCreatePlugin"
    public let jsName = "OakmontePhotoCreate"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "create", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
    ]

    private var pendingCall: CAPPluginCall?
    private weak var flow: UIViewController?
    private var state: NativePhotoState?
    private var photoImport: Progress?
    private let root = FileManager.default.temporaryDirectory
        .appendingPathComponent("oakmonte-photo-exports", isDirectory: true)

    @objc func create(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pendingCall == nil, let host = self.bridge?.viewController,
                  host.presentedViewController == nil, host.viewIfLoaded?.window != nil else {
                call.reject("Couldn’t open the photo editor.")
                return
            }

            let state = NativePhotoState()
            let view = NativePhotoCreateView(
                state: state,
                cameraAvailable: UIImagePickerController.isSourceTypeAvailable(.camera),
                takePhoto: { [weak self] in self?.openCamera() },
                choosePhoto: { [weak self] in self?.openPhotos() },
                openStudio: { [weak self] in self?.finish(["openStudio": true]) },
                cancel: { [weak self] in self?.finish() },
                save: { [weak self] image, edits in self?.export(image, edits: edits) }
            )
            let controller = UIHostingController(rootView: view)
            controller.modalPresentationStyle = .fullScreen
            self.state = state
            self.pendingCall = call
            self.flow = controller
            host.present(controller, animated: true)
        }
    }

    private func openCamera() {
        guard let state, !state.busy else { return }
        state.busy = true
        AVCaptureDevice.requestAccess(for: .video) { [weak self, weak state] allowed in
            DispatchQueue.main.async {
                guard let self, let state, self.state === state else { return }
                state.busy = false
                guard allowed else {
                    state.error = "Allow camera access in Settings or choose a photo from Photos."
                    return
                }
                guard let flow = self.flow, flow.presentedViewController == nil else { return }
                let picker = UIImagePickerController()
                picker.sourceType = .camera
                picker.mediaTypes = [UTType.image.identifier]
                picker.cameraCaptureMode = .photo
                picker.modalPresentationStyle = .fullScreen
                picker.delegate = self
                flow.present(picker, animated: true)
            }
        }
    }

    private func openPhotos() {
        guard state?.busy == false, let flow, flow.presentedViewController == nil else { return }
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = 1
        configuration.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        picker.modalPresentationStyle = .fullScreen
        flow.present(picker, animated: true)
    }

    public func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
    }

    public func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        guard let state else {
            picker.dismiss(animated: true)
            return
        }
        guard let image = info[.originalImage] as? UIImage, let pixels = image.cgImage else {
            picker.dismiss(animated: true)
            state.error = "Couldn’t read the photo from the camera."
            return
        }
        let orientation = image.imageOrientation
        state.busy = true
        picker.dismiss(animated: true)
        DispatchQueue.global(qos: .userInitiated).async {
            let decoded = NativePhotoRenderer.decodeCamera(pixels, orientation: orientation)
            DispatchQueue.main.async {
                self.showPhoto(decoded, for: state)
            }
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider, let state else { return }
        guard let type = provider.registeredTypeIdentifiers.first(where: {
            UTType($0)?.conforms(to: .image) == true
        }) else {
            state.error = "Choose a still photo to continue."
            return
        }

        state.busy = true
        photoImport = provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] url, _ in
            // Photos owns this file and removes it after the callback. Decode here.
            let decoded = url.flatMap(NativePhotoRenderer.decodeLibraryPhoto)
            DispatchQueue.main.async {
                self?.showPhoto(decoded, for: state)
            }
        }
    }

    private func showPhoto(_ image: CGImage?, for state: NativePhotoState) {
        guard self.state === state else { return }
        photoImport = nil
        state.busy = false
        if let image {
            state.image = image
        } else {
            state.error = "Couldn’t open that photo. Try a different one."
        }
    }

    private func export(_ image: CGImage, edits: NativePhotoEdits) {
        guard let state, !state.busy else { return }
        state.busy = true
        let id = UUID()
        let folder = root.appendingPathComponent(id.uuidString, isDirectory: true)
        let file = folder.appendingPathComponent("photo.jpg")
        DispatchQueue.global(qos: .userInitiated).async {
            let saved: Bool
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                saved = NativePhotoRenderer.saveJPEG(image, edits: edits, to: file)
            } catch {
                saved = false
            }

            DispatchQueue.main.async {
                guard self.state === state else {
                    try? FileManager.default.removeItem(at: folder)
                    return
                }
                state.busy = false
                if saved {
                    self.finish(["photo": ["id": id.uuidString, "uri": file.absoluteString]])
                } else {
                    try? FileManager.default.removeItem(at: folder)
                    state.error = "Couldn’t prepare the photo. Your edits are still here."
                }
            }
        }
    }

    @objc func release(_ call: CAPPluginCall) {
        if let value = call.getString("id"), let id = UUID(uuidString: value) {
            try? FileManager.default.removeItem(
                at: root.appendingPathComponent(id.uuidString, isDirectory: true)
            )
        }
        call.resolve()
    }

    private func finish(_ result: JSObject = [:]) {
        guard let call = pendingCall else { return }
        pendingCall = nil
        state = nil
        photoImport?.cancel()
        photoImport = nil
        if let flow {
            flow.dismiss(animated: true) { call.resolve(result) }
        } else {
            call.resolve(result)
        }
    }
}
