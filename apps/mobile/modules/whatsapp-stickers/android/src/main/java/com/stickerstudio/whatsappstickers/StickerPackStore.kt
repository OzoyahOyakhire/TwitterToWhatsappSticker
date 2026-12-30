package com.stickerstudio.whatsappstickers

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal data class StickerInput(
  val uri: String,
  val emojis: List<String>,
  val accessibilityText: String,
)

internal data class PackInput(
  val identifier: String,
  val name: String,
  val publisher: String,
  val trayIconUri: String,
  val stickers: List<StickerInput>,
)

internal data class StickerRecord(
  val imageFile: String,
  val emojis: List<String>,
  val accessibilityText: String,
)

internal data class PackRecord(
  val identifier: String,
  val name: String,
  val publisher: String,
  val trayImageFile: String,
  val imageDataVersion: String,
  val animatedStickerPack: Boolean,
  val createdAt: String,
  val stickers: List<StickerRecord>,
)

internal class PackValidationException(message: String) : Exception(message)

/**
 * Stores sticker packs in the app's private files directory and keeps a
 * `packs.json` registry. The ContentProvider serves WhatsApp from these files;
 * nothing is bundled in the APK because the user's stickers are made at runtime.
 *
 * The validation rules mirror WhatsApp's StickerPackValidator:
 *  - pack: 3–30 stickers, all animated, identifier/name/publisher ≤ 128 chars
 *  - tray image: PNG, ≤ 50 KB, 24–512 px per side
 *  - sticker: animated WebP, exactly 512×512, ≤ 500 KB, 1–3 emoji hints
 */
internal object StickerPackStore {
  const val TRAY_IMAGE_FILE = "tray.png"
  private const val ROOT_DIR = "whatsapp-stickers"
  private const val REGISTRY_FILE = "packs.json"
  private const val IMAGE_DATA_VERSION = "1"

  private const val MAX_TRAY_BYTES = 50 * 1024
  private const val MIN_TRAY_DIMENSION = 24
  private const val MAX_TRAY_DIMENSION = 512
  private const val MAX_STICKER_BYTES = 500 * 1024
  private const val STICKER_SIZE = 512
  private const val MIN_STICKERS = 3
  private const val MAX_STICKERS = 30
  private const val MAX_EMOJIS = 3
  private const val MAX_ANIMATED_A11Y_CHARS = 255
  private const val MAX_LABEL_CHARS = 128

  private val IDENTIFIER_PATTERN = Regex("^[A-Za-z0-9_.-]{1,128}$")
  private val DISALLOWED_LABEL_CHARS = Regex("[^A-Za-z0-9_.,'\\-\\s]")
  private val MULTI_SPACE = Regex("\\s+")

  private val lock = Any()

