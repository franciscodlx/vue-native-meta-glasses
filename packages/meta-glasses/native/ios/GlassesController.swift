import AVFoundation
import Foundation
import os.log
import MWDATCamera
import MWDATCore
import UIKit
#if DEBUG
import MWDATMockDevice
#endif

// Same controller as rn-meta-glasses, flutter_meta_glasses and the rest of the family, the one tested with real
// Ray-Ban Meta on an iPhone. Keep them in sync; only the resource lookup differs (here the
// sample photo of the simulated glasses is drawn, not bundled).

// MARK: - Errors

/// Diagnostics in the device console (Console.app, or `xcrun devicectl … --console` with
/// OS_ACTIVITY_DT_MODE=YES): every error and every session/camera transition.
let glassesLog = Logger(subsystem: "dev.franciscodlx.meta-glasses", category: "glasses")

struct GlassesError: Error {
  let code: String
  let message: String
  init(_ code: String, _ message: String) {
    self.code = code
    self.message = message
    glassesLog.error("\(code, privacy: .public): \(message, privacy: .public)")
  }
}

/// Live preview: what JavaScript asked for in startPreview().
struct PreviewConfig: Equatable {
  var fps: Double = 5
  var maxSide: CGFloat = 480
  var jpegQuality: CGFloat = 0.5
  var includeBase64 = false
}

/// Turns the camera stream into a few small JPEG frames per second for JavaScript.
///
/// The SDK calls `offer` on its own thread for every frame (up to 30 fps). Frames are dropped,
/// not queued: one is encoded at a time and only when `1 / fps` has passed, so a slow bridge
/// never builds up a backlog. Each frame is a file (`meta-glasses-preview-<seq>.jpg`, the last 30
/// are kept: an image view may still be loading one) and, when asked, base64.
final class FrameSampler: @unchecked Sendable {
  private let lock = NSLock()
  private var config: PreviewConfig?
  private var lastAt: CFAbsoluteTime = 0
  private var busy = false
  private var seq = 0
  private let queue = DispatchQueue(label: "dev.franciscodlx.meta-glasses.preview", qos: .userInitiated)
  private let emit: ([String: Any]) -> Void
  private let dir = FileManager.default.temporaryDirectory

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
  }

  var active: Bool {
    lock.lock(); defer { lock.unlock() }
    return config != nil
  }

  func set(_ next: PreviewConfig?) {
    lock.lock()
    config = next
    lastAt = 0
    lock.unlock()
  }

  func offer(_ frame: VideoFrame) {
    lock.lock()
    let now = CFAbsoluteTimeGetCurrent()
    guard let config, !busy, now - lastAt >= 1 / max(config.fps, 0.5) else {
      lock.unlock()
      return
    }
    busy = true
    lastAt = now
    seq += 1
    let n = seq
    lock.unlock()
    queue.async { [self] in
      defer {
        lock.lock(); busy = false; lock.unlock()
      }
      autoreleasepool {
        guard let image = frame.makeUIImage() else { return }
        let scaled = Self.downscale(image, maxSide: config.maxSide)
        guard let jpeg = scaled.jpegData(compressionQuality: config.jpegQuality) else { return }
        let file = dir.appendingPathComponent("meta-glasses-preview-\(n).jpg")
        guard (try? jpeg.write(to: file)) != nil else { return }
        try? FileManager.default.removeItem(at: dir.appendingPathComponent("meta-glasses-preview-\(n - 30).jpg"))
        guard active else { return }
        emit([
          "uri": file.absoluteString,
          "base64": config.includeBase64 ? jpeg.base64EncodedString() : "",
          "width": Int(scaled.size.width * scaled.scale),
          "height": Int(scaled.size.height * scaled.scale),
          "bytes": jpeg.count,
          "seq": n,
          "timestamp": Date().timeIntervalSince1970 * 1000,
        ])
      }
    }
  }

  static func downscale(_ image: UIImage, maxSide: CGFloat) -> UIImage {
    let width = image.size.width * image.scale
    let height = image.size.height * image.scale
    let longest = max(width, height)
    guard longest > maxSide else { return image }
    let ratio = maxSide / longest
    let target = CGSize(width: (width * ratio).rounded(), height: (height * ratio).rounded())
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: target, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: target))
    }
  }
}

struct CameraConfig: Equatable {
  var quality: String = "medium"
  var frameRate: UInt = 15

