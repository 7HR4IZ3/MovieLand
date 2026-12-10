import UIKit
import WebKit
import Capacitor
import AVFoundation
import AVKit

/// The native iOS shell for MovieLand.
///
/// Capacitor owns the WebView's normal delegation handler. We install a small
/// proxy after Capacitor has finished creating the WebView so navigation policy
/// can be enforced without replacing Capacitor's internal behavior.
final class MovieLandViewController: CAPBridgeViewController {
    private var navigationDelegateProxy: MovieLandNavigationDelegate?

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        let downloads = MovieLandDownloadPlugin()
        bridge?.registerPluginInstance(downloads)

        guard let webView else { return }

        // WebKit owns the interactive history gesture and previous-page snapshot.
        webView.allowsBackForwardNavigationGestures = true

        let downstream = webView.navigationDelegate
        let proxy = MovieLandNavigationDelegate(
            downstream: downstream,
            appScheme: bridge?.config.localURL.scheme ?? "capacitor",
            appHost: bridge?.config.localURL.host ?? "localhost",
            onPlayerResponse: { [weak downloads] response in downloads?.recordPlayerResponse(response) }
        )

        navigationDelegateProxy = proxy
        webView.navigationDelegate = proxy
    }
}

/// User-visible diagnostics omit request URLs, cookies, and arbitrary userInfo.
struct MovieLandDownloadFailure {
    static func describe(_ error: Error, stage: String) -> String {
        let nsError = error as NSError
        var codes: [String] = []
        var current: NSError? = nsError
        for _ in 0..<4 {
            guard let value = current else { break }
            codes.append("\(value.domain):\(value.code)")
            current = value.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        let message = nsError.localizedDescription.replacingOccurrences(of: #"https?://[^\s]+"#, with: "[media URL]", options: .regularExpression)
        return "Download failed during \(stage): \(message) [\(codes.joined(separator: " → "))]"
    }
}

/// Establish VOD from the playlist, not AVURLAsset.duration, which can be
/// indefinite before playback even when a finished media playlist is available.
struct MovieLandHLSPlaylist {
    let finishedDuration: Double?
    let variantReference: String?

    init(_ text: String) {
        let lines = text.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard lines.first == "#EXTM3U" else { finishedDuration = nil; variantReference = nil; return }
        var pendingDuration: Double?
        var total = 0.0
        var segmentCount = 0
        var malformed = false
        var pendingVariant = false
        var variant: String?
        for line in lines.dropFirst() {
            if line.hasPrefix("#EXTINF:") {
                if pendingDuration != nil { malformed = true }
                let value = line.dropFirst("#EXTINF:".count).split(separator: ",", omittingEmptySubsequences: false).first.map(String.init) ?? ""
                if let duration = Double(value), duration.isFinite, duration > 0 { pendingDuration = duration }
                else { malformed = true }
            } else if line.hasPrefix("#EXT-X-STREAM-INF:") { pendingVariant = true }
            else if !line.hasPrefix("#") {
                if pendingVariant && variant == nil { variant = line }
                pendingVariant = false
                if let duration = pendingDuration { total += duration; segmentCount += 1; pendingDuration = nil }
            }
        }
        finishedDuration = !malformed && pendingDuration == nil && segmentCount > 0 && total.isFinite && lines.contains("#EXT-X-ENDLIST") ? total : nil
        variantReference = variant
    }

    static func validateVOD(url: URL, userAgent: String?, referer: String?, depth: Int = 0) async throws -> Double {
        guard depth < 4, ["https", "http"].contains(url.scheme ?? ""), url.user == nil, url.password == nil else {
            throw error("Unsupported playlist reference or too many nested playlists")
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 30
        configuration.httpCookieStorage = .shared
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url)
        if let userAgent { request.setValue(userAgent, forHTTPHeaderField: "User-Agent") }
        if let referer {
            request.setValue(referer, forHTTPHeaderField: "Referer")
            if let page = URL(string: referer), let host = page.host {
                request.setValue("\(page.scheme ?? "https")://\(host)", forHTTPHeaderField: "Origin")
            }
        }
        let (bytes, response) = try await session.bytes(for: request)
        defer { bytes.task.cancel() }
        guard let http = response as? HTTPURLResponse else { throw error("The media server did not return an HTTP response") }
        guard (200...299).contains(http.statusCode) else {
            throw NSError(domain: "MovieLandHLSHTTP", code: http.statusCode, userInfo: [NSLocalizedDescriptionKey: "The media server returned HTTP \(http.statusCode) for the playlist"])
        }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 1_048_576 else { throw error("The playlist exceeds the supported size") }
            data.append(byte)
        }
        guard let text = String(data: data, encoding: .utf8) else { throw error("The media server returned an unreadable playlist") }
        let playlist = Self(text)
        if let duration = playlist.finishedDuration { return duration }
        if let reference = playlist.variantReference, let next = URL(string: reference, relativeTo: response.url ?? url)?.absoluteURL {
            return try await validateVOD(url: next, userAgent: userAgent, referer: referer, depth: depth + 1)
        }
        throw error("This source is not a complete on-demand playlist: no finished media list was found")
    }
    private static func error(_ message: String) -> NSError {
        NSError(domain: "MovieLandHLSPlaylist", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}

/// A process-owned engine keeps transfers alive independently of the WebView.
final class MovieLandDownloads: NSObject, URLSessionDownloadDelegate, AVAssetDownloadDelegate {
    static let shared = MovieLandDownloads()
    static let fileSessionID = "com.movieland.app.downloads"
    static let hlsSessionID = "com.movieland.app.hls-downloads"
    var onProgress: (([String: Any]) -> Void)?
    var completions: [String: () -> Void] = [:]

    struct Record: Codable {
        var id: String
        var url: String
        var fileName: String
        var kind: String = "file"
        var status: String = "queued"
        var bytesDownloaded: Int64 = 0
        var totalBytes: Int64 = 0
        var fractionCompleted: Double = 0
        var speedBytesPerSecond: Double = 0
        var localPath: String?
        var error: String?
        var resumeDataBase64: String?
        var referer: String?
        var taskIdentifier: Int?
        var userAgent: String?
        var payload: [String: Any] {
            var result: [String: Any] = ["id": id, "status": status, "kind": kind,
                "bytesDownloaded": Double(bytesDownloaded), "totalBytes": Double(totalBytes),
                "fractionCompleted": fractionCompleted, "speedBytesPerSecond": speedBytesPerSecond]
            if let localPath { result["localPath"] = localPath }
            if let error { result["error"] = error }
            return result
        }
    }
    private(set) var records: [String: Record] = [:]
    private var tasks: [String: URLSessionTask] = [:]
    private var samples: [String: (Date, Int64)] = [:]
    private var removedIDs: Set<String> = []
    private var ready = false
    private var readyCallbacks: [() -> Void] = []
    private var lastSave = Date.distantPast
    private let storageKey = "movieland.native.downloads"
    private lazy var files = URLSession(configuration: configuration(Self.fileSessionID), delegate: self, delegateQueue: .main)
    private lazy var hls = AVAssetDownloadURLSession(configuration: configuration(Self.hlsSessionID), assetDownloadDelegate: self, delegateQueue: .main)

    private func configuration(_ id: String) -> URLSessionConfiguration {
        let config = URLSessionConfiguration.background(withIdentifier: id)
        config.isDiscretionary = false
        config.sessionSendsLaunchEvents = true
        config.waitsForConnectivity = true
        config.allowsCellularAccess = true
        return config
    }
    override private init() {
        super.init()
        if let data = UserDefaults.standard.data(forKey: storageKey),
            let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
            // Older installs have file records without kind or fractional progress.
            for var value in saved {
                value["kind"] = value["kind"] ?? "file"
                value["fractionCompleted"] = value["fractionCompleted"] ?? (value["status"] as? String == "finished" ? 1 : 0)
                if let normalized = try? JSONSerialization.data(withJSONObject: value),
                    let record = try? JSONDecoder().decode(Record.self, from: normalized) { records[record.id] = record }
            }
        }
        // Reconnect both sessions even when iOS launches us without a WebView.
        let group = DispatchGroup()
        for session in [files, hls] {
            group.enter()
            session.getAllTasks { restored in
                DispatchQueue.main.async {
                    for task in restored {
                        if let id = task.taskDescription, var record = self.records[id],
                            record.taskIdentifier == nil || record.taskIdentifier == task.taskIdentifier {
                            self.tasks[id] = task
                            record.taskIdentifier = task.taskIdentifier
                            self.records[id] = record
                        } else { task.cancel() }
                    }
                    group.leave()
                }
            }
        }
        group.notify(queue: .main) {
            for (id, var record) in self.records where record.status == "downloading" || record.status == "queued" {
                if self.tasks[id] == nil {
                    record.status = "failed"
                    record.error = "Transfer interrupted. Retry from Downloads; an expired source may need to be detected again."
                    self.records[id] = record
                }
            }
            self.ready = true
            self.save()
            let callbacks = self.readyCallbacks
            self.readyCallbacks.removeAll()
            callbacks.forEach { $0() }
        }
    }
    func whenReady(_ callback: @escaping () -> Void) {
        if ready { callback() } else { readyCallbacks.append(callback) }
    }
    func start(id: String, url: URL, name: String, kind: String, referer: String?, cookies: [HTTPCookie], userAgent: String?, preparedAsset: AVURLAsset?) throws -> Record {
        guard !removedIDs.contains(id) else { throw failure("Download was removed") }
        if let record = records[id], tasks[id] != nil { return record }
        cookies.forEach { HTTPCookieStorage.shared.setCookie($0) }
        if var record = records[id], record.url == url.absoluteString {
            record.userAgent = userAgent ?? record.userAgent
            records[id] = record
            return try launch(id, preparedAsset: preparedAsset)
        }
        var record = Record(id: id, url: url.absoluteString, fileName: name, kind: kind)
        record.referer = referer
        record.userAgent = userAgent
        records[id] = record
        return try launch(id, preparedAsset: preparedAsset)
    }
    static func asset(url: URL, cookies: [HTTPCookie], userAgent: String?) -> AVURLAsset {
        var options: [String: Any] = [AVURLAssetHTTPCookiesKey: cookies]
        if #available(iOS 16.0, *), let userAgent { options[AVURLAssetHTTPUserAgentKey] = userAgent }
        return AVURLAsset(url: url, options: options)
    }
    func launch(_ id: String, preparedAsset: AVURLAsset? = nil) throws -> Record {
        guard var record = records[id], let url = URL(string: record.url) else { throw failure("Download no longer exists") }
        if let task = tasks[id] {
            task.resume()
            record.status = "downloading"
        } else {
            // Discard an incomplete package before retrying with a new HLS task.
            if record.kind == "hls", let path = record.localPath {
                try? FileManager.default.removeItem(atPath: path)
                record.localPath = nil
            }
            record.fractionCompleted = 0
            let task: URLSessionTask
            if record.kind == "hls" {
                let cookies = HTTPCookieStorage.shared.cookies(for: url) ?? []
                let asset = preparedAsset ?? Self.asset(url: url, cookies: cookies, userAgent: record.userAgent)
                guard let assetTask = hls.makeAssetDownloadTask(asset: asset, assetTitle: record.fileName, assetArtworkData: nil, options: nil) else {
                    throw failure("This stream cannot be saved offline")
                }
                task = assetTask
            } else if let base64 = record.resumeDataBase64, let data = Data(base64Encoded: base64) {
                task = files.downloadTask(withResumeData: data)
            } else {
                var request = URLRequest(url: url)
                if let userAgent = record.userAgent { request.setValue(userAgent, forHTTPHeaderField: "User-Agent") }
                if let referer = record.referer {
                    request.setValue(referer, forHTTPHeaderField: "Referer")
                    if let page = URL(string: referer), let host = page.host { request.setValue("\(page.scheme ?? "https")://\(host)", forHTTPHeaderField: "Origin") }
                }
                task = files.downloadTask(with: request)
            }
            task.taskDescription = id
            record.taskIdentifier = task.taskIdentifier
            tasks[id] = task
            record.status = "downloading"
            record.resumeDataBase64 = nil
            task.resume()
        }
        record.error = nil
        record.speedBytesPerSecond = 0
        records[id] = record
        publish(record)
        return record
    }
    func pause(_ id: String) throws -> Record {
        guard let task = tasks[id], var record = records[id] else { throw failure("Download is not active") }
        // Suspend retains task identity for HLS and avoids cancel/resume callback races.
        task.suspend()
        record.status = "paused"
        record.speedBytesPerSecond = 0
        records[id] = record
        publish(record)
        return record
    }
    func remove(_ id: String) throws {
        if let path = records[id]?.localPath, FileManager.default.fileExists(atPath: path) {
            try FileManager.default.removeItem(atPath: path)
        }
        removedIDs.insert(id)
        let task = tasks.removeValue(forKey: id)
        records[id] = nil
        samples[id] = nil
        task?.cancel()
        save()
    }
    func localURL(_ id: String) throws -> URL {
        guard let record = records[id], record.status == "finished", let path = record.localPath,
            FileManager.default.fileExists(atPath: path) else { throw failure("The offline file is unavailable. Download it again.") }
        let url = URL(fileURLWithPath: path)
        if record.kind == "hls", AVURLAsset(url: url).assetCache?.isPlayableOffline != true {
            throw failure("This stream is not available offline. Its media or license may have expired.")
        }
        return url
    }
    private func current(_ task: URLSessionTask) -> Record? {
        guard let id = task.taskDescription, let record = records[id] else { return nil }
        if tasks[id] == nil && (record.taskIdentifier == task.taskIdentifier || (!ready && record.taskIdentifier == nil)) { tasks[id] = task }
        guard tasks[id] === task else { return nil }
        return records[id]
    }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard var record = current(downloadTask), record.status == "downloading" else { return }
        let now = Date()
        if let (previousTime, previousBytes) = samples[record.id], now.timeIntervalSince(previousTime) > 0.2 {
            record.speedBytesPerSecond = Double(max(0, totalBytesWritten - previousBytes)) / now.timeIntervalSince(previousTime)
            samples[record.id] = (now, totalBytesWritten)
        } else if samples[record.id] == nil { samples[record.id] = (now, totalBytesWritten) }
        record.bytesDownloaded = totalBytesWritten
        record.totalBytes = max(0, totalBytesExpectedToWrite)
        record.fractionCompleted = record.totalBytes > 0 ? min(1, Double(totalBytesWritten) / Double(record.totalBytes)) : 0
        records[record.id] = record
        publish(record, progressOnly: true)
    }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard var record = current(downloadTask) else { return }
        do {
            guard let response = downloadTask.response as? HTTPURLResponse, (200...299).contains(response.statusCode) else {
                throw failure("The media server returned HTTP \((downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0). Play the title again to refresh its source.")
            }
            let mime = downloadTask.response?.mimeType?.lowercased() ?? ""
            guard mime.hasPrefix("video/") || mime == "application/octet-stream" else {
                throw failure("The server did not return a video file. HLS streams must use the HLS downloader.")
            }
            // Reject HTML/JSON/manifests even when a server labels them as binary.
            let handle = try FileHandle(forReadingFrom: location)
            let prefix = try handle.read(upToCount: 512) ?? Data()
            try handle.close()
            let text = String(decoding: prefix, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !text.hasPrefix("<"), !text.hasPrefix("{"), !text.hasPrefix("#extm3u"), !prefix.isEmpty else { throw failure("The source returned a page or playlist instead of a video file") }
            let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("Downloads").appendingPathComponent(record.id)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let safeName = (record.fileName as NSString).lastPathComponent
            let destination = folder.appendingPathComponent(safeName.isEmpty ? "video.mp4" : safeName)
            if FileManager.default.fileExists(atPath: destination.path) { try FileManager.default.removeItem(at: destination) }
            try FileManager.default.moveItem(at: location, to: destination)
            record.localPath = destination.path
            record.status = "finished"
            record.fractionCompleted = 1
        } catch { record.status = "failed"; record.error = error.localizedDescription }
        record.speedBytesPerSecond = 0
        records[record.id] = record
        publish(record)
    }
    func urlSession(_ session: URLSession, assetDownloadTask: AVAssetDownloadTask, didLoad timeRange: CMTimeRange, totalTimeRangesLoaded loadedTimeRanges: [NSValue], timeRangeExpectedToLoad: CMTimeRange) {
        guard var record = current(assetDownloadTask), record.status == "downloading" else { return }
        let expected = timeRangeExpectedToLoad.duration.seconds
        let loaded = loadedTimeRanges.reduce(0.0) { $0 + $1.timeRangeValue.duration.seconds }
        record.fractionCompleted = expected.isFinite && expected > 0 && loaded.isFinite ? min(0.99, max(0, loaded / expected)) : 0
        records[record.id] = record
        publish(record, progressOnly: true)
    }
    func urlSession(_ session: URLSession, assetDownloadTask: AVAssetDownloadTask, didFinishDownloadingTo location: URL) {
        guard var record = current(assetDownloadTask) else { return }
        // AVFoundation owns this location; moving the package breaks playback.
        record.localPath = location.path
        records[record.id] = record
        save()
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard var record = current(task) else { return }
        if let error {
            if let data = (error as NSError).userInfo[NSURLSessionDownloadTaskResumeData] as? Data { record.resumeDataBase64 = data.base64EncodedString() }
            record.status = "failed"
            record.error = MovieLandDownloadFailure.describe(error, stage: "background transfer")
        } else if record.kind == "hls" {
            if let path = record.localPath, AVURLAsset(url: URL(fileURLWithPath: path)).assetCache?.isPlayableOffline == true {
                record.status = "finished"
                record.fractionCompleted = 1
            } else {
                record.status = "failed"
                record.error = "The stream did not produce a playable offline asset. Live or protected streams may not support downloads."
            }
        }
        record.speedBytesPerSecond = 0
        tasks[record.id] = nil
        samples[record.id] = nil
        records[record.id] = record
        publish(record)
    }
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        guard let id = session.configuration.identifier else { return }
        save()
        completions.removeValue(forKey: id)?()
    }
    private func publish(_ record: Record, progressOnly: Bool = false) {
        if !progressOnly || Date().timeIntervalSince(lastSave) > 1 { save() }
        onProgress?(record.payload)
    }
    private func save() {
        if let data = try? JSONEncoder().encode(Array(records.values)) { UserDefaults.standard.set(data, forKey: storageKey) }
        lastSave = Date()
    }
    private func failure(_ message: String) -> NSError { NSError(domain: "MovieLandDownloads", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
}

@objc(MovieLandDownloadPlugin)
final class MovieLandDownloadPlugin: CAPPlugin, CAPBridgedPlugin, WKScriptMessageHandler {
    let identifier = "MovieLandDownloadPlugin"
    let jsName = "MovieLandDownload"
    let pluginMethods: [CAPPluginMethod] = ["start", "pause", "resume", "remove", "list", "beginCapture", "sources", "play"].compactMap {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private struct Source {
        var url: String
        var kind: String
        var page: String
        var seen: Date
        var session: String
        var userAgent: String?
        var frameID: String
        var epoch: String
        func payload(duration: Double?) -> [String: Any] {
            var value: [String: Any] = ["url": url, "kind": kind, "page": page]
            if let duration { value["durationSeconds"] = duration }
            return value
        }
    }
    private var captured: [Source] = []
    private var framePlayback: [String: (epoch: String, duration: Double, source: String)] = [:]
    private var captureSession: String?
    private var capturePage: String?
    private var playerError: String?
    private var installedCaptureScript: String?
    override func load() {
        super.load()
        MovieLandDownloads.shared.onProgress = { [weak self] payload in self?.notifyListeners("downloadProgress", data: payload) }
        guard let controller = webView?.configuration.userContentController else { return }
        controller.add(self, contentWorld: .page, name: "movieLandMedia")
    }
    @objc func beginCapture(_ call: CAPPluginCall) {
        guard let raw = call.getString("embedUrl"), let page = URL(string: raw),
            ["http", "https"].contains(page.scheme ?? "") else { call.reject("A player URL is required"); return }
        DispatchQueue.main.async {
            guard let controller = self.webView?.configuration.userContentController else { call.reject("Player is unavailable"); return }
            let session = UUID().uuidString
            self.captureSession = session
            self.capturePage = raw
            self.playerError = nil
            self.captured.removeAll()
            self.framePlayback.removeAll()
            // Replace only our script; preserve Capacitor and other plugins' scripts.
            let existing = controller.userScripts.filter { $0.source != self.installedCaptureScript }
            controller.removeAllUserScripts()
            existing.forEach { controller.addUserScript($0) }
            let script = Self.captureScript.replacingOccurrences(of: "__MOVIELAND_SESSION__", with: session)
            self.installedCaptureScript = script
            controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page))
            call.resolve(["session": session])
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !message.frameInfo.isMainFrame, let page = message.frameInfo.request.url,
            ["http", "https"].contains(page.scheme ?? ""),
            let body = message.body as? [String: String], let session = body["session"], session == captureSession,
            let frameID = body["frameID"], frameID.count <= 128, let epoch = body["epoch"] else { return }
        if body["kind"] == "playback" {
            if let duration = body["duration"].flatMap(Double.init), duration.isFinite, duration > 0,
                let source = body["videoSource"] {
                framePlayback[frameID] = (epoch: epoch, duration: duration, source: source)
            } else { framePlayback[frameID] = nil }
            return
        }
        guard let raw = body["url"], let url = URL(string: raw),
            ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.user == nil, url.password == nil,
            let kind = body["kind"], ["file", "hls"].contains(kind) else { return }
        captured.removeAll { Date().timeIntervalSince($0.seen) > 900 || ($0.url == raw && $0.frameID == frameID && $0.epoch == epoch) }
        captured.append(Source(url: raw, kind: kind, page: page.absoluteString, seen: Date(), session: session,
            userAgent: body["userAgent"].flatMap { $0.count <= 2048 && !$0.contains("\r") && !$0.contains("\n") ? $0 : nil }, frameID: frameID, epoch: epoch))
        captured = Array(captured.suffix(64))
    }
    private func playbackDuration(for source: Source) -> Double? {
        guard let playback = framePlayback[source.frameID], playback.epoch == source.epoch else { return nil }
        // A network video element identifies its file directly. A blob/MSE
        // element only establishes frame and load-generation provenance.
        if let url = URL(string: playback.source), ["http", "https"].contains(url.scheme ?? ""), url.absoluteString != source.url { return nil }
        return playback.duration
    }
    func recordPlayerResponse(_ response: WKNavigationResponse) {
        guard !response.isForMainFrame, let expected = capturePage.flatMap(URL.init(string:)),
            let http = response.response as? HTTPURLResponse, let actual = http.url,
            expected.path == actual.path,
            expected.host?.replacingOccurrences(of: "www.", with: "") == actual.host?.replacingOccurrences(of: "www.", with: "") else { return }
        playerError = http.statusCode >= 400 ? "This server returned HTTP \(http.statusCode) for this title. Choose another server." : nil
    }
    @objc func sources(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard call.getString("embedUrl") == self.capturePage, call.getString("session") == self.captureSession else {
                call.resolve(["items": []]); return
            }
            var result: [String: Any] = ["items": self.captured.filter { $0.session == self.captureSession && Date().timeIntervalSince($0.seen) < 900 }.reversed().map { $0.payload(duration: self.playbackDuration(for: $0)) }]
            if let error = self.playerError { result["playerError"] = error }
            call.resolve(result)
        }
    }
    @objc func start(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), UUID(uuidString: id) != nil,
            let raw = call.getString("url"), let url = URL(string: raw), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
            let name = call.getString("fileName") else { call.reject("A valid download id, HTTP media URL, and file name are required"); return }
        DispatchQueue.main.async {
            let source = self.captured.last { $0.url == raw && (call.getString("page") == nil || $0.page == call.getString("page")) && Date().timeIntervalSince($0.seen) < 900 }
            let kind = source?.kind ?? call.getString("kind") ?? "file"
            guard ["file", "hls"].contains(kind) else { call.reject("Unsupported media format"); return }
            guard let webView = self.webView else { call.reject("Player is unavailable"); return }
            webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
                DispatchQueue.main.async {
                    MovieLandDownloads.shared.whenReady {
                        Task { @MainActor in
                            var stage = "capture context"
                            do {
                                let matching = cookies.filter { cookie in
                                    let domain = cookie.domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))
                                    return url.host == domain || url.host?.hasSuffix(".\(domain)") == true
                                }
                                let userAgent = source?.userAgent ?? MovieLandDownloads.shared.records[id]?.userAgent
                                var preparedAsset: AVURLAsset?
                                var downloadCookies = matching
                                if kind == "hls" {
                                    matching.forEach { HTTPCookieStorage.shared.setCookie($0) }
                                    stage = "playlist validation"
                                    _ = try await MovieLandHLSPlaylist.validateVOD(url: url, userAgent: userAgent, referer: source?.page)
                                    downloadCookies = HTTPCookieStorage.shared.cookies(for: url) ?? matching
                                    let asset = MovieLandDownloads.asset(url: url, cookies: downloadCookies, userAgent: userAgent)
                                    preparedAsset = asset
                                    stage = "content protection"
                                    if try await asset.load(.hasProtectedContent) {
                                        call.reject("This protected stream requires provider support for offline licenses")
                                        return
                                    }
                                }
                                stage = "creating transfer"
                                let record = try MovieLandDownloads.shared.start(id: id, url: url, name: name, kind: kind, referer: source?.page, cookies: downloadCookies, userAgent: userAgent, preparedAsset: preparedAsset)
                                call.resolve(record.payload)
                            } catch { call.reject(MovieLandDownloadFailure.describe(error, stage: stage)) }
                        }
                    }
                }
            }
        }
    }

    @objc func pause(_ call: CAPPluginCall) { control(call) { try MovieLandDownloads.shared.pause($0).payload } }
    @objc func resume(_ call: CAPPluginCall) { control(call) { try MovieLandDownloads.shared.launch($0).payload } }
    @objc func remove(_ call: CAPPluginCall) { control(call) { try MovieLandDownloads.shared.remove($0); return [:] } }
    private func control(_ call: CAPPluginCall, action: @escaping (String) throws -> [String: Any]) {
        guard let id = call.getString("id") else { call.reject("A download id is required"); return }
        DispatchQueue.main.async {
            MovieLandDownloads.shared.whenReady {
                do { call.resolve(try action(id)) } catch { call.reject(error.localizedDescription) }
            }
        }
    }
    @objc func list(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            MovieLandDownloads.shared.whenReady { call.resolve(["items": MovieLandDownloads.shared.records.values.map { $0.payload }]) }
        }
    }
    @objc func play(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("A download id is required"); return }
        DispatchQueue.main.async {
            do {
                let url = try MovieLandDownloads.shared.localURL(id)
                guard let presenter = self.bridge?.viewController else { call.reject("Player is unavailable"); return }
                try AVAudioSession.sharedInstance().setCategory(.playback)
                let controller = AVPlayerViewController()
                controller.player = AVPlayer(url: url)
                presenter.present(controller, animated: true) { controller.player?.play() }
                call.resolve()
            } catch { call.reject(error.localizedDescription) }
        }
    }
    // Observe response metadata without reading bodies or changing responses.
    // A per-watch token prevents late messages from earlier players leaking in.
    private static let captureScript = #"""
    (() => {
      if (window.top === window || window.__movieLandCapture) return;
      window.__movieLandCapture = true;
      const seen = new Set();
      const frameID = Math.random().toString(36).slice(2) + Date.now().toString(36);
      let epoch = 0;
      let lastPlayback = '';
      const send = value => window.webkit.messageHandlers.movieLandMedia.postMessage({ ...value, frameID, epoch: String(epoch), session: '__MOVIELAND_SESSION__', userAgent: navigator.userAgent });
      const report = (raw, type = '') => {
        try {
          const url = new URL(raw, location.href);
          if (!/^https?:$/.test(url.protocol)) return;
          const path = url.pathname.toLowerCase();
          const kind = /\.m3u8$/.test(path) || /mpegurl/i.test(type) ? 'hls'
            : /\.(mp4|m4v|mov)$/.test(path) || /^video\/(mp4|quicktime)/i.test(type) ? 'file' : null;
          if (!kind || seen.has(epoch + ':' + url.href)) return;
          seen.add(epoch + ':' + url.href);
          if (seen.size > 64) seen.delete(seen.values().next().value);
          window.webkit.messageHandlers.movieLandMedia.postMessage({ url: url.href, kind, frameID, epoch: String(epoch), session: '__MOVIELAND_SESSION__', userAgent: navigator.userAgent });
        } catch {}
      };
      const originalFetch = window.fetch;
      if (originalFetch) window.fetch = function(...args) {
        const pending = originalFetch.apply(this, args);
        pending.then(response => { report(response.url, response.headers.get('content-type') || ''); }, () => {});
        return pending;
      };
      if (window.XMLHttpRequest) {
        const open = window.XMLHttpRequest.prototype.open;
        window.XMLHttpRequest.prototype.open = function(...args) {
          this.addEventListener('load', () => { try { report(this.responseURL, this.getResponseHeader('content-type') || ''); } catch {} }, { once: true });
          return open.apply(this, args);
        };
      }
      const scan = () => {
        const videos = Array.from(document.querySelectorAll('video'));
        videos.forEach(el => report(el.currentSrc || el.src || '', el.type || ''));
        document.querySelectorAll('video source').forEach(el => report(el.src || '', el.type || ''));
        const playing = videos.filter(el => !el.paused && !el.ended && el.readyState >= 2 && Number.isFinite(el.duration) && el.duration > 0)
          .sort((a, b) => b.duration - a.duration)[0];
        if (!playing) return;
        const key = epoch + ':' + playing.duration + ':' + (playing.currentSrc || playing.src || '');
        if (key === lastPlayback) return;
        lastPlayback = key;
        send({ kind: 'playback', duration: String(playing.duration), videoSource: playing.currentSrc || playing.src || '' });
      };
      const reset = () => { epoch++; lastPlayback = ''; send({ kind: 'playback', duration: '0', videoSource: '' }); };
      document.addEventListener('loadstart', reset, true);
      document.addEventListener('emptied', reset, true);
      document.addEventListener('loadedmetadata', scan, true);
      document.addEventListener('playing', scan, true);
      document.addEventListener('durationchange', scan, true);
      document.addEventListener('timeupdate', scan, true);
      document.addEventListener('DOMContentLoaded', () => {
        scan();
        new MutationObserver(scan).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'type'] });
      }, { once: true });
      try {
        new PerformanceObserver(list => list.getEntries().forEach(entry => report(entry.name)))
          .observe({ type: 'resource', buffered: true });
      } catch {}
    })();
    """#
}

struct MovieLandNavigationPolicy {
    let appScheme: String
    let appHost: String

    func allows(_ url: URL?, isMainFrame: Bool?) -> Bool {
        // A nil target is a new-window request, not an embedded navigation.
        guard let isMainFrame, let url, let scheme = url.scheme?.lowercased() else { return false }
        if scheme == appScheme.lowercased() {
            return url.host?.lowercased() == appHost.lowercased()
        }
        if ["about", "blob", "data"].contains(scheme) { return true }
        guard ["http", "https"].contains(scheme), let host = url.host else { return false }
        // Providers redirect and nest players on other hosts. Restrict the app
        // window, while letting HTTP(S) navigations stay inside existing frames.
        return !isMainFrame || host.lowercased() == appHost.lowercased()
    }
}

/// Forwards navigation-delegate messages to Capacitor while keeping external
/// pages inside existing frames and blocking app-window escapes.
///
/// This protects the native app from provider links, pop-up targets, and ad
/// redirects navigating the top-level WebView away from MovieLand. Video and
/// other subresource requests are unaffected because they do not go through
/// WKNavigationDelegate navigation policy callbacks.
private final class MovieLandNavigationDelegate: NSObject, WKNavigationDelegate {
    private static let navigationActionSelector = Selector(
        "webView:decidePolicyForNavigationAction:decisionHandler:"
    )
    private static let navigationResponseSelector = Selector(
        "webView:decidePolicyForNavigationResponse:decisionHandler:"
    )

    weak var downstream: WKNavigationDelegate?
    private let appScheme: String
    private let appHost: String


    private let onPlayerResponse: (WKNavigationResponse) -> Void

    init(downstream: WKNavigationDelegate?, appScheme: String, appHost: String, onPlayerResponse: @escaping (WKNavigationResponse) -> Void) {
        self.downstream = downstream
        self.onPlayerResponse = onPlayerResponse
        self.appScheme = appScheme
        self.appHost = appHost
        super.init()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard MovieLandNavigationPolicy(appScheme: appScheme, appHost: appHost).allows(navigationAction.request.url, isMainFrame: navigationAction.targetFrame?.isMainFrame) else {
            logBlocked(navigationAction.request.url)
            decisionHandler(.cancel)
            return
        }

        forwardNavigationAction(
            webView,
            navigationAction: navigationAction,
            decisionHandler: decisionHandler
        )
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        onPlayerResponse(navigationResponse)
        guard MovieLandNavigationPolicy(appScheme: appScheme, appHost: appHost).allows(navigationResponse.response.url, isMainFrame: navigationResponse.isForMainFrame) else {
            logBlocked(navigationResponse.response.url)
            decisionHandler(.cancel)
            return
        }

        forwardNavigationResponse(
            webView,
            navigationResponse: navigationResponse,
            decisionHandler: decisionHandler
        )
    }

    override func responds(to selector: Selector!) -> Bool {
        if selector == Self.navigationActionSelector || selector == Self.navigationResponseSelector {
            return true
        }

        return downstream?.responds(to: selector) ?? super.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        if selector == Self.navigationActionSelector || selector == Self.navigationResponseSelector {
            return nil
        }

        return downstream
    }

    private func logBlocked(_ url: URL?) {
        guard let url else { return }
        print("MovieLand blocked external WebView navigation: \(url.absoluteString)")
    }

    private func forwardNavigationAction(
        _ webView: WKWebView,
        navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let downstream, downstream.responds(to: Self.navigationActionSelector) else {
            decisionHandler(.allow)
            return
        }

        downstream.webView?(
            webView,
            decidePolicyFor: navigationAction,
            decisionHandler: decisionHandler
        )
    }

    private func forwardNavigationResponse(
        _ webView: WKWebView,
        navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        guard let downstream, downstream.responds(to: Self.navigationResponseSelector) else {
            decisionHandler(.allow)
            return
        }

        downstream.webView?(
            webView,
            decidePolicyFor: navigationResponse,
            decisionHandler: decisionHandler
        )
    }
}
