package com.stickerstudio.whatsappstickers

import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.content.UriMatcher
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.text.TextUtils
import java.io.File

/**
 * Read-only ContentProvider that serves registered sticker packs to WhatsApp.
 *
 * The URIs, cursor columns and MIME types follow the contract from WhatsApp's
 * official sticker sample (github.com/WhatsApp/stickers, Android):
 *   - `metadata`                        → all packs
 *   - `metadata/<identifier>`           → one pack
 *   - `stickers/<identifier>`           → stickers of a pack
 *   - `stickers_asset/<identifier>/<f>` → tray icon or sticker file bytes
 *
 * Unlike the sample, packs are stored in the app's filesDir at runtime (see
 * StickerPackStore) so users can add the stickers they make in the app.
 */
class StickerContentProvider : ContentProvider() {
  companion object {
    // Column names are part of the WhatsApp contract — do not rename them.
    const val STICKER_PACK_IDENTIFIER_IN_QUERY = "sticker_pack_identifier"
    const val STICKER_PACK_NAME_IN_QUERY = "sticker_pack_name"
    const val STICKER_PACK_PUBLISHER_IN_QUERY = "sticker_pack_publisher"
    const val STICKER_PACK_ICON_IN_QUERY = "sticker_pack_icon"
    const val ANDROID_APP_DOWNLOAD_LINK_IN_QUERY = "android_play_store_link"
    const val IOS_APP_DOWNLOAD_LINK_IN_QUERY = "ios_app_download_link"
    const val PUBLISHER_EMAIL = "sticker_pack_publisher_email"
    const val PUBLISHER_WEBSITE = "sticker_pack_publisher_website"
    const val PRIVACY_POLICY_WEBSITE = "sticker_pack_privacy_policy_website"
    const val LICENSE_AGREEMENT_WEBSITE = "sticker_pack_license_agreement_website"
    const val IMAGE_DATA_VERSION = "image_data_version"
    const val AVOID_CACHE = "whatsapp_will_not_cache_stickers"
    const val ANIMATED_STICKER_PACK = "animated_sticker_pack"
    const val STICKER_FILE_NAME_IN_QUERY = "sticker_file_name"
    const val STICKER_FILE_EMOJI_IN_QUERY = "sticker_emoji"
    const val STICKER_FILE_ACCESSIBILITY_TEXT_IN_QUERY = "sticker_accessibility_text"
    const val STICKER_SOUND_FILE_NAME_IN_QUERY = "sticker_sound_file_name"

    private const val METADATA = "metadata"
    private const val STICKERS = "stickers"
    private const val STICKERS_ASSET = "stickers_asset"
    private const val METADATA_CODE = 1
    private const val METADATA_CODE_FOR_SINGLE_PACK = 2
    private const val STICKERS_CODE = 3
    private const val STICKERS_ASSET_CODE = 4
  }

  private lateinit var authority: String
  private val matcher = UriMatcher(UriMatcher.NO_MATCH)