  fun rootDir(context: Context): File {
    val dir = File(context.filesDir, ROOT_DIR)
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  fun packDir(context: Context, identifier: String): File = File(rootDir(context), identifier)

  /**
   * Copies the tray icon and sticker files into app storage, registers the pack
   * and returns its record. Re-using an identifier replaces the previous pack.
   */
  fun savePack(context: Context, input: PackInput): PackRecord {
    val identifier = input.identifier.trim()
    if (!IDENTIFIER_PATTERN.matches(identifier) || identifier.contains("..")) {
      throw PackValidationException("That pack identifier can't be used")
    }
    if (input.name.isBlank()) throw PackValidationException("The pack needs a name")
    if (input.stickers.size < MIN_STICKERS || input.stickers.size > MAX_STICKERS) {
      throw PackValidationException("WhatsApp needs between $MIN_STICKERS and $MAX_STICKERS stickers in a pack")
    }

    val name = sanitizeLabel(input.name, "Sticker Studio")
    val publisher = sanitizeLabel(input.publisher, "Sticker Studio")

    synchronized(lock) {
      val root = rootDir(context)
      val targetDir = File(root, identifier)
      val tempDir = File(root, ".tmp-$identifier-${System.currentTimeMillis()}")
      if (tempDir.exists()) tempDir.deleteRecursively()
      if (!tempDir.mkdirs()) throw PackValidationException("Couldn't prepare storage for this pack")

      try {
        val trayFile = File(tempDir, TRAY_IMAGE_FILE)
        copyUriToFile(context, input.trayIconUri, trayFile, MAX_TRAY_BYTES, "tray icon")
        validateTrayIcon(trayFile)

        val records = ArrayList<StickerRecord>(input.stickers.size)
        input.stickers.forEachIndexed { index, sticker ->
          val fileName = "sticker-${index + 1}.webp"
          val target = File(tempDir, fileName)
          copyUriToFile(context, sticker.uri, target, MAX_STICKER_BYTES, "sticker ${index + 1}")
          validateSticker(target, index + 1)

          val emojis = sticker.emojis
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .take(MAX_EMOJIS)
            .ifEmpty { listOf("😀") }
          val accessibilityText = sticker.accessibilityText
            .trim()
            .ifEmpty { "Animated sticker made with Sticker Studio" }
            .take(MAX_ANIMATED_A11Y_CHARS)
          records.add(StickerRecord(fileName, emojis, accessibilityText))
        }

        if (targetDir.exists() && !targetDir.deleteRecursively()) {
          throw PackValidationException("Couldn't replace the previous version of this pack")
        }
        if (!tempDir.renameTo(targetDir)) {
          tempDir.copyRecursively(targetDir, overwrite = true)
          tempDir.deleteRecursively()
        }

        val record = PackRecord(
          identifier = identifier,
          name = name,
          publisher = publisher,
          trayImageFile = TRAY_IMAGE_FILE,
          imageDataVersion = IMAGE_DATA_VERSION,
          animatedStickerPack = true,
          createdAt = isoTimestamp(),
          stickers = records,
        )

        val packs = readPacks(context).filter { it.identifier != identifier } + record
        writeRegistry(context, packs)
        return record
      } catch (error: Exception) {
        tempDir.deleteRecursively()
        throw error
      }
    }
  }

  fun readPacks(context: Context): List<PackRecord> {
    synchronized(lock) {
      val file = File(rootDir(context), REGISTRY_FILE)
      if (!file.exists()) return emptyList()
      return try {
        parseRegistry(file.readText(Charsets.UTF_8))
      } catch (error: Exception) {
        emptyList()
      }
    }
  }

  private fun writeRegistry(context: Context, packs: List<PackRecord>) {
    synchronized(lock) {
      val root = JSONObject()
      root.put("android_play_store_link", "")
      root.put("ios_app_store_link", "")

      val packArray = JSONArray()
      for (pack in packs) {
        val obj = JSONObject()
        obj.put("identifier", pack.identifier)
        obj.put("name", pack.name)
        obj.put("publisher", pack.publisher)
        obj.put("tray_image_file", pack.trayImageFile)
        obj.put("image_data_version", pack.imageDataVersion)
        obj.put("avoid_cache", false)
        obj.put("animated_sticker_pack", pack.animatedStickerPack)
        obj.put("publisher_email", "")
        obj.put("publisher_website", "")
        obj.put("privacy_policy_website", "")
        obj.put("license_agreement_website", "")
        obj.put("created_at", pack.createdAt)

        val stickerArray = JSONArray()
        for (sticker in pack.stickers) {
          val item = JSONObject()
          item.put("image_file", sticker.imageFile)
          item.put("emojis", JSONArray(sticker.emojis))
          item.put("accessibility_text", sticker.accessibilityText)
          stickerArray.put(item)
        }
        obj.put("stickers", stickerArray)
        packArray.put(obj)
      }
      root.put("sticker_packs", packArray)

      val dir = rootDir(context)
      val target = File(dir, REGISTRY_FILE)
      val temp = File(dir, "$REGISTRY_FILE.tmp")
      temp.writeText(root.toString(), Charsets.UTF_8)
      if (target.exists()) target.delete()
      if (!temp.renameTo(target)) {
        target.writeText(root.toString(), Charsets.UTF_8)
        temp.delete()
      }
    }
  }

  private fun parseRegistry(text: String): List<PackRecord> {
    val root = JSONObject(text)
    val array = root.optJSONArray("sticker_packs") ?: return emptyList()
    val packs = ArrayList<PackRecord>(array.length())
    for (index in 0 until array.length()) {
      val obj = array.optJSONObject(index) ?: continue
      val identifier = obj.optString("identifier", "")
      val name = obj.optString("name", "")
      val publisher = obj.optString("publisher", "")
      val trayImageFile = obj.optString("tray_image_file", TRAY_IMAGE_FILE)
      if (identifier.isEmpty() || name.isEmpty() || publisher.isEmpty()) continue

      val stickers = ArrayList<StickerRecord>()
      val stickerArray = obj.optJSONArray("stickers")
      if (stickerArray != null) {
        for (s in 0 until stickerArray.length()) {
          val item = stickerArray.optJSONObject(s) ?: continue
          val imageFile = item.optString("image_file", "")
          if (imageFile.isEmpty()) continue
          val emojis = ArrayList<String>()
          val emojiArray = item.optJSONArray("emojis")
          if (emojiArray != null) {
            for (e in 0 until emojiArray.length()) {
              val emoji = emojiArray.optString(e, "")
              if (emoji.isNotEmpty()) emojis.add(emoji)
            }
          }
          stickers.add(
            StickerRecord(
              imageFile = imageFile,
              emojis = emojis,
              accessibilityText = item.optString("accessibility_text", ""),
            ),
          )
        }
      }

      packs.add(
        PackRecord(
          identifier = identifier,
          name = name,
          publisher = publisher,
          trayImageFile = trayImageFile,
          imageDataVersion = obj.optString("image_data_version", IMAGE_DATA_VERSION),
          animatedStickerPack = obj.optBoolean("animated_sticker_pack", true),
          createdAt = obj.optString("created_at", ""),
          stickers = stickers,
        ),
      )
    }
    return packs
  }

  private fun sanitizeLabel(raw: String, fallback: String): String {
    var value = DISALLOWED_LABEL_CHARS.replace(raw, " ")
      .replace("..", " ")
      .replace(MULTI_SPACE, " ")
      .trim()
    if (value.isEmpty()) value = fallback
    value = value.take(MAX_LABEL_CHARS).trim()
    return value.ifEmpty { fallback }
  }

  private fun copyUriToFile(context: Context, uriString: String, target: File, maxBytes: Int, label: String) {
    val source = openInput(context, uriString)
      ?: throw PackValidationException("Couldn't open the $label file")
    source.use { input ->
      FileOutputStream(target).use { output ->
        val buffer = ByteArray(64 * 1024)
        var total = 0
        while (true) {
          val read = input.read(buffer)
          if (read < 0) break
          total += read
          if (total > maxBytes) {
            throw PackValidationException("The $label is larger than WhatsApp allows (${maxBytes / 1024} KB)")
          }
          output.write(buffer, 0, read)
        }
        if (total == 0) throw PackValidationException("The $label file is empty")
      }
    }
  }

  private fun openInput(context: Context, uriString: String): InputStream? {
    return try {
      val uri = Uri.parse(uriString)
      when (uri.scheme?.lowercase(Locale.US)) {
        "file" -> uri.path?.let { FileInputStream(File(it)) }
        "content" -> context.contentResolver.openInputStream(uri)
        null -> FileInputStream(File(uriString))
        else -> null
      }
    } catch (error: Exception) {
      null
    }
  }

  private fun validateTrayIcon(file: File) {
    val header = readHeader(file, 8)
    val pngSignature = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
    if (header.size < 8 || !header.copyOfRange(0, 8).contentEquals(pngSignature)) {
      throw PackValidationException("The tray icon must be a PNG image")
    }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, options)
    val width = options.outWidth
    val height = options.outHeight
    if (width < MIN_TRAY_DIMENSION || height < MIN_TRAY_DIMENSION || width > MAX_TRAY_DIMENSION || height > MAX_TRAY_DIMENSION) {
      throw PackValidationException("The tray icon must be between ${MIN_TRAY_DIMENSION} and ${MAX_TRAY_DIMENSION} pixels")
    }
  }

