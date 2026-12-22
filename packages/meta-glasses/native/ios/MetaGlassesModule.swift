/// Vue Native module over GlassesController (Meta Wearables DAT).
///
/// One method, `call(method, argsJson)`, answers a JSON string; errors go back as
/// "CODE: message" and every status change as the global event `metaGlassesStatus`. Meta AI's
/// callback URL arrives through NotificationCenter: the app's SceneDelegate posts it (see the
/// README), so it reaches the SDK even before JavaScript runs.
final class MetaGlassesModule: NativeModule {
  var moduleName: String { "MetaGlasses" }

  /// Name the SceneDelegate posts Meta AI's callback URL under (`userInfo["url"]`).
  static let openUrlNotification = Notification.Name("VueNativeMetaGlassesOpenURL")

  private lazy var controller = GlassesController(
    emit: { status in
      guard let json = Self.json(status) else { return }
      DispatchQueue.main.async {
        NativeBridge.shared.dispatchGlobalEvent("metaGlassesStatus", payload: ["status": json])
      }
    },
    onFrame: { frame in
      guard let json = Self.json(frame) else { return }
      DispatchQueue.main.async {
        NativeBridge.shared.dispatchGlobalEvent("metaGlassesFrame", payload: ["frame": json])
      }
    })
  private var urlObserver: NSObjectProtocol?

  init() {
    urlObserver = NotificationCenter.default.addObserver(
      forName: Self.openUrlNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let self, let url = (note.userInfo?["url"] as? URL)?.absoluteString else { return }
      let controller = self.controller
      Task { @MainActor in _ = await controller.handleUrl(url) }
    }
  }

  func invoke(method: String, args: [Any], callback: @escaping (Any?, String?) -> Void) {
    guard method == "call", let name = args.first as? String else {
      callback(nil, "UNKNOWN: Método desconocido: \(method)")
      return
    }
    let json = args.count > 1 ? args[1] as? String ?? "{}" : "{}"
    let options = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] ?? [:]
    let controller = self.controller
    Task { @MainActor in
      do {
        if name == "handleUrl" {
          let handled = await controller.handleUrl(options["url"] as? String ?? "")
          callback(handled ? "true" : "false", nil)
          return
        }
        let result = try await Self.run(name, options, controller)
        callback(result.flatMap(Self.json) ?? "null", nil)
      } catch let error as GlassesError {
        callback(nil, "\(error.code): \(error.message)")
      } catch {
        callback(nil, "UNKNOWN: \(error)")
      }
    }
  }

  /// Closes camera and session without waiting (reload or exit). The SDK must not keep a
  /// session the next bundle would collide with ("session already exists").
  func destroy() {
    if let urlObserver { NotificationCenter.default.removeObserver(urlObserver) }
    urlObserver = nil
    let controller = self.controller
    Task { @MainActor in await controller.disconnect() }
  }

  @MainActor
  private static func run(_ method: String, _ options: [String: Any], _ controller: GlassesController) async throws -> [String: Any]? {
    let timeout = TimeInterval((options["timeoutMs"] as? NSNumber)?.intValue ?? 20_000) / 1000
    switch method {
    case "configure": return try await controller.configure()
    case "getStatus": return await controller.snapshot()
    case "register": try await controller.register(); return nil
    case "unregister": try await controller.unregister(); return nil
    case "requestCameraPermission": return ["status": try await controller.requestCameraPermission()]
    case "connect": try await controller.connect(timeout: timeout); return nil
    case "startCamera":
      let config = CameraConfig(
        quality: options["quality"] as? String ?? "medium",
        frameRate: UInt((options["frameRate"] as? NSNumber)?.intValue ?? 15))
      try await controller.startCamera(config, timeout: timeout)
      return nil
    case "capturePhoto":
      return try await controller.capturePhoto(
        maxSide: CGFloat((options["maxSide"] as? NSNumber)?.doubleValue ?? 1024),
        jpegQuality: CGFloat((options["jpegQuality"] as? NSNumber)?.doubleValue ?? 0.7),
        includeBase64: options["includeBase64"] as? Bool ?? false,
        timeout: timeout)
    case "startPreview":
      try await controller.startPreview(
        PreviewConfig(
          fps: (options["fps"] as? NSNumber)?.doubleValue ?? 5,
          maxSide: CGFloat((options["maxSide"] as? NSNumber)?.doubleValue ?? 480),
          jpegQuality: CGFloat((options["jpegQuality"] as? NSNumber)?.doubleValue ?? 0.5),
          includeBase64: options["includeBase64"] as? Bool ?? false),
        timeout: timeout)
      return nil
    case "stopPreview": controller.stopPreview(); return nil
    case "stopCamera": controller.stopCamera(); return nil
    case "disconnect": await controller.disconnect(); return nil
    case "getAudioRoute": return audioRoute()
    case "enableMock": try await controller.enableMock(imageUri: options["imageUri"] as? String ?? ""); return nil
    case "disableMock": await controller.disableMock(); return nil
    default: throw GlassesError("UNKNOWN", "Método desconocido: \(method)")
    }
  }

  private static func audioRoute() -> [String: Any] {
    let route = AVAudioSession.sharedInstance().currentRoute
    let output = route.outputs.first
    let input = route.inputs.first
    let bluetooth: [AVAudioSession.Port] = [.bluetoothHFP, .bluetoothA2DP, .bluetoothLE]
    return [
      "output": output?.portType.rawValue ?? "",
      "outputName": output?.portName ?? "",
      "input": input?.portType.rawValue ?? "",
      "inputName": input?.portName ?? "",
      "bluetooth": output.map { bluetooth.contains($0.portType) } ?? false,
    ]
  }

  private static func json(_ value: [String: Any]) -> String? {
    guard JSONSerialization.isValidJSONObject(value),
          let data = try? JSONSerialization.data(withJSONObject: value) else { return nil }
    return String(data: data, encoding: .utf8)
  }
}
