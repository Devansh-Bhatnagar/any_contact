package com.leadsphonebook.app

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.MediaScannerConnection
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.devanagari.DevanagariTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.googlecode.tesseract.android.TessBaseAPI
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

class ScanContactsModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    data class ImageQuality(
        val meanBrightness: Double,
        val sharpnessScore: Double,
        val isDark: Boolean,
        val isBlurry: Boolean
    )

    companion object {
        private const val REQ_SCANNER = 6101
        private const val REQ_GALLERY_IMAGE = 6102
        private const val REQ_CAMERA_PHOTO = 6103
        private const val REQ_IMPORT_FILE = 6104
        private const val TELUGU_PACK_URL =
            "https://github.com/tesseract-ocr/tessdata_fast/raw/main/tel.traineddata"

        fun computeImageQuality(bitmap: Bitmap?): ImageQuality {
            if (bitmap == null || bitmap.width < 16 || bitmap.height < 16) {
                return ImageQuality(128.0, 100.0, isDark = false, isBlurry = false)
            }
            val scaled = Bitmap.createScaledBitmap(bitmap, 160, 120, true)
            val w = scaled.width
            val h = scaled.height
            val pixels = IntArray(w * h)
            scaled.getPixels(pixels, 0, w, 0, 0, w, h)
            if (scaled != bitmap) scaled.recycle()

            val luma = DoubleArray(w * h)
            var sum = 0.0
            for (i in pixels.indices) {
                val p = pixels[i]
                val r = (p shr 16) and 0xFF
                val g = (p shr 8) and 0xFF
                val b = p and 0xFF
                val y = 0.299 * r + 0.587 * g + 0.114 * b
                luma[i] = y
                sum += y
            }
            val meanBrightness = sum / pixels.size

            // Laplacian variance for sharpness
            var lapSum = 0.0
            var lapSqSum = 0.0
            var count = 0
            for (y in 1 until h - 1) {
                for (x in 1 until w - 1) {
                    val idx = y * w + x
                    val lap = 4.0 * luma[idx] -
                        luma[idx - 1] - luma[idx + 1] -
                        luma[idx - w] - luma[idx + w]
                    lapSum += lap
                    lapSqSum += lap * lap
                    count++
                }
            }
            val lapMean = if (count > 0) lapSum / count else 0.0
            val variance = if (count > 0) (lapSqSum / count) - (lapMean * lapMean) else 100.0

            return ImageQuality(
                meanBrightness = meanBrightness,
                sharpnessScore = variance,
                isDark = meanBrightness < 38.0,
                isBlurry = variance < 28.0
            )
        }
    }

    private var pendingPromise: Promise? = null
    private var pendingAction: Int = 0
    private var pendingCameraFile: File? = null

    private val activityListener: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity,
            requestCode: Int,
            resultCode: Int,
            data: Intent?
        ) {
            if (requestCode !in listOf(REQ_SCANNER, REQ_GALLERY_IMAGE, REQ_CAMERA_PHOTO, REQ_IMPORT_FILE)) {
                return
            }
            val promise = pendingPromise ?: return
            pendingPromise = null

            if (resultCode != Activity.RESULT_OK) {
                promise.reject("CANCELLED", "User cancelled")
                return
            }

            try {
                when (requestCode) {
                    REQ_SCANNER -> {
                        val map = Arguments.createMap()
                        map.putString("resultType", data?.getStringExtra(CardScannerActivity.EXTRA_RESULT_TYPE) ?: "image")
                        map.putString("uri", data?.getStringExtra(CardScannerActivity.EXTRA_IMAGE_URI))
                        map.putString("qrValue", data?.getStringExtra(CardScannerActivity.EXTRA_QR_VALUE))
                        map.putBoolean("isDark", data?.getBooleanExtra(CardScannerActivity.EXTRA_IS_DARK, false) ?: false)
                        map.putBoolean("isBlurry", data?.getBooleanExtra(CardScannerActivity.EXTRA_IS_BLURRY, false) ?: false)
                        promise.resolve(map)
                    }

                    REQ_GALLERY_IMAGE -> {
                        val uri = data?.data
                        if (uri == null) {
                            promise.reject("NO_IMAGE", "No image selected")
                            return
                        }
                        Thread {
                            try {
                                val localUri = copyUriToCache(uri, "gallery_${System.currentTimeMillis()}.jpg")
                                val map = Arguments.createMap()
                                map.putString("uri", localUri)
                                promise.resolve(map)
                            } catch (e: Exception) {
                                promise.reject("GALLERY_READ_ERROR", e.message ?: "Failed to read gallery image", e)
                            }
                        }.start()
                    }

                    REQ_CAMERA_PHOTO -> {
                        val file = pendingCameraFile
                        pendingCameraFile = null
                        if (file == null || !file.exists()) {
                            promise.reject("NO_IMAGE", "Captured photo missing")
                            return
                        }
                        val map = Arguments.createMap()
                        map.putString("uri", Uri.fromFile(file).toString())
                        promise.resolve(map)
                    }

                    REQ_IMPORT_FILE -> {
                        val uri = data?.data
                        if (uri == null) {
                            promise.reject("NO_FILE", "No file selected")
                            return
                        }
                        Thread {
                            try {
                                val fileInfo = readImportUri(uri)
                                promise.resolve(fileInfo)
                            } catch (e: Exception) {
                                promise.reject("FILE_READ_ERROR", e.message, e)
                            }
                        }.start()
                    }
                }
            } catch (e: Exception) {
                promise.reject("ACTIVITY_RESULT_ERROR", e.message, e)
            }
        }
    }

    init {
        reactContext.addActivityEventListener(activityListener)
    }

    override fun getName(): String = "ScanContactsModule"

    private fun startActivityWithPendingPromise(
        activity: Activity,
        intent: Intent,
        requestCode: Int,
        promise: Promise,
        unavailableMessage: String
    ) {
        pendingPromise?.let { prev ->
            try {
                prev.reject("CANCELLED", "Superseded by another request")
            } catch (_: Exception) {
            }
        }
        pendingPromise = promise
        pendingAction = requestCode
        try {
            activity.startActivityForResult(intent, requestCode)
        } catch (_: ActivityNotFoundException) {
            pendingPromise = null
            promise.reject("NO_HANDLER_APP", unavailableMessage)
        } catch (e: Exception) {
            pendingPromise = null
            promise.reject("START_ACTIVITY_ERROR", e.message ?: unavailableMessage, e)
        }
    }

    @ReactMethod
    fun openScanner(mode: String?, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Current activity is null")
            return
        }
        val intent = Intent(activity, CardScannerActivity::class.java).apply {
            putExtra(CardScannerActivity.EXTRA_MODE, mode ?: "card")
        }
        startActivityWithPendingPromise(
            activity,
            intent,
            REQ_SCANNER,
            promise,
            "Scanner screen could not open on this device"
        )
    }

    @ReactMethod
    fun pickImageFromGallery(promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Current activity is null")
            return
        }
        val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
            type = "image/*"
            addCategory(Intent.CATEGORY_OPENABLE)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityWithPendingPromise(
            activity,
            Intent.createChooser(intent, "Select Card Photo"),
            REQ_GALLERY_IMAGE,
            promise,
            "No gallery or photo picker app available on this device"
        )
    }

    @ReactMethod
    fun capturePhotoWithSystemCamera(promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Current activity is null")
            return
        }
        val outFile = File(reactContext.cacheDir, "profile_cam_${System.currentTimeMillis()}.jpg")
        pendingCameraFile = outFile
        val contentUri = FileProvider.getUriForFile(
            reactContext,
            "${reactContext.packageName}.fileprovider",
            outFile
        )
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, contentUri)
            clipData = ClipData.newRawUri("output", contentUri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityWithPendingPromise(
            activity,
            intent,
            REQ_CAMERA_PHOTO,
            promise,
            "No camera app found on this device"
        )
    }

    @ReactMethod
    fun compressAndCacheProfilePhoto(imageUriStr: String, promise: Promise) {
        Thread {
            try {
                val bmp = loadOrientedBitmap(Uri.parse(imageUriStr), 720, 720)
                    ?: throw IllegalArgumentException("Could not decode image")

                val photosDir = File(reactContext.filesDir, "contact_photos")
                if (!photosDir.exists()) photosDir.mkdirs()
                val outFile = File(photosDir, "photo_${UUID.randomUUID()}.jpg")

                var quality = 85
                var bytes: ByteArray
                do {
                    val baos = ByteArrayOutputStream()
                    bmp.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                    bytes = baos.toByteArray()
                    quality -= 10
                } while (bytes.size > 200 * 1024 && quality >= 35)

                bmp.recycle()
                FileOutputStream(outFile).use { it.write(bytes) }

                val map = Arguments.createMap().apply {
                    putString("uri", Uri.fromFile(outFile).toString())
                    putString("filePath", outFile.absolutePath)
                    putInt("sizeBytes", bytes.size)
                    putString("mimeType", "image/jpeg")
                }
                promise.resolve(map)
            } catch (e: Exception) {
                promise.reject("PHOTO_COMPRESS_ERROR", e.message, e)
            }
        }.start()
    }

    /**
     * Best-in-class on-device ML Kit OCR pipeline:
     * 1. EXIF-oriented, smartly scaled bitmap (1200..2200px)
     * 2. Quality metrics (brightness & Laplacian blur)
     * 3. ML Kit Latin v2 + Devanagari v2 text recognition
     * 4. Automatic 90/270 degree rotation fallback if initial pass has low text
     * 5. Simultaneous ML Kit Barcode/QR extraction (for QR codes printed on cards)
     * 6. Returns structured blocks + lines + bounding boxes + script detection
     */
    @ReactMethod
    fun recognizeCardOcr(imageUriStr: String, promise: Promise) {
        Thread {
            val startedAt = System.currentTimeMillis()
            try {
                val uri = Uri.parse(imageUriStr)
                var bitmap = loadOrientedBitmap(uri, 2200, 2200)
                    ?: throw IllegalArgumentException("Failed to decode card image")

                // Upscale tiny images so ML Kit reads small email/phone fonts reliably
                if (max(bitmap.width, bitmap.height) < 1200) {
                    val scale = 1200f / max(bitmap.width, bitmap.height).toFloat()
                    val upscaled = Bitmap.createScaledBitmap(
                        bitmap,
                        (bitmap.width * scale).toInt(),
                        (bitmap.height * scale).toInt(),
                        true
                    )
                    if (upscaled != bitmap) {
                        bitmap.recycle()
                        bitmap = upscaled
                    }
                }

                val quality = computeImageQuality(bitmap)

                val latinRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
                val devanagariRecognizer =
                    TextRecognition.getClient(DevanagariTextRecognizerOptions.Builder().build())
                val barcodeScanner = BarcodeScanning.getClient(
                    BarcodeScannerOptions.Builder()
                        .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                        .build()
                )

                var bestResult: Text? = try {
                    Tasks.await(latinRecognizer.process(InputImage.fromBitmap(bitmap, 0)))
                } catch (_: Exception) {
                    null
                }
                var bestScore = scoreOcrText(bestResult)
                var bestBitmap = bitmap
                var usedRotation = 0

                // Auto-rotate fallback if short text OR no 7+ digit phone candidate detected at 0°
                val initialText = bestResult?.text?.trim() ?: ""
                val hasPhoneLikeOnZero = Regex("""\d[\d\s\-().]{6,}\d""").containsMatchIn(initialText)
                if (initialText.length < 40 || !hasPhoneLikeOnZero) {
                    for (angle in listOf(90, 270, 180)) {
                        var rotated: Bitmap? = null
                        try {
                            rotated = rotateBitmap(bitmap, angle.toFloat())
                            val candidate = Tasks.await(
                                latinRecognizer.process(InputImage.fromBitmap(rotated, 0))
                            )
                            val candScore = scoreOcrText(candidate)
                            if (candScore > bestScore + 10) {
                                bestResult = candidate
                                bestScore = candScore
                                if (bestBitmap != bitmap) bestBitmap.recycle()
                                bestBitmap = rotated
                                usedRotation = angle
                            } else {
                                rotated.recycle()
                            }
                        } catch (_: Exception) {
                            rotated?.recycle()
                        } catch (_: OutOfMemoryError) {
                            rotated?.recycle()
                            break
                        }
                    }
                }

                // Also run Devanagari recognizer on the best orientation to capture Hindi/Marathi/Sanskrit lines
                var devaResult: Text? = null
                try {
                    devaResult = Tasks.await(
                        devanagariRecognizer.process(InputImage.fromBitmap(bestBitmap, 0))
                    )
                } catch (_: Exception) {
                }

                // Check for QR code printed on the card
                val qrList = Arguments.createArray()
                try {
                    val barcodes = Tasks.await(barcodeScanner.process(InputImage.fromBitmap(bestBitmap, 0)))
                    for (bc in barcodes) {
                        if (!bc.rawValue.isNullOrBlank()) {
                            qrList.pushString(bc.rawValue)
                        }
                    }
                } catch (_: Exception) {
                }

                latinRecognizer.close()
                devanagariRecognizer.close()
                barcodeScanner.close()

                val blocksArray = Arguments.createArray()
                val seenLines = HashSet<String>()
                val mergedTextParts = mutableListOf<String>()
                var confidenceSum = 0.0
                var confidenceCount = 0

                fun appendTextResult(result: Text?, scriptTag: String) {
                    if (result == null) return
                    for (block in result.textBlocks) {
                        val blockText = block.text.trim()
                        if (blockText.isEmpty()) continue
                        val blockMap = Arguments.createMap()
                        blockMap.putString("text", blockText)
                        blockMap.putString("script", scriptTag)
                        val box = block.boundingBox
                        if (box != null) {
                            val frame = Arguments.createMap().apply {
                                putInt("left", box.left)
                                putInt("top", box.top)
                                putInt("right", box.right)
                                putInt("bottom", box.bottom)
                                putInt("width", box.width())
                                putInt("height", box.height())
                            }
                            blockMap.putMap("frame", frame)
                        }
                        val linesArr = Arguments.createArray()
                        var blockHasNewLine = false
                        for (line in block.lines) {
                            val lText = line.text.trim()
                            if (lText.isEmpty()) continue
                            val normKey = lText.lowercase(Locale.ROOT).replace("\\s+".toRegex(), " ")
                            if (scriptTag == "devanagari" && seenLines.contains(normKey)) {
                                continue
                            }
                            if (scriptTag == "devanagari" && !containsDevanagari(lText)) {
                                continue
                            }
                            seenLines.add(normKey)
                            blockHasNewLine = true
                            mergedTextParts.add(lText)

                            val lMap = Arguments.createMap()
                            lMap.putString("text", lText)
                            val conf = line.confidence ?: 0.85f
                            lMap.putDouble("confidence", conf.toDouble())
                            confidenceSum += conf
                            confidenceCount++
                            line.boundingBox?.let { lb ->
                                lMap.putMap("frame", Arguments.createMap().apply {
                                    putInt("left", lb.left)
                                    putInt("top", lb.top)
                                    putInt("right", lb.right)
                                    putInt("bottom", lb.bottom)
                                    putInt("width", lb.width())
                                    putInt("height", lb.height())
                                })
                            }
                            linesArr.pushMap(lMap)
                        }
                        if (blockHasNewLine) {
                            blockMap.putArray("lines", linesArr)
                            blocksArray.pushMap(blockMap)
                        }
                    }
                }

                appendTextResult(bestResult, "latin")
                appendTextResult(devaResult, "devanagari")

                val rawText = mergedTextParts.joinToString("\n")
                val hasTelugu = rawText.any { it in '\u0C00'..'\u0C7F' }
                val hasDevanagari = rawText.any { it in '\u0900'..'\u097F' }
                val hasLatin = rawText.any { it in 'A'..'Z' || it in 'a'..'z' }
                val avgConf = if (confidenceCount > 0) confidenceSum / confidenceCount else 0.0

                val imgW = bestBitmap.width
                val imgH = bestBitmap.height
                if (bestBitmap != bitmap) bestBitmap.recycle()
                bitmap.recycle()

                val response = Arguments.createMap().apply {
                    putString("rawText", rawText)
                    putArray("blocks", blocksArray)
                    putArray("qrCodes", qrList)
                    putString("engine", "mlkit")
                    putInt("rotationApplied", usedRotation)
                    putDouble("avgConfidence", avgConf)
                    putDouble("durationMs", (System.currentTimeMillis() - startedAt).toDouble())
                    putMap("imageMetrics", Arguments.createMap().apply {
                        putInt("width", imgW)
                        putInt("height", imgH)
                        putDouble("meanBrightness", quality.meanBrightness)
                        putDouble("sharpnessScore", quality.sharpnessScore)
                        putBoolean("isDark", quality.isDark)
                        putBoolean("isBlurry", quality.isBlurry)
                    })
                    putMap("detectedScripts", Arguments.createMap().apply {
                        putBoolean("latin", hasLatin)
                        putBoolean("devanagari", hasDevanagari)
                        putBoolean("telugu", hasTelugu)
                    })
                }
                promise.resolve(response)
            } catch (_: OutOfMemoryError) {
                promise.reject("OCR_OOM", "Image is too large for this device's memory. Please crop closer and retry.")
            } catch (e: Exception) {
                promise.reject("OCR_ERROR", e.message ?: "ML Kit OCR failed", e)
            }
        }.start()
    }

    @ReactMethod
    fun isTeluguPackDownloaded(promise: Promise) {
        val telFile = File(File(reactContext.filesDir, "tessdata"), "tel.traineddata")
        promise.resolve(telFile.exists() && telFile.length() > 100_000)
    }

    @ReactMethod
    fun isOnWifi(promise: Promise) {
        try {
            val cm = reactContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val network = cm.activeNetwork
            val caps = if (network != null) cm.getNetworkCapabilities(network) else null
            promise.resolve(caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun downloadTeluguPack(customUrl: String?, promise: Promise) {
        Thread {
            try {
                val tessDir = File(reactContext.filesDir, "tessdata")
                if (!tessDir.exists()) tessDir.mkdirs()
                val dest = File(tessDir, "tel.traineddata")
                val tmp = File(tessDir, "tel.traineddata.part")

                val conn = (URL(customUrl ?: TELUGU_PACK_URL).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20000
                    readTimeout = 60000
                    instanceFollowRedirects = true
                }
                conn.connect()
                if (conn.responseCode !in 200..299) {
                    throw RuntimeException("HTTP ${conn.responseCode} downloading Telugu pack")
                }
                val total = conn.contentLength.coerceAtLeast(1)
                var downloaded = 0L
                conn.inputStream.use { input ->
                    FileOutputStream(tmp).use { output ->
                        val buf = ByteArray(16384)
                        var read: Int
                        var lastPct = -1
                        while (input.read(buf).also { read = it } != -1) {
                            output.write(buf, 0, read)
                            downloaded += read
                            val pct = ((downloaded * 100) / total).toInt().coerceIn(0, 100)
                            if (pct != lastPct && pct % 5 == 0) {
                                lastPct = pct
                                emitEvent("onTeluguPackProgress", Arguments.createMap().apply {
                                    putInt("progress", pct)
                                    putDouble("downloadedBytes", downloaded.toDouble())
                                })
                            }
                        }
                    }
                }
                if (dest.exists()) dest.delete()
                tmp.renameTo(dest)

                val result = Arguments.createMap().apply {
                    putBoolean("downloaded", true)
                    putDouble("sizeBytes", dest.length().toDouble())
                }
                promise.resolve(result)
            } catch (e: Exception) {
                promise.reject("TELUGU_DOWNLOAD_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun recognizeWithTesseract(imageUriStr: String, lang: String?, promise: Promise) {
        Thread {
            val startedAt = System.currentTimeMillis()
            val tessDir = File(reactContext.filesDir, "tessdata")
            val telFile = File(tessDir, "tel.traineddata")
            if (!telFile.exists() || telFile.length() < 100_000) {
                val res = Arguments.createMap().apply {
                    putBoolean("needsLanguagePack", true)
                    putString("rawText", "")
                }
                promise.resolve(res)
                return@Thread
            }

            var tess: TessBaseAPI? = null
            try {
                val bitmap = loadOrientedBitmap(Uri.parse(imageUriStr), 2000, 2000)
                    ?: throw IllegalArgumentException("Could not decode image for Tesseract")

                tess = TessBaseAPI()
                val targetLang = lang ?: "tel"
                val initialized = tess.init(reactContext.filesDir.absolutePath, targetLang)
                if (!initialized) {
                    throw RuntimeException("Tesseract failed to initialize for $targetLang")
                }
                tess.setImage(bitmap)
                val text = tess.utF8Text ?: ""
                val conf = tess.meanConfidence()
                bitmap.recycle()

                val res = Arguments.createMap().apply {
                    putBoolean("needsLanguagePack", false)
                    putString("rawText", text)
                    putDouble("avgConfidence", conf / 100.0)
                    putString("engine", "tesseract")
                    putDouble("durationMs", (System.currentTimeMillis() - startedAt).toDouble())
                }
                promise.resolve(res)
            } catch (e: Exception) {
                promise.reject("TESSERACT_ERROR", e.message, e)
            } finally {
                try {
                    tess?.recycle()
                } catch (_: Exception) {
                }
            }
        }.start()
    }

    @ReactMethod
    fun readImageBase64ForCloud(imageUriStr: String, promise: Promise) {
        Thread {
            try {
                val bmp = loadOrientedBitmap(Uri.parse(imageUriStr), 1400, 1400)
                    ?: throw IllegalArgumentException("Could not decode image")
                val baos = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 80, baos)
                bmp.recycle()
                val base64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                promise.resolve(base64)
            } catch (e: Exception) {
                promise.reject("IMAGE_BASE64_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun pickImportFile(mimeTypes: ReadableArray?, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Current activity is null")
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            type = "*/*"
            if (mimeTypes != null && mimeTypes.size() > 0) {
                val arr = Array(mimeTypes.size()) { i -> mimeTypes.getString(i) ?: "*/*" }
                putExtra(Intent.EXTRA_MIME_TYPES, arr)
            }
        }
        startActivityWithPendingPromise(
            activity,
            intent,
            REQ_IMPORT_FILE,
            promise,
            "No file manager app found on this device to pick VCF/Excel files"
        )
    }

    @ReactMethod
    fun saveBase64ImageToGallery(base64Data: String, fileName: String, promise: Promise) {
        Thread {
            try {
                val clean = base64Data.substringAfter(",")
                val bytes = Base64.decode(clean, Base64.DEFAULT)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                        put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                        put(
                            MediaStore.Images.Media.RELATIVE_PATH,
                            "${Environment.DIRECTORY_PICTURES}/ScanContacts"
                        )
                    }
                    val resolver = reactContext.contentResolver
                    val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                        ?: throw RuntimeException("MediaStore insert failed")
                    resolver.openOutputStream(uri)?.use { it.write(bytes) }
                    promise.resolve(uri.toString())
                } else {
                    @Suppress("DEPRECATION")
                    val picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
                    val outDir = File(picturesDir, "ScanContacts")
                    if (!outDir.exists()) outDir.mkdirs()
                    val outFile = File(outDir, fileName)
                    FileOutputStream(outFile).use { it.write(bytes) }
                    MediaScannerConnection.scanFile(
                        reactContext,
                        arrayOf(outFile.absolutePath),
                        arrayOf("image/png"),
                        null
                    )
                    promise.resolve(Uri.fromFile(outFile).toString())
                }
            } catch (e: Exception) {
                promise.reject("GALLERY_SAVE_ERROR", e.message ?: "Failed to save image", e)
            }
        }.start()
    }

    @ReactMethod
    fun shareBase64Image(base64Data: String, title: String?, promise: Promise) {
        try {
            val activity = reactContext.currentActivity ?: throw RuntimeException("No active activity")
            val clean = base64Data.substringAfter(",")
            val bytes = Base64.decode(clean, Base64.DEFAULT)
            val file = File(reactContext.cacheDir, "share_qr_${System.currentTimeMillis()}.png")
            FileOutputStream(file).use { it.write(bytes) }
            val contentUri = FileProvider.getUriForFile(
                reactContext,
                "${reactContext.packageName}.fileprovider",
                file
            )
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                putExtra(Intent.EXTRA_STREAM, contentUri)
                if (!title.isNullOrBlank()) putExtra(Intent.EXTRA_TEXT, title)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(shareIntent, title ?: "Share Contact QR"))
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SHARE_IMAGE_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun getCurrentLocationAddress(promise: Promise) {
        Thread {
            try {
                val hasFine = ContextCompat.checkSelfPermission(
                    reactContext,
                    Manifest.permission.ACCESS_FINE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
                val hasCoarse = ContextCompat.checkSelfPermission(
                    reactContext,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
                if (!hasFine && !hasCoarse) {
                    promise.reject("LOCATION_PERMISSION_DENIED", "Location permission not granted")
                    return@Thread
                }

                val lm = reactContext.getSystemService(Context.LOCATION_SERVICE) as LocationManager
                val locationEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    lm.isLocationEnabled
                } else {
                    lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ||
                        lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
                }
                if (!locationEnabled) {
                    promise.reject("LOCATION_DISABLED", "Location (GPS) is turned off. Enable Location in phone settings and try again.")
                    return@Thread
                }

                val providers = lm.getProviders(true)
                var bestLoc: Location? = null
                for (p in providers) {
                    val l = try {
                        lm.getLastKnownLocation(p)
                    } catch (_: SecurityException) {
                        null
                    }
                    if (l != null && (bestLoc == null || l.time > bestLoc.time)) {
                        bestLoc = l
                    }
                }

                val twoMinutesAgo = System.currentTimeMillis() - 120_000L
                if (bestLoc == null || bestLoc.time < twoMinutesAgo) {
                    val freshLoc = requestFreshLocation(lm, hasFine)
                    if (freshLoc != null) {
                        bestLoc = freshLoc
                    }
                }

                if (bestLoc == null) {
                    promise.reject(
                        "LOCATION_UNAVAILABLE",
                        "Could not acquire GPS/network fix. Move near an open area or enable High Accuracy Location and try again."
                    )
                    return@Thread
                }

                var addrText = "${bestLoc.latitude}, ${bestLoc.longitude}"
                try {
                    if (Geocoder.isPresent()) {
                        val geocoder = Geocoder(reactContext, Locale.getDefault())
                        @Suppress("DEPRECATION")
                        val list = geocoder.getFromLocation(bestLoc.latitude, bestLoc.longitude, 1)
                        if (!list.isNullOrEmpty()) {
                            addrText = list[0].getAddressLine(0) ?: addrText
                        }
                    }
                } catch (_: Exception) {
                }

                val map = Arguments.createMap().apply {
                    putDouble("lat", bestLoc.latitude)
                    putDouble("lng", bestLoc.longitude)
                    putString("address", addrText)
                }
                promise.resolve(map)
            } catch (e: Exception) {
                promise.reject("LOCATION_ERROR", e.message, e)
            }
        }.start()
    }

    @Suppress("DEPRECATION")
    private fun requestFreshLocation(lm: LocationManager, hasFine: Boolean): Location? {
        val targetProviders = buildList {
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                add(LocationManager.NETWORK_PROVIDER)
            }
            if (hasFine && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                add(LocationManager.GPS_PROVIDER)
            }
        }
        if (targetProviders.isEmpty()) return null

        val latch = CountDownLatch(1)
        var captured: Location? = null
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (captured == null || location.accuracy < (captured?.accuracy ?: Float.MAX_VALUE)) {
                    captured = location
                }
                latch.countDown()
            }

            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }

        val mainHandler = Handler(Looper.getMainLooper())
        mainHandler.post {
            for (provider in targetProviders) {
                try {
                    lm.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
                } catch (_: Exception) {
                }
            }
        }
        try {
            latch.await(6, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
        } finally {
            mainHandler.post {
                try {
                    lm.removeUpdates(listener)
                } catch (_: Exception) {
                }
            }
        }
        return captured
    }

    private fun copyUriToCache(uri: Uri, targetName: String): String {
        val outFile = File(reactContext.cacheDir, targetName)
        reactContext.contentResolver.openInputStream(uri)?.use { input ->
            FileOutputStream(outFile).use { output ->
                input.copyTo(output)
            }
        }
        return Uri.fromFile(outFile).toString()
    }

    private fun readImportUri(uri: Uri): WritableMap {
        val resolver = reactContext.contentResolver
        var displayName = "imported_file"
        resolver.query(uri, null, null, null, null)?.use { cursor ->
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0 && cursor.moveToFirst()) {
                displayName = cursor.getString(idx) ?: displayName
            }
        }
        val mimeType = resolver.getType(uri) ?: ""
        val bytes = resolver.openInputStream(uri)?.use { it.readBytes() } ?: ByteArray(0)
        val isText = displayName.endsWith(".vcf", true) ||
            displayName.endsWith(".csv", true) ||
            mimeType.contains("vcard", true) ||
            mimeType.contains("csv", true) ||
            mimeType.startsWith("text/")

        return Arguments.createMap().apply {
            putString("name", displayName)
            putString("mimeType", mimeType)
            putInt("size", bytes.size)
            putString("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            if (isText) {
                putString("text", String(bytes, Charsets.UTF_8))
            }
        }
    }

    private fun loadOrientedBitmap(uri: Uri, maxW: Int, maxH: Int): Bitmap? {
        val resolver = reactContext.contentResolver
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, boundsOpts) }

        var inSample = 1
        while (boundsOpts.outWidth / inSample > maxW * 2 || boundsOpts.outHeight / inSample > maxH * 2) {
            inSample *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = inSample }
        val raw = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, decodeOpts) }
            ?: return null

        val orientation = try {
            resolver.openInputStream(uri)?.use {
                ExifInterface(it).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL
                )
            } ?: ExifInterface.ORIENTATION_NORMAL
        } catch (_: Exception) {
            ExifInterface.ORIENTATION_NORMAL
        }

        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.postRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.postRotate(270f)
                matrix.postScale(-1f, 1f)
            }
        }
        val oriented = if (!matrix.isIdentity) {
            val rot = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, matrix, true)
            if (rot != raw) raw.recycle()
            rot
        } else {
            raw
        }

        if (oriented.width > maxW || oriented.height > maxH) {
            val ratio = min(maxW.toFloat() / oriented.width, maxH.toFloat() / oriented.height)
            val scaled = Bitmap.createScaledBitmap(
                oriented,
                (oriented.width * ratio).toInt(),
                (oriented.height * ratio).toInt(),
                true
            )
            if (scaled != oriented) oriented.recycle()
            return scaled
        }
        return oriented
    }

    private fun rotateBitmap(bmp: Bitmap, angle: Float): Bitmap {
        val m = Matrix().apply { postRotate(angle) }
        return Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
    }

    private fun containsDevanagari(text: String): Boolean {
        return text.any { it in '\u0900'..'\u097F' }
    }

    private fun scoreOcrText(result: Text?): Int {
        if (result == null) return 0
        val txt = result.text.trim()
        if (txt.isEmpty()) return 0
        val alnumCount = txt.count { it.isLetterOrDigit() }
        val phoneCount = Regex("""\d[\d\s\-().]{6,}\d""").findAll(txt).count()
        val emailBonus = if (txt.contains("@")) 25 else 0
        return alnumCount + (phoneCount * 35) + emailBonus
    }

    @ReactMethod
    fun addListener(eventName: String?) {
        // Required for React Native NativeEventEmitter compatibility
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for React Native NativeEventEmitter compatibility
    }

    private fun emitEvent(eventName: String, params: WritableMap) {
        if (reactContext.hasActiveReactInstance()) {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, params)
        }
    }
}