  private fun validateSticker(file: File, position: Int) {
    val headerBytes = readHeader(file, 128)
    val header = String(headerBytes, Charsets.ISO_8859_1)
    val isWebp = headerBytes.size >= 12 && header.startsWith("RIFF") && header.substring(8, 12) == "WEBP"
    if (!isWebp) throw PackValidationException("Sticker $position is not a WebP image")
    if (!header.contains("ANIM")) {
      throw PackValidationException("Sticker $position is not animated — WhatsApp packs must be all animated stickers")
    }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, options)
    if (options.outWidth != STICKER_SIZE || options.outHeight != STICKER_SIZE) {
      throw PackValidationException("Sticker $position must be exactly ${STICKER_SIZE}×${STICKER_SIZE} pixels")
    }
  }

  private fun readHeader(file: File, maxBytes: Int): ByteArray {
    val length = minOf(file.length(), maxBytes.toLong()).toInt()
    val buffer = ByteArray(length)
    FileInputStream(file).use { input ->
      var offset = 0
      while (offset < length) {
        val read = input.read(buffer, offset, length - offset)
        if (read < 0) break
        offset += read
      }
      return if (offset == length) buffer else buffer.copyOf(offset)
    }
  }

  private fun isoTimestamp(): String {
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return format.format(Date())
  }
}
