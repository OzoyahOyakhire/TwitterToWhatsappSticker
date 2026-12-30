package com.stickerstudio.whatsappstickers

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS-facing API of the WhatsApp sticker-pack hand-off on Android.
 *
 * All functions return plain maps/lists instead of throwing across the bridge so
 * the app can show a friendly message for every failure case.
 */
class WhatsAppStickersModule : Module() {
  private val context: Context?
    get() = appContext.reactContext ?: appContext.currentActivity?.applicationContext

  override fun definition() = ModuleDefinition {
    Name("WhatsAppStickers")

    AsyncFunction("getStatus") {
      val ctx = context ?: return@AsyncFunction mapOf(
        "whatsappInstalled" to false,
        "businessInstalled" to false,
        "authority" to "",
      )
      mapOf(
        "whatsappInstalled" to WhatsAppIntents.isInstalled(ctx, WhatsAppIntents.CONSUMER_PACKAGE),
        "businessInstalled" to WhatsAppIntents.isInstalled(ctx, WhatsAppIntents.BUSINESS_PACKAGE),
        "authority" to WhatsAppIntents.authority(ctx),
      )
    }

    AsyncFunction("addStickerPack") { raw: Map<String, Any?> ->
      val ctx = context ?: return@AsyncFunction mapOf(
        "ok" to false,
        "reason" to "unavailable",
        "message" to "Sticker Studio isn't ready yet — try again in a second.",
      )
      try {
        val input = parsePackInput(raw)
        val record = StickerPackStore.savePack(ctx, input)
        val launchedPackage = WhatsAppIntents.launchAddPack(ctx, record.identifier, record.name)
        if (launchedPackage == null) {
          mapOf(
            "ok" to false,
            "reason" to "whatsapp_not_installed",
            "message" to "WhatsApp isn't installed on this phone.",
            "identifier" to record.identifier,
          )
        } else {
          mapOf(
            "ok" to true,
            "identifier" to record.identifier,
            "packageName" to launchedPackage,
          )
        }
      } catch (error: PackValidationException) {
        mapOf(
          "ok" to false,
          "reason" to "invalid_pack",
          "message" to (error.message ?: "That sticker pack couldn't be prepared."),
        )
      } catch (error: Exception) {
        mapOf(
          "ok" to false,
          "reason" to "error",
          "message" to (error.message ?: "Something went wrong while preparing the sticker pack."),
        )
      }
    }

    AsyncFunction("isPackAdded") { identifier: String ->
      val ctx = context ?: return@AsyncFunction false
      WhatsAppIntents.isPackAdded(ctx, identifier)
    }

    AsyncFunction("listPacks") {
      val ctx = context ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      StickerPackStore.readPacks(ctx).map { pack ->
        mapOf(
          "identifier" to pack.identifier,
          "name" to pack.name,
          "createdAt" to pack.createdAt,
          "stickerCount" to pack.stickers.size,
          "animated" to pack.animatedStickerPack,
        )
      }
    }
  }

  private fun parsePackInput(raw: Map<String, Any?>): PackInput {
    val identifier = raw["identifier"] as? String ?: ""
    val name = raw["name"] as? String ?: ""
    val publisher = raw["publisher"] as? String ?: ""
    val trayIconUri = raw["trayIconUri"] as? String ?: ""
    val rawStickers = raw["stickers"] as? List<*> ?: emptyList<Any?>()

    val stickers = rawStickers.map { item ->
      val map = item as? Map<*, *> ?: throw PackValidationException("A sticker entry is malformed.")
      val uri = map["uri"] as? String ?: throw PackValidationException("A sticker file is missing.")
      val emojis = (map["emojis"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
      val accessibilityText = map["accessibilityText"] as? String ?: ""
      StickerInput(uri = uri, emojis = emojis, accessibilityText = accessibilityText)
    }

    return PackInput(
      identifier = identifier,
      name = name,
      publisher = publisher,
      trayIconUri = trayIconUri,
      stickers = stickers,
    )
  }
}