  var resolution: StreamingResolution {
    switch quality {
    case "low": return .low
    case "high": return .high
    default: return .medium
    }
  }
}

private func sessionError(_ error: DeviceSessionError) -> GlassesError {
  switch error {
  case .notRegistered:
    return GlassesError("NOT_REGISTERED", "La app no está autorizada en Meta AI: llama a register().")
  case .noEligibleDevice:
    return GlassesError("NO_DEVICE", "No hay lentes listos para una sesión.")
  case .datAppOnTheGlassesUpdateRequired:
    return GlassesError("UPDATE_REQUIRED", "Actualiza la app de los lentes: Meta AI → Conexiones de apps (App Connections).")
  case .insufficientSDKVersion:
    return GlassesError("UPDATE_REQUIRED", "Los lentes requieren una versión más nueva de esta app.")
  case .thermalCritical, .thermalEmergency, .peakPowerShutdown, .batteryCritical:
    return GlassesError("DEVICE_HEALTH", "Los lentes rechazaron la sesión: \(error.description).")
  default:
    return GlassesError("SESSION_FAILED", "No se pudo iniciar la sesión: \(error.description).")
  }
}

private func streamError(_ error: StreamError) -> GlassesError {
  switch error {
  case .permissionDenied:
    return GlassesError("PERMISSION_DENIED", "Falta el permiso de cámara de los lentes (Meta AI → Conexiones de apps).")
  case .hingesClosed:
    return GlassesError("NO_DEVICE", "Los lentes están plegados: despliégalos.")
  case .deviceNotFound, .deviceNotConnected:
    return GlassesError("NO_DEVICE", "La cámara no llegó a los lentes (\(error.description)). Revisa el permiso de Red local de la app en Ajustes y que los lentes sigan conectados en Meta AI.")
  case .thermalHot, .batteryLow, .peakPowerLimit:
    return GlassesError("DEVICE_HEALTH", "Los lentes rechazaron la cámara: \(error.description).")
  case .timeout:
    return GlassesError("TIMEOUT", "La cámara de los lentes no respondió a tiempo.")
  case .photoCaptureFailed:
    return GlassesError("CAPTURE_FAILED", "Los lentes no entregaron la foto.")
  default:
    return GlassesError("CAMERA_FAILED", "Error de la cámara de los lentes: \(error.description).")
  }
}

// MARK: - Controller

@MainActor
final class GlassesController {
  private let emit: ([String: Any]) -> Void
  private var configured = false
  private var observing = false
  private var selector: AutoDeviceSelector?
  private var hasActiveDevice = false

  private var session: DeviceSession?
  private var sessionState: DeviceSessionState = .idle
  private var sessionToken: (any AnyListenerToken)?
  private var sessionErrorToken: (any AnyListenerToken)?
  /// Last error the SDK announced for the current session (its reason for closing it).
  private var lastSessionError: DeviceSessionError?
  private var glassesAppUpdate = false

  private var camera: MWDATCamera.Camera?
  private var cameraConfig = CameraConfig()
  private var streamState: StreamState = .stopped
  private var streamTokens: [any AnyListenerToken] = []

  private var pendingPhoto: (id: Int, cont: CheckedContinuation<PhotoData, Error>)?
  private var photoSeq = 0
  private var cameraPermission = "unknown"
  private var mock = false
  #if DEBUG
  private var mockGlasses: (any MockGlasses)?
  #endif

  /// Live preview frames (startPreview); fed by every camera stream this controller opens.
  nonisolated let frames: FrameSampler

  nonisolated init(emit: @escaping ([String: Any]) -> Void, onFrame: @escaping ([String: Any]) -> Void = { _ in }) {
    self.frames = FrameSampler(emit: onFrame)
    self.emit = emit
  }

  // MARK: setup

  func configure() async throws -> [String: Any] {
    try configureIfNeeded()
    observe()
    return await snapshot()
  }

  private func configureIfNeeded() throws {
    if configured { return }
    do {
      try Wearables.configure()
    } catch {
      guard case .alreadyConfigured = error else {
        throw GlassesError("NOT_CONFIGURED", "No se pudo configurar el SDK de Meta (\(error.description)). Revisa el bloque MWDAT del Info.plist.")
      }
    }
    configured = true
    selector = AutoDeviceSelector(wearables: Wearables.shared)
  }

