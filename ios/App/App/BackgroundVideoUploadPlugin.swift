import Capacitor
import Foundation

@objc(BackgroundVideoUploadPlugin)
public final class BackgroundVideoUploadPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BackgroundVideoUploadPlugin"
    public let jsName = "OakmonteBackgroundVideoUpload"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "active", returnType: CAPPluginReturnPromise)
    ]

    @objc public func active(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), UUID(uuidString: key) != nil else {
            call.reject("Invalid video transfer")
            return
        }
        BackgroundVideoTransfers.shared.session.getAllTasks { tasks in
            call.resolve(["active": tasks.contains { $0.taskDescription?.hasPrefix(key + ":") == true && $0.state != .completed }])
        }
    }

    @objc public func send(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), UUID(uuidString: key) != nil,
              let uri = call.getString("uri"), let source = URL(string: uri), source.isFileURL,
              let address = call.getString("url"), let url = URL(string: address),
              url.scheme == "https", url.host == "video.bunnycdn.com",
              url.port == nil || url.port == 443, url.user == nil, url.password == nil,
              let offset = call.getInt("offset"), offset >= 0,
              let videoId = call.getString("videoId"), UUID(uuidString: videoId) != nil,
              let libraryId = call.getString("libraryId"), Int(libraryId) != nil,
              let signature = call.getString("signature"), signature.count == 64,
              let expires = call.getString("expires"), Int(expires) != nil else {
            call.reject("Invalid video transfer")
            return
        }
        let manager = FileManager.default
        guard let cache = try? manager.url(for: .cachesDirectory, in: .userDomainMask,
                                           appropriateFor: nil, create: false),
              source.resolvingSymlinksInPath().deletingLastPathComponent().path ==
                cache.appendingPathComponent("handoff").resolvingSymlinksInPath().path else {
            call.reject("Video transfer file is outside the handoff folder")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "PATCH"
        request.setValue("1.0.0", forHTTPHeaderField: "Tus-Resumable")
        request.setValue("application/offset+octet-stream", forHTTPHeaderField: "Content-Type")
        request.setValue(String(offset), forHTTPHeaderField: "Upload-Offset")
        request.setValue(videoId, forHTTPHeaderField: "VideoId")
        request.setValue(libraryId, forHTTPHeaderField: "LibraryId")
        request.setValue(signature, forHTTPHeaderField: "AuthorizationSignature")
        request.setValue(expires, forHTTPHeaderField: "AuthorizationExpire")
        BackgroundVideoTransfers.shared.send(request, source: source, key: key, call: call)
    }
}

final class BackgroundVideoTransfers: NSObject, URLSessionTaskDelegate {
    static let shared = BackgroundVideoTransfers()
    static let identifier = "store.oakmonte.app.post-video-upload"
    private var completion: (() -> Void)?
    private let staging = DispatchQueue(label: "store.oakmonte.app.video-upload-staging")

    private(set) lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    func reconnect(completion: @escaping () -> Void) {
        self.completion = completion
        _ = session
    }

    private func destination(_ key: String) throws -> URL {
        let manager = FileManager.default
        let support = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                      appropriateFor: nil, create: true)
        var folder = support.appendingPathComponent("post-video-uploads", isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        return folder.appendingPathComponent(key)
    }

    func send(_ request: URLRequest, source: URL, key: String, call: CAPPluginCall) {
        session.getAllTasks { tasks in
            self.staging.async {
                if tasks.contains(where: { $0.taskDescription?.hasPrefix(key + ":") == true && $0.state != .completed }) {
                    call.resolve()
                    return
                }
                do {
                    let fileKey = UUID().uuidString
                    let file = try self.destination(fileKey)
                    let manager = FileManager.default
                    try manager.copyItem(at: source, to: file)
                    try manager.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                                              ofItemAtPath: file.path)
                    let task = self.session.uploadTask(with: request, fromFile: file)
                    task.taskDescription = key + ":" + fileKey
                    task.resume()
                    call.resolve()
                } catch {
                    call.reject("Could not queue the video on this iPhone")
                }
            }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let fileKey = task.taskDescription?.components(separatedBy: ":").last,
              UUID(uuidString: fileKey) != nil else { return }
        staging.async {
            if let file = try? self.destination(fileKey) { try? FileManager.default.removeItem(at: file) }
        }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let handler = completion
        completion = nil
        handler?()
    }
}