  override fun onCreate(): Boolean {
    val ctx = context ?: return false
    authority = "${ctx.packageName}.stickercontentprovider"
    matcher.addURI(authority, METADATA, METADATA_CODE)
    matcher.addURI(authority, "$METADATA/*", METADATA_CODE_FOR_SINGLE_PACK)
    matcher.addURI(authority, "$STICKERS/*", STICKERS_CODE)
    matcher.addURI(authority, "$STICKERS_ASSET/*/*", STICKERS_ASSET_CODE)
    return true
  }

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?,
  ): Cursor {
    val ctx = context ?: throw IllegalStateException("StickerContentProvider is not attached")
    return when (matcher.match(uri)) {
      METADATA_CODE -> packInfoCursor(uri, StickerPackStore.readPacks(ctx))
      METADATA_CODE_FOR_SINGLE_PACK -> {
        val identifier = uri.lastPathSegment
        packInfoCursor(uri, StickerPackStore.readPacks(ctx).filter { it.identifier == identifier })
      }
      STICKERS_CODE -> stickersCursor(uri, uri.lastPathSegment ?: "")
      else -> throw IllegalArgumentException("Unknown URI: $uri")
    }
  }

  override fun getType(uri: Uri): String {
    return when (matcher.match(uri)) {
      METADATA_CODE -> "vnd.android.cursor.dir/vnd.$authority.$METADATA"
      METADATA_CODE_FOR_SINGLE_PACK -> "vnd.android.cursor.item/vnd.$authority.$METADATA"
      STICKERS_CODE -> "vnd.android.cursor.dir/vnd.$authority.$STICKERS"
      STICKERS_ASSET_CODE -> {
        val fileName = uri.lastPathSegment ?: ""
        when {
          fileName.endsWith(".png", ignoreCase = true) -> "image/png"
          fileName.endsWith(".webp", ignoreCase = true) -> "image/webp"
          else -> "application/octet-stream"
        }
      }
      else -> throw IllegalArgumentException("Unknown URI: $uri")
    }
  }

  override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor? {
    val file = resolveAssetFile(uri) ?: return null
    return try {
      val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
      AssetFileDescriptor(descriptor, 0L, file.length())
    } catch (error: Exception) {
      null
    }
  }

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
    val file = resolveAssetFile(uri) ?: return null
    return try {
      ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    } catch (error: Exception) {
      null
    }
  }

  override fun insert(uri: Uri, values: ContentValues?): Uri? {
    throw UnsupportedOperationException("Sticker packs are managed by the app, not inserted through the provider")
  }

  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int {
    throw UnsupportedOperationException("Sticker packs are managed by the app, not updated through the provider")
  }

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int {
    throw UnsupportedOperationException("Sticker packs are managed by the app, not deleted through the provider")
  }

  private fun resolveAssetFile(uri: Uri): File? {
    if (matcher.match(uri) != STICKERS_ASSET_CODE) return null
    val ctx = context ?: return null
    val segments = uri.pathSegments
    if (segments.size != 3) return null
    val identifier = segments[1]
    val fileName = segments[2]
    if (TextUtils.isEmpty(identifier) || TextUtils.isEmpty(fileName)) return null
    if (identifier.contains("..") || fileName.contains("..") || fileName.contains("/")) return null

    val pack = StickerPackStore.readPacks(ctx).firstOrNull { it.identifier == identifier } ?: return null
    val isKnownFile = fileName == pack.trayImageFile || pack.stickers.any { it.imageFile == fileName }
    if (!isKnownFile) return null

    val file = File(StickerPackStore.packDir(ctx, identifier), fileName)
    return if (file.exists()) file else null
  }

  private fun packInfoCursor(uri: Uri, packs: List<PackRecord>): Cursor {
    val cursor = MatrixCursor(
      arrayOf(
        STICKER_PACK_IDENTIFIER_IN_QUERY,
        STICKER_PACK_NAME_IN_QUERY,
        STICKER_PACK_PUBLISHER_IN_QUERY,
        STICKER_PACK_ICON_IN_QUERY,
        ANDROID_APP_DOWNLOAD_LINK_IN_QUERY,
        IOS_APP_DOWNLOAD_LINK_IN_QUERY,
        PUBLISHER_EMAIL,
        PUBLISHER_WEBSITE,
        PRIVACY_POLICY_WEBSITE,
        LICENSE_AGREEMENT_WEBSITE,
        IMAGE_DATA_VERSION,
        AVOID_CACHE,
        ANIMATED_STICKER_PACK,
      ),
    )
    for (pack in packs) {
      val row = cursor.newRow()
      row.add(pack.identifier)
      row.add(pack.name)
      row.add(pack.publisher)
      row.add(pack.trayImageFile)
      row.add("")
      row.add("")
      row.add("")
      row.add("")
      row.add("")
      row.add("")
      row.add(pack.imageDataVersion)
      row.add(0)
      row.add(if (pack.animatedStickerPack) 1 else 0)
    }
    context?.let { cursor.setNotificationUri(it.contentResolver, uri) }
    return cursor
  }

  private fun stickersCursor(uri: Uri, identifier: String): Cursor {
    val ctx = context
    val cursor = MatrixCursor(
      arrayOf(
        STICKER_FILE_NAME_IN_QUERY,
        STICKER_FILE_EMOJI_IN_QUERY,
        STICKER_FILE_ACCESSIBILITY_TEXT_IN_QUERY,
        STICKER_SOUND_FILE_NAME_IN_QUERY,
      ),
    )
    if (ctx != null) {
      val pack = StickerPackStore.readPacks(ctx).firstOrNull { it.identifier == identifier }
      if (pack != null) {
        for (sticker in pack.stickers) {
          val row = cursor.newRow()
          row.add(sticker.imageFile)
          row.add(TextUtils.join(",", sticker.emojis))
          row.add(sticker.accessibilityText)
          row.add(null)
        }
      }
    }
    ctx?.let { cursor.setNotificationUri(it.contentResolver, uri) }
    return cursor
  }
}