  private func observe() {
    guard !observing else { return }
    observing = true
    var lastRegistration = Wearables.shared.registrationState
    Task { [weak self] in
      for await state in Wearables.shared.registrationStateStream() {
        guard let self else { return }
        // Unregistering stops every session (DAT 1.1.0). On the iPhone, after authorizing again the
        // camera never opened; a stale selector is one suspect, so each new registration gets a
        // fresh one, created early enough to find the glasses while the person grants permission.
        glassesLog.info("registration → \(self.registrationName(state), privacy: .public), devices: \(Wearables.shared.devices.count)")
        if state == .registered, lastRegistration != .registered { self.renewSelector() }
        lastRegistration = state
        await self.refreshPermission()
        self.publish()
      }
    }
    Task { [weak self] in
      for await _ in Wearables.shared.devicesStream() { self?.publish() }
    }
    watchSelector()
  }

  private var selectorTask: Task<Void, Never>?

  private func watchSelector() {
    selectorTask?.cancel()
    guard let selector else { return }
    selectorTask = Task { [weak self] in
      for await id in selector.activeDeviceStream() {
        if Task.isCancelled { return }
        self?.hasActiveDevice = id != nil
        self?.publish()
      }
    }
  }

  private func renewSelector() {
    guard session == nil else { return }
    selector = AutoDeviceSelector(wearables: Wearables.shared)
    hasActiveDevice = false
    watchSelector()
  }

  /// Runs an SDK call with a deadline. Some calls never return when the glasses or Meta AI are in
  /// an odd state (checkPermissionStatus after unregistering froze the app on the iPhone).
  private func deadline<T: Sendable>(_ seconds: TimeInterval, _ operation: @escaping @Sendable () async throws -> T) async throws -> T {
    try await withThrowingTaskGroup(of: T.self) { group in
      group.addTask { try await operation() }
      group.addTask {
        try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
        throw GlassesError("TIMEOUT", "Meta AI no respondió a tiempo.")
      }
      defer { group.cancelAll() }
      guard let first = try await group.next() else { throw GlassesError("TIMEOUT", "Meta AI no respondió a tiempo.") }
      return first
    }
  }

  private func publish() {
    Task { emit(await snapshot()) }
  }

  private func refreshPermission() async {
    guard configured, Wearables.shared.registrationState == .registered else {
      cameraPermission = "unknown"
      return
    }
    if let status = try? await deadline(5, { try await Wearables.shared.checkPermissionStatus(.camera) }) {
      cameraPermission = status == .granted ? "granted" : "denied"
    }
  }

  func snapshot() async -> [String: Any] {
    [
      "configured": configured,
      "registration": configured ? registrationName(Wearables.shared.registrationState) : "unavailable",
      "devices": configured ? Wearables.shared.devices.count : 0,
      "activeDevice": hasActiveDevice,
      "session": sessionName(sessionState),
      "camera": streamName(streamState),
      "cameraPermission": cameraPermission,
      "updateRequired": updateRequired(),
      "detail": configured ? diagnose() : "El SDK de Meta no está configurado: llama a configure().",
      "mock": mock,
    ]
  }

  // MARK: registration

  private func requireConfigured() throws {
    guard configured else { throw GlassesError("NOT_CONFIGURED", "Llama a configure() primero.") }
  }

  func register() async throws {
    try requireConfigured()
    if Wearables.shared.registrationState == .registered { return publish() }
    do {
      try await Wearables.shared.startRegistration()
    } catch .alreadyRegistered {
      publish()
    } catch .metaAINotInstalled {
      throw GlassesError("REGISTRATION_FAILED", "Instala la app Meta AI y vincula tus lentes.")
    } catch {
      throw GlassesError("REGISTRATION_FAILED", "Falló el registro con Meta AI: \(error.description).")
    }
  }

  func unregister() async throws {
    try requireConfigured()
    await disconnect()
    cameraPermission = "unknown"
    do {
      try await Wearables.shared.startUnregistration()
    } catch .alreadyUnregistered {
      publish()
    } catch {
      throw GlassesError("REGISTRATION_FAILED", "No se pudo quitar la autorización: \(error.description).")
    }
  }

  func handleUrl(_ raw: String) async -> Bool {
    guard configured, let url = URL(string: raw) else { return false }
    let handled = (try? await deadline(10, { try await Wearables.shared.handleUrl(url) })) ?? false
    await refreshPermission()
    publish()
    return handled
  }

