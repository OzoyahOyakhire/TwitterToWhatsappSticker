import ExpoModulesCore
import UIKit

/**
 * JS-facing API of the WhatsApp sticker-pack hand-off on iOS.
 *
 * iOS has no sticker ContentProvider: to add a pack to WhatsApp, an app puts a
 * JSON payload (base64 WebP stickers + a base64 PNG tray image) on the
 * pasteboard with the private type `net.whatsapp.third-party.sticker-pack` and
 * opens `whatsapp://stickerPack`. WhatsApp then shows a preview and the person
 * taps Add. See github.com/WhatsApp/stickers (iOS sample).
 *
 * All functions return plain dictionaries/lists so failures never cross the
 * bridge as exceptions.
 */
public class WhatsAppStickersModule: Module {
  private static let pasteboardType = "net.whatsapp.third-party.sticker-pack"
  private static let maxTrayBytes = 50 * 1024
  private static let maxStickerBytes = 500 * 1024
  private static let minStickers = 3
  private static let maxStickers = 30
  private static let maxNameLength = 128
  private static let maxAccessibilityLength = 255

  public func definition() -> ModuleDefinition {
    Name("WhatsAppStickers")

    AsyncFunction("getStatus") { () -> [String: Any] in
      return [
        "whatsappInstalled": Self.isWhatsAppInstalled(),
        "businessInstalled": false,
        "authority": ""
      ]
    }.runOnQueue(.main)

    AsyncFunction("addStickerPack") { (request: [String: Any]) -> [String: Any] in
      return Self.addStickerPack(request: request)
    }.runOnQueue(.main)

    // WhatsApp doesn't expose its sticker whitelist on iOS, so we can't check it.
    AsyncFunction("isPackAdded") { (_: String) -> Bool in
      return false
    }

    AsyncFunction("listPacks") { () -> [[String: Any]] in
      return []
    }
  }

  private static func isWhatsAppInstalled() -> Bool {
    guard let probe = URL(string: "whatsapp://") else {
      return false
    }
    return UIApplication.shared.canOpenURL(probe)
  }

  private static func addStickerPack(request: [String: Any]) -> [String: Any] {
    guard let identifier = request["identifier"] as? String, !identifier.isEmpty,
          let name = request["name"] as? String, !name.isEmpty,
          let publisher = request["publisher"] as? String, !publisher.isEmpty,
          let trayIconUri = request["trayIconUri"] as? String,
          let stickers = request["stickers"] as? [[String: Any]] else {
      return ["ok": false, "reason": "invalid_pack", "message": "The pack request is malformed."]
    }

    if stickers.count < minStickers || stickers.count > maxStickers {
      return ["ok": false, "reason": "invalid_pack", "message": "WhatsApp needs between 3 and 30 stickers in a pack."]
    }
    if identifier.count > maxNameLength || identifier.contains("..") || identifier.contains("/") {
      return ["ok": false, "reason": "invalid_pack", "message": "That pack identifier can't be used."]
    }

    guard let trayData = readFile(uri: trayIconUri), !trayData.isEmpty, trayData.count <= maxTrayBytes else {
      return ["ok": false, "reason": "invalid_pack", "message": "The tray icon couldn't be read or is larger than 50 KB."]
    }

    var stickerPayloads: [[String: Any]] = []
    for (index, sticker) in stickers.enumerated() {
      guard let uri = sticker["uri"] as? String,
            let data = readFile(uri: uri), !data.isEmpty, data.count <= maxStickerBytes else {
        return ["ok": false, "reason": "invalid_pack", "message": "Sticker \(index + 1) couldn't be read or is larger than 500 KB."]
      }
      var emojis = (sticker["emojis"] as? [String] ?? []).filter { !$0.isEmpty }
      if emojis.isEmpty {
        emojis = ["😀"]
      }
      emojis = Array(emojis.prefix(3))

      var accessibilityText = (sticker["accessibilityText"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if accessibilityText.isEmpty {
        accessibilityText = "Animated sticker made with Sticker Studio"
      }
      accessibilityText = String(accessibilityText.prefix(maxAccessibilityLength))

      stickerPayloads.append([
        "image_data": data.base64EncodedString(),
        "emojis": emojis,
        "accessibility_text": accessibilityText
      ])
    }

    let payload: [String: Any] = [
      "ios_app_store_link": "",
      "android_play_store_link": "",
      "identifier": identifier,
      "name": name,
      "publisher": publisher,
      "tray_image": trayData.base64EncodedString(),
      "stickers": stickerPayloads
    ]

    guard let json = try? JSONSerialization.data(withJSONObject: payload, options: []) else {
      return ["ok": false, "reason": "error", "message": "The sticker pack couldn't be prepared."]
    }
    guard let probe = URL(string: "whatsapp://"), let destination = URL(string: "whatsapp://stickerPack"),
          UIApplication.shared.canOpenURL(probe) else {
      return [
        "ok": false,
        "reason": "whatsapp_not_installed",
        "message": "WhatsApp isn't installed on this phone.",
        "identifier": identifier
      ]
    }

    UIPasteboard.general.setItems(
      [[pasteboardType: json]],
      options: [.localOnly: true, .expirationDate: Date(timeIntervalSinceNow: 60)]
    )
    UIApplication.shared.open(destination, options: [:], completionHandler: nil)

    return ["ok": true, "identifier": identifier, "packageName": "whatsapp"]
  }

  private static func readFile(uri: String) -> Data? {
    let url: URL
    if let parsed = URL(string: uri), parsed.isFileURL {
      url = parsed
    } else if uri.hasPrefix("file://"), let parsed = URL(string: uri) {
      url = parsed
    } else {
      url = URL(fileURLWithPath: uri)
    }
    return try? Data(contentsOf: url)
  }
}
