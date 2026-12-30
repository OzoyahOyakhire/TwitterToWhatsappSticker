package com.stickerstudio.whatsappstickers

import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * Talks to WhatsApp's sticker-pack contract (see WhatsApp/stickers on GitHub):
 * the whitelist provider tells us whether a pack is already in the tray, and
 * the ENABLE_STICKER_PACK intent opens WhatsApp's "Add pack" confirmation.
 */
internal object WhatsAppIntents {
  const val CONSUMER_PACKAGE = "com.whatsapp"
  const val BUSINESS_PACKAGE = "com.whatsapp.w4b"
  private const val ACTION_ENABLE_STICKER_PACK = "com.whatsapp.intent.action.ENABLE_STICKER_PACK"
  private const val WHITELIST_PROVIDER_SUFFIX = ".provider.sticker_whitelist_check"
  private const val WHITELIST_PATH = "is_whitelisted"

  fun authority(context: Context): String = "${context.packageName}.stickercontentprovider"

  @Suppress("DEPRECATION")
  fun isInstalled(context: Context, packageName: String): Boolean {
    return try {
      context.packageManager.getApplicationInfo(packageName, 0).enabled
    } catch (error: Exception) {
      false
    }
  }

  /**
   * Mirrors WhatsApp's WhitelistCheck sample: a pack counts as added when it is
   * whitelisted in every installed WhatsApp app (consumer and/or Business).
   */
  fun isPackAdded(context: Context, identifier: String): Boolean {
    val consumer = isInstalled(context, CONSUMER_PACKAGE)
    val business = isInstalled(context, BUSINESS_PACKAGE)
    if (!consumer && !business) return false
    val inConsumer = if (consumer) isWhitelistedIn(context, identifier, CONSUMER_PACKAGE) else true
    val inBusiness = if (business) isWhitelistedIn(context, identifier, BUSINESS_PACKAGE) else true
    return inConsumer && inBusiness
  }

  private fun isWhitelistedIn(context: Context, identifier: String, whatsappPackage: String): Boolean {
    return try {
      val providerAuthority = whatsappPackage + WHITELIST_PROVIDER_SUFFIX
      val providerInfo = context.packageManager.resolveContentProvider(providerAuthority, 0) ?: return false
      @Suppress("UNUSED_VARIABLE")
      val resolved = providerInfo
      val uri = Uri.Builder()
        .scheme("content")
        .authority(providerAuthority)
        .appendPath(WHITELIST_PATH)
        .appendQueryParameter("authority", authority(context))
        .appendQueryParameter("identifier", identifier)
        .build()
      context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
        if (!cursor.moveToFirst()) return@use false
        val column = cursor.getColumnIndex("result")
        column >= 0 && cursor.getInt(column) == 1
      } ?: false
    } catch (error: Exception) {
      false
    }
  }

  /**
   * Opens WhatsApp's add-pack dialog. Returns the WhatsApp package that accepted
   * the intent, or null when neither WhatsApp app is installed / reachable.
   */
  fun launchAddPack(context: Context, identifier: String, name: String): String? {
    for (packageName in listOf(CONSUMER_PACKAGE, BUSINESS_PACKAGE)) {
      if (!isInstalled(context, packageName)) continue
      val intent = Intent(ACTION_ENABLE_STICKER_PACK).apply {
        setPackage(packageName)
        putExtra("sticker_pack_id", identifier)
        putExtra("sticker_pack_authority", authority(context))
        putExtra("sticker_pack_name", name)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        context.startActivity(intent)
        return packageName
      } catch (error: Exception) {
        // Try the other WhatsApp package (consumer vs Business).
      }
    }
    return null
  }
}