  func requestCameraPermission() async throws -> String {
    try requireConfigured()
    guard Wearables.shared.registrationState == .registered else {
      throw GlassesError("NOT_REGISTERED", "Primero autoriza la app en Meta AI (register()).")
    }
    // Meta AI asks the glasses for the permission: with none linked to this app the SDK waits and
    // ends in requestTimeout (found on the iPhone). Fail with the reason instead, after a short
    // wait: right after register() Meta AI takes a few seconds to list the glasses again (seen on
    // the iPhone: six NO_DEVICE in a row, then it worked).
    if Wearables.shared.devices.isEmpty {
      _ = await waitFor(5) { !Wearables.shared.devices.isEmpty }
    }
    guard !Wearables.shared.devices.isEmpty else {
      throw GlassesError("NO_DEVICE", "No se puede pedir el permiso: \(diagnose())")
    }
    do {
      let status = try await Wearables.shared.requestPermission(.camera)
      cameraPermission = status == .granted ? "granted" : "denied"
      publish()
      return cameraPermission
    } catch {
      throw permissionError(error)
    }
  }

  private func permissionError(_ error: PermissionError) -> GlassesError {
    switch error {
    case .noDevice, .noDeviceWithConnection, .connectionError:
      return GlassesError("NO_DEVICE", "No se pudo pedir el permiso (\(error.description)). \(diagnose())")
    case .metaAINotInstalled:
      return GlassesError("REGISTRATION_FAILED", "Instala la app Meta AI y vincula tus lentes.")
    case .requestInProgress:
      return GlassesError("BUSY", "Ya hay una solicitud de permiso abierta en Meta AI.")
    case .requestTimeout:
      return GlassesError("TIMEOUT", "Meta AI no respondió a la solicitud de permiso. \(diagnose())")
    default:
      return GlassesError("PERMISSION_DENIED", "No se pudo pedir el permiso: \(error.description).")
    }
  }

  // MARK: session

  /// Ensures a started session. The SDK allows one session per device and keeps it alive until it
  /// reports `.stopped`, so this object holds on to its session until then (found on the iPhone:
  /// dropping it early made the next connect fail with `sessionAlreadyExists`).
  func connect(timeout: TimeInterval) async throws {
    try requireConfigured()
    guard Wearables.shared.registrationState == .registered else {
      throw GlassesError("NOT_REGISTERED", "La app no está autorizada en Meta AI: llama a register().")
    }
    if let current = session {
      switch sessionState {
      case .started:
        return
      case .paused:
        // Taken off or link dropped for a moment: the same session comes back.
        current.resume()
        if await waitFor(timeout, { [weak self] in self?.sessionState == .started || self?.session == nil }),
           session != nil {
          return
        }
        await stopSession()
      case .idle, .starting:
        if await waitFor(timeout, { [weak self] in self?.sessionState == .started || self?.session == nil }),
           session != nil {
          return
        }
        await stopSession()
      case .stopping, .stopped:
        await stopSession()
      @unknown default:
        await stopSession()
      }
    }
    guard let selector else { throw GlassesError("NOT_CONFIGURED", "Llama a configure() primero.") }
    if !(await waitFor(timeout) { [weak self] in self?.hasActiveDevice == true }) {
      throw GlassesError("NO_DEVICE", "No hay lentes listos. \(diagnose())")
    }
    let newSession = try await createSession(selector)
    session = newSession
    sessionState = .idle
    lastSessionError = nil
    sessionErrorToken = newSession.errorPublisher.listen { [weak self] error in
      Task { @MainActor in
        // `.stopped` may have cleared `session` already: still keep the reason of this session.
        guard let self, self.session == nil || self.session === newSession else { return }
        glassesLog.error("session error: \(String(describing: error), privacy: .public) — \(error.description, privacy: .public)")
        self.lastSessionError = error
        if error == .datAppOnTheGlassesUpdateRequired { self.glassesAppUpdate = true }
      }
    }
    sessionToken = newSession.statePublisher.listen { [weak self] state in
      Task { @MainActor in
        guard let self, self.session === newSession else { return }
        glassesLog.info("session → \(String(describing: state), privacy: .public)")
        self.sessionState = state
        if state == .stopped {
          self.releaseCamera(reason: GlassesError("SESSION_FAILED", "La sesión con los lentes terminó."))
          self.session = nil
          self.sessionToken = nil
          self.sessionErrorToken = nil
        }
        self.publish()
      }
    }
    do {
      try newSession.start()
    } catch {
      await stopSession()
      throw sessionError(error)
    }
    let started = await waitFor(timeout) { [weak self] in
      self?.sessionState == .started || self?.session == nil
    }
    guard started, session != nil, sessionState == .started else {
      // Give the SDK's error announcement a moment: it can arrive just after `.stopped`.
      _ = await waitFor(0.5) { [weak self] in self?.lastSessionError != nil }
      let reason = lastSessionError
      await stopSession()
      if let reason { throw sessionError(reason) }
      throw GlassesError(started ? "SESSION_FAILED" : "TIMEOUT", "Los lentes no abrieron la sesión. \(diagnose())")
    }
  }

  /// createSession, retried once when the SDK still has a session for the device (one that is
  /// finishing its stop, or one this object lost track of).
  private func createSession(_ selector: AutoDeviceSelector) async throws -> DeviceSession {
    for attempt in 1...2 {
      do {
        return try Wearables.shared.createSession(deviceSelector: selector)
      } catch {
        if error == .datAppOnTheGlassesUpdateRequired { glassesAppUpdate = true; publish() }
        guard error == .sessionAlreadyExists, attempt == 1 else { throw sessionError(error) }
        await stopSession()
        try? await Task.sleep(nanoseconds: 1_500_000_000)
      }
    }
    throw GlassesError("SESSION_FAILED", "Los lentes siguen con una sesión abierta: reinicia la app.")
  }

  /// Stops the camera and the session and waits (up to 5 s) until the SDK reports it stopped.
  private func stopSession() async {
    stopCamera()
    guard let current = session else { return }
    current.stop()
    _ = await waitFor(5) { [weak self] in self?.session !== current }
    if session === current {
      session = nil
      sessionToken = nil
      sessionErrorToken = nil
    }
    sessionState = .stopped
  }

  func disconnect() async {
    stopPreview()
    await stopSession()
    publish()
  }

  // MARK: camera

  func startCamera(_ config: CameraConfig, timeout: TimeInterval) async throws {
    if camera != nil, streamState == .streaming, config == cameraConfig { return }
    if camera != nil { stopCamera() }
    try await connect(timeout: timeout)
    guard let session else { throw GlassesError("SESSION_FAILED", "No hay sesión con los lentes.") }

    await refreshPermission()
    guard cameraPermission == "granted" else {
      throw GlassesError("PERMISSION_DENIED", "Falta el permiso de cámara de los lentes: llama a requestCameraPermission().")
    }

    let configuration = StreamConfiguration(videoCodec: .raw, resolution: config.resolution, frameRate: config.frameRate)
    var added: MWDATCamera.Camera?
    do {
      added = try session.addCamera(config: configuration)
    } catch .capabilityAlreadyActive {
      // A camera this object no longer holds is still attached: only a fresh session clears it.
      await stopSession()
      try await connect(timeout: timeout)
      guard let fresh = self.session else { throw GlassesError("SESSION_FAILED", "No hay sesión con los lentes.") }
      do {
        added = try fresh.addCamera(config: configuration)
      } catch {
        throw sessionError(error)
      }
    } catch {
      throw sessionError(error)
    }
    guard let added else { throw GlassesError("CAMERA_FAILED", "Los lentes no aceptaron abrir la cámara.") }
    camera = added
    cameraConfig = config
    var lastError: GlassesError?
    var wasActive = false
    let stream = added.stream
    streamTokens = [
      stream.statePublisher.listen { [weak self] state in
        Task { @MainActor in
          guard let self, self.camera === added else { return }
          glassesLog.info("camera → \(String(describing: state), privacy: .public)")
          self.streamState = state
          if state == .starting || state == .streaming { wasActive = true }
          // A stream that stopped on its own (link lost, glasses folded) still holds the camera
          // capability on the session: release it, or the next addCamera fails with
          // capabilityAlreadyActive (found on the iPhone).
          // Only after it was active: a replayed initial `.stopped` must not close a new camera.
          if state == .stopped, wasActive { self.releaseCamera(reason: GlassesError("NO_DEVICE", "La cámara de los lentes se cerró: \(self.diagnose())")) }
          self.publish()
        }
      },
      stream.videoFramePublisher.listen { [frames] frame in frames.offer(frame) },
      stream.photoDataPublisher.listen { [weak self] photo in
        Task { @MainActor in self?.settlePhoto(.success(photo)) }
      },
      stream.errorPublisher.listen { [weak self] error in
        Task { @MainActor in
          let mapped = streamError(error)
          lastError = mapped
          self?.settlePhoto(.failure(mapped))
        }
      },
    ]
    stream.start()
    let streaming = await waitFor(timeout) { [weak self] in
      self?.streamState == .streaming || self?.camera == nil || lastError != nil
    }
    guard streaming, camera != nil, streamState == .streaming else {
      stopCamera()
      throw lastError ?? GlassesError("TIMEOUT", "La cámara de los lentes no arrancó. \(diagnose())")
    }
  }

  // MARK: live preview

  /// Opens session and camera if needed and sends `config.fps` JPEG frames per second to
  /// `onFrame` until stopPreview(), stopCamera() or disconnect(). Survives the camera reopening.
  func startPreview(_ config: PreviewConfig, timeout: TimeInterval) async throws {
    frames.set(config)
    do {
      if camera == nil || streamState != .streaming {
        try await startCamera(cameraConfig, timeout: timeout)
      }
    } catch {
      frames.set(nil)
      throw error
    }
    glassesLog.info("preview on: \(config.fps, privacy: .public) fps, \(Int(config.maxSide), privacy: .public) px")
  }

  func stopPreview() {
    if frames.active { glassesLog.info("preview off") }
    frames.set(nil)
  }

  func stopCamera() {
    stopPreview()
    releaseCamera(reason: GlassesError("CAMERA_FAILED", "Se cerró la cámara."))
    publish()
  }

  /// Forgets the camera AND detaches it from the session, so a new one can be added.
  /// `reason` is only built when a photo is waiting for it: closing the camera on purpose must not
  /// show up in the console as an error (it did, on the iPhone).
  private func releaseCamera(reason: @autoclosure () -> GlassesError) {
    let current = camera
    streamTokens.removeAll()
    camera = nil
    streamState = .stopped
    if pendingPhoto != nil { settlePhoto(.failure(reason())) }
    current?.stream.stop()
    current?.stop()
  }

  // MARK: photo

  func capturePhoto(maxSide: CGFloat, jpegQuality: CGFloat, includeBase64: Bool, timeout: TimeInterval) async throws -> [String: Any] {
    let start = CFAbsoluteTimeGetCurrent()
    if camera == nil || streamState != .streaming {
      try await startCamera(cameraConfig, timeout: timeout)
    }
    guard let camera else { throw GlassesError("CAMERA_FAILED", "La cámara de los lentes no quedó abierta.") }
    guard pendingPhoto == nil else { throw GlassesError("BUSY", "Ya hay una foto en curso.") }

    photoSeq += 1
    let id = photoSeq
    let photo: PhotoData = try await withCheckedThrowingContinuation { cont in
      pendingPhoto = (id, cont)
      if !camera.stream.capturePhoto(format: .jpeg) {
        settlePhoto(.failure(GlassesError("CAPTURE_FAILED", "Los lentes rechazaron la captura.")))
        return
      }
      // The SDK reports photoCaptureFailed after 10 s; this is the backstop.
      let deadline = min(timeout, 12)
      Task { @MainActor [weak self] in
        try? await Task.sleep(nanoseconds: UInt64(deadline * 1_000_000_000))
        guard self?.pendingPhoto?.id == id else { return }
        self?.settlePhoto(.failure(GlassesError("TIMEOUT", "Los lentes no entregaron la foto a tiempo.")))
      }
    }

    guard let image = UIImage(data: photo.data) else {
      throw GlassesError("CAPTURE_FAILED", "No se pudo decodificar la foto de los lentes.")
    }
    let resized = downscale(image, maxSide: maxSide)
    guard let jpeg = resized.jpegData(compressionQuality: jpegQuality) else {
      throw GlassesError("CAPTURE_FAILED", "No se pudo codificar la foto.")
    }
    glassesLog.info("photo \(Int(resized.size.width * resized.scale))×\(Int(resized.size.height * resized.scale)) in \(Int((CFAbsoluteTimeGetCurrent() - start) * 1000)) ms")
    let timestamp = Date().timeIntervalSince1970 * 1000
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("meta-glasses-\(Int(timestamp)).jpg")
    do {
      try jpeg.write(to: file)
    } catch {
      throw GlassesError("CAPTURE_FAILED", "No se pudo guardar la foto: \(error.localizedDescription)")
    }
    return [
      "uri": file.absoluteString,
      "base64": includeBase64 ? jpeg.base64EncodedString() : "",
      "width": Int(resized.size.width * resized.scale),
      "height": Int(resized.size.height * resized.scale),
      "bytes": jpeg.count,
      "originalWidth": Int(image.size.width * image.scale),
      "originalHeight": Int(image.size.height * image.scale),
      "latencyMs": Int((CFAbsoluteTimeGetCurrent() - start) * 1000),
      "timestamp": timestamp,
    ]
  }

  private func settlePhoto(_ result: Result<PhotoData, Error>) {
    guard let pending = pendingPhoto else { return }
    pendingPhoto = nil
    pending.cont.resume(with: result)
  }

  private func downscale(_ image: UIImage, maxSide: CGFloat) -> UIImage {
    let width = image.size.width * image.scale
    let height = image.size.height * image.scale
    let longest = max(width, height)
    guard longest > maxSide else { return image }
    let ratio = maxSide / longest
    let target = CGSize(width: (width * ratio).rounded(), height: (height * ratio).rounded())
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: target, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: target))
    }
  }

  // MARK: simulated glasses

  func enableMock(imageUri: String) async throws {
    #if DEBUG
    if mockGlasses == nil {
      MockDeviceKit.shared.enable(config: MockDeviceKitConfig(initiallyRegistered: true, initialPermissionsGranted: true))
      // On relaunch the simulated permission can arrive late: set it explicitly (voice-agent).
      MockDeviceKit.shared.permissions.set(.camera, .granted)
      do {
        let glasses = try MockDeviceKit.shared.pairGlasses(model: .rayBanMeta)
        glasses.powerOn()
        glasses.unfold()
        glasses.don()
        mockGlasses = glasses
      } catch {
        throw GlassesError("MOCK_UNAVAILABLE", "No se pudieron emparejar los lentes simulados: \(error)")
      }
    }
    guard let image = mockImageURL(imageUri) else {
      throw GlassesError("MOCK_UNAVAILABLE", "No se encontró la imagen de los lentes simulados.")
    }
    mockGlasses?.services.camera.setCapturedImage(fileURL: image)
    mockGlasses?.services.camera.setCameraFeed(fileURL: image)
    mock = true
    try configureIfNeeded()
    observe()
    await refreshPermission()
    publish()
    #else
    throw GlassesError("MOCK_UNAVAILABLE", "Los lentes simulados solo existen en builds Debug.")
    #endif
  }

  func disableMock() async {
    #if DEBUG
    guard mockGlasses != nil else { return }
    await disconnect()
    await MockDeviceKit.shared.disable()
    mockGlasses = nil
    mock = false
    publish()
    #endif
  }

  private func mockImageURL(_ uri: String) -> URL? {
    if !uri.isEmpty { return URL(string: uri).flatMap { $0.isFileURL ? $0 : nil } ?? URL(fileURLWithPath: uri) }
    return MockResources.sampleImage()
  }

  // MARK: helpers

  private func waitFor(_ seconds: TimeInterval, _ done: @escaping @MainActor () -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while !done() {
      if Date() > deadline { return false }
      try? await Task.sleep(nanoseconds: 100_000_000)
    }
    return true
  }

  private func updateRequired() -> String {
    guard configured else { return "none" }
    for id in Wearables.shared.devices {
      switch Wearables.shared.deviceForIdentifier(id)?.compatibility() {
      case .deviceUpdateRequired: return "firmware"
      case .sdkUpdateRequired: return "sdk"
      default: continue
      }
    }
    return glassesAppUpdate ? "glassesApp" : "none"
  }

  /// Turns the SDK state into something the person can fix.
  private func diagnose() -> String {
    switch Wearables.shared.registrationState {
    case .unavailable: return "Meta AI no está disponible: instálala y vincula tus lentes."
    case .available: return "Autoriza esta app en Meta AI (register())."
    case .registering: return "Esperando la autorización en Meta AI…"
    case .registered: break
    @unknown default: break
    }
    let ids = Wearables.shared.devices
    guard !ids.isEmpty else {
      // Only one Wearables DAT app can use the glasses at a time (Meta's BirdSpotter sample): with
      // another app registered, this one sees no glasses (found on the iPhone with two demos).
      return "Esta app no ve tus lentes. Si otra app que usa los lentes está abierta o autorizada, ciérrala o quítale la autorización; si no, abre Meta AI y comprueba que tus lentes están vinculados y encendidos."
    }
    var reasons: [String] = []
    for id in ids {
      guard let device = Wearables.shared.deviceForIdentifier(id) else { continue }
      let name = device.nameOrId()
      switch device.compatibility() {
      case .deviceUpdateRequired: reasons.append("\(name): actualiza el firmware desde Meta AI.")
      case .sdkUpdateRequired: reasons.append("\(name): requieren una versión más nueva de esta app.")
      default:
        switch device.linkState {
        case .connected:
          reasons.append(hasActiveDevice ? "\(name): listos." : "\(name): conectados; despliégalos y póntelos.")
        case .connecting: reasons.append("\(name): conectándose…")
        case .disconnected: reasons.append("\(name): sin enlace con Meta AI. Abre Meta AI y espera a que aparezcan conectados (el audio Bluetooth puede seguir conectado aunque este enlace no).")
        }
      }
    }
    if cameraPermission == "denied" { reasons.append("Falta el permiso de cámara en Meta AI.") }
    return reasons.joined(separator: " ")
  }

  private func registrationName(_ state: RegistrationState) -> String {
    switch state {
    case .unavailable: return "unavailable"
    case .available: return "available"
    case .registering: return "registering"
    case .registered: return "registered"
    @unknown default: return "unavailable"
    }
  }

  private func sessionName(_ state: DeviceSessionState) -> String {
    switch state {
    case .idle: return "idle"
    case .starting: return "starting"
    case .started: return "started"
    case .paused: return "paused"
    case .stopping: return "stopping"
    case .stopped: return "stopped"
    @unknown default: return "idle"
    }
  }

  private func streamName(_ state: StreamState) -> String {
    switch state {
    case .stopped: return "stopped"
    case .waitingForDevice: return "waitingForDevice"
    case .starting: return "starting"
    case .streaming: return "streaming"
    case .paused: return "paused"
    case .stopping: return "stopping"
    @unknown default: return "stopped"
    }
  }
}

/// The sample photo of the simulated glasses. A NativeScript plugin cannot ship iOS resources,
/// so it is drawn once and written to Caches (the same picture the other libraries bundle).
private enum MockResources {
  static func sampleImage() -> URL? {
    let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("vue-native-meta-glasses-mock.jpg")
    if FileManager.default.fileExists(atPath: url.path) { return url }
    let size = CGSize(width: 960, height: 720)
    let image = UIGraphicsImageRenderer(size: size).image { context in
      let cg = context.cgContext
      let colors = [UIColor(red: 0.55, green: 0.75, blue: 0.95, alpha: 1).cgColor, UIColor(red: 0.95, green: 0.85, blue: 0.7, alpha: 1).cgColor]
      if let sky = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: [0, 1]) {
        cg.drawLinearGradient(sky, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
      }
      UIColor(red: 0.45, green: 0.32, blue: 0.22, alpha: 1).setFill()
      cg.fill(CGRect(x: 0, y: size.height - 260, width: size.width, height: 260))
      let dots: [UIColor] = [.systemRed, .systemOrange, .systemYellow, .systemGreen, .systemBlue, .systemPurple]
      for (i, color) in dots.enumerated() {
        color.setFill()
        cg.fillEllipse(in: CGRect(x: 150 + CGFloat(i) * 110, y: size.height - 290, width: 90, height: 90))
      }
      let style = NSMutableParagraphStyle()
      style.alignment = .center
      ("Lentes simulados" as NSString).draw(
        in: CGRect(x: 0, y: 170, width: size.width, height: 80),
        withAttributes: [.font: UIFont.boldSystemFont(ofSize: 56), .foregroundColor: UIColor.white, .paragraphStyle: style,
                         .strokeColor: UIColor.black, .strokeWidth: -3])
      ("vue-native-meta-glasses · MockDeviceKit" as NSString).draw(
        in: CGRect(x: 0, y: 260, width: size.width, height: 40),
        withAttributes: [.font: UIFont.systemFont(ofSize: 28), .foregroundColor: UIColor.white, .paragraphStyle: style])
    }
    guard let data = image.jpegData(compressionQuality: 0.8), (try? data.write(to: url)) != nil else { return nil }
    return url
  }
}
