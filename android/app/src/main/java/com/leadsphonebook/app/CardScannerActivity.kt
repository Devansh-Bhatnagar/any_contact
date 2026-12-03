package com.leadsphonebook.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class CardScannerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_MODE = "mode" // "card" or "qr"
        const val EXTRA_RESULT_TYPE = "resultType" // "image" | "qr" | "gallery"
        const val EXTRA_IMAGE_URI = "imageUri"
        const val EXTRA_QR_VALUE = "qrValue"
        const val EXTRA_IS_DARK = "isDark"
        const val EXTRA_IS_BLURRY = "isBlurry"
        private const val CAMERA_PERMISSION_CODE = 5101
    }

    private lateinit var previewView: PreviewView
    private lateinit var statusPill: TextView
    private lateinit var frameBox: View
    private lateinit var modeCardBtn: TextView
    private lateinit var modeQrBtn: TextView
    private lateinit var torchBtn: TextView
    private lateinit var titleText: TextView

    private var scanMode: String = "card"
    private var isTorchOn = false
    private var imageCapture: ImageCapture? = null
    private var camera: Camera? = null
    private lateinit var cameraExecutor: ExecutorService
    private val qrHandled = AtomicBoolean(false)
    private val isDestroyedFlag = AtomicBoolean(false)
    private var lastFrameCheckMs = 0L
    private var insetBottomPx = 0

    private val barcodeScanner by lazy {
        val options = BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE, Barcode.FORMAT_DATA_MATRIX)
            .build()
        BarcodeScanning.getClient(options)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        scanMode = intent.getStringExtra(EXTRA_MODE) ?: "card"
        cameraExecutor = Executors.newSingleThreadExecutor()

        buildUi()

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            startCamera()
        } else {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.CAMERA),
                CAMERA_PERMISSION_CODE
            )
        }
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    private fun buildUi() {
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        previewView = PreviewView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
        root.addView(previewView)

        // Tap-to-focus
        previewView.setOnTouchListener { v, event ->
            if (event.action == MotionEvent.ACTION_UP) {
                val factory = previewView.meteringPointFactory
                val point = factory.createPoint(event.x, event.y)
                val action = FocusMeteringAction.Builder(point).build()
                camera?.cameraControl?.startFocusAndMetering(action)
                v.performClick()
            }
            true
        }

        // Top Bar
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(42), dp(16), dp(12))
            setBackgroundColor(Color.parseColor("#88000000"))
        }

        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            textSize = 20f
            setPadding(dp(10), dp(6), dp(14), dp(6))
            setOnClickListener {
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }

        titleText = TextView(this).apply {
            text = if (scanMode == "qr") "Scan QR Code" else "Scan Visiting Card"
            setTextColor(Color.WHITE)
            textSize = 17f
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        torchBtn = TextView(this).apply {
            text = "⚡ Flash"
            setTextColor(Color.WHITE)
            textSize = 14f
            setPadding(dp(12), dp(6), dp(12), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#44FFFFFF"))
                cornerRadius = dp(16).toFloat()
            }
            setOnClickListener {
                isTorchOn = !isTorchOn
                camera?.cameraControl?.enableTorch(isTorchOn)
                setTextColor(if (isTorchOn) Color.parseColor("#FACC15") else Color.WHITE)
            }
        }

        topBar.addView(closeBtn)
        topBar.addView(titleText)
        topBar.addView(torchBtn)
        root.addView(
            topBar,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
            )
        )

        // Center Framing Box
        frameBox = View(this)
        root.addView(frameBox)

        // Status Pill
        statusPill = TextView(this).apply {
            text = "Place card or shop board inside frame"
            setTextColor(Color.WHITE)
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(8), dp(16), dp(8))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#AA1E60F2"))
                cornerRadius = dp(20).toFloat()
            }
        }
        val pillLp = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM
        ).apply {
            bottomMargin = dp(168)
        }
        root.addView(statusPill, pillLp)

        // Bottom Controls
        val bottomPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(20), dp(14), dp(20), dp(34))
            setBackgroundColor(Color.parseColor("#99000000"))
        }

        val modeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(16))
        }

        modeCardBtn = TextView(this).apply {
            text = "Card / Board"
            textSize = 13f
            setPadding(dp(16), dp(7), dp(16), dp(7))
            setOnClickListener { switchMode("card") }
        }
        modeQrBtn = TextView(this).apply {
            text = "QR Code"
            textSize = 13f
            setPadding(dp(16), dp(7), dp(16), dp(7))
            setOnClickListener { switchMode("qr") }
        }
        modeRow.addView(modeCardBtn)
        modeRow.addView(View(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(10), 1)
        })
        modeRow.addView(modeQrBtn)

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val galleryBtn = TextView(this).apply {
            text = "Gallery"
            setTextColor(Color.WHITE)
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(12), dp(16), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#33FFFFFF"))
                cornerRadius = dp(20).toFloat()
            }
            setOnClickListener {
                val resIntent = Intent().apply {
                    putExtra(EXTRA_RESULT_TYPE, "gallery")
                }
                setResult(Activity.RESULT_OK, resIntent)
                finish()
            }
        }

        val captureBtn = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(72), dp(72)).apply {
                marginStart = dp(28)
                marginEnd = dp(28)
            }
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.WHITE)
                setStroke(dp(5), Color.parseColor("#1E60F2"))
            }
            setOnClickListener { captureCardPhoto() }
        }

        val spacerRight = TextView(this).apply {
            text = "Auto OCR"
            setTextColor(Color.parseColor("#DBEAFE"))
            textSize = 12f
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }

        actionRow.addView(galleryBtn)
        actionRow.addView(captureBtn)
        actionRow.addView(spacerRight)

        bottomPanel.addView(modeRow)
        bottomPanel.addView(actionRow)

        root.addView(
            bottomPanel,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        )

        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            topBar.setPadding(dp(16), sysBars.top + dp(10), dp(16), dp(12))
            bottomPanel.setPadding(dp(20), dp(14), dp(20), sysBars.bottom + dp(18))
            insetBottomPx = sysBars.bottom
            (statusPill.layoutParams as? FrameLayout.LayoutParams)?.let { lp ->
                lp.bottomMargin = dp(152) + sysBars.bottom
                statusPill.layoutParams = lp
            }
            insets
        }

        setContentView(root)
        updateModeUi()
    }

    private fun switchMode(mode: String) {
        scanMode = mode
        qrHandled.set(false)
        updateModeUi()
    }

    private fun updateModeUi() {
        val isQr = scanMode == "qr"
        titleText.text = if (isQr) "Scan QR Code" else "Scan Visiting Card"
        statusPill.text = if (isQr) {
            "Point at vCard / MECARD / tel QR code"
        } else {
            "Align visiting card or shop board inside frame"
        }

        val screenW = resources.displayMetrics.widthPixels
        val frameWidth = if (isQr) {
            minOf(dp(240), (screenW * 0.72f).toInt())
        } else {
            minOf(dp(320), (screenW * 0.86f).toInt())
        }
        val frameHeight = if (isQr) frameWidth else (frameWidth * 0.61f).toInt()
        frameBox.layoutParams = FrameLayout.LayoutParams(
            frameWidth,
            frameHeight,
            Gravity.CENTER
        ).apply {
            bottomMargin = dp(35) + (insetBottomPx / 2)
        }
        frameBox.background = GradientDrawable().apply {
            setColor(Color.TRANSPARENT)
            setStroke(dp(3), Color.parseColor("#3B82F6"))
            cornerRadius = dp(14).toFloat()
        }

        modeCardBtn.background = GradientDrawable().apply {
            setColor(if (!isQr) Color.parseColor("#1E60F2") else Color.parseColor("#33FFFFFF"))
            cornerRadius = dp(16).toFloat()
        }
        modeCardBtn.setTextColor(Color.WHITE)

        modeQrBtn.background = GradientDrawable().apply {
            setColor(if (isQr) Color.parseColor("#1E60F2") else Color.parseColor("#33FFFFFF"))
            cornerRadius = dp(16).toFloat()
        }
        modeQrBtn.setTextColor(Color.WHITE)
    }

    private fun startCamera() {
        val cameraProviderFuture = ProcessCameraProvider.getInstance(this)
        cameraProviderFuture.addListener({
            if (isDestroyedFlag.get() || isFinishing || isDestroyed) return@addListener
            try {
                val cameraProvider = cameraProviderFuture.get()

                val preview = Preview.Builder().build().also {
                    it.surfaceProvider = previewView.surfaceProvider
                }

                imageCapture = ImageCapture.Builder()
                    .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
                    .build()

                val imageAnalysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()

                imageAnalysis.setAnalyzer(cameraExecutor) { imageProxy ->
                    analyzeFrame(imageProxy)
                }

                val selector = when {
                    cameraProvider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA) ->
                        CameraSelector.DEFAULT_BACK_CAMERA
                    cameraProvider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) ->
                        CameraSelector.DEFAULT_FRONT_CAMERA
                    else -> null
                }
                if (selector == null) {
                    Toast.makeText(this, "No camera found on this device", Toast.LENGTH_SHORT).show()
                    setResult(Activity.RESULT_CANCELED)
                    finish()
                    return@addListener
                }

                cameraProvider.unbindAll()
                camera = cameraProvider.bindToLifecycle(
                    this,
                    selector,
                    preview,
                    imageCapture,
                    imageAnalysis
                )
                val hasFlash = camera?.cameraInfo?.hasFlashUnit() == true
                torchBtn.visibility = if (hasFlash) View.VISIBLE else View.GONE
                // Trigger initial center focus so visiting card text is sharp right away
                previewView.post {
                    if (isDestroyedFlag.get() || isFinishing) return@post
                    try {
                        val cx = previewView.width / 2f
                        val cy = previewView.height / 2f
                        if (cx > 0f && cy > 0f) {
                            val pt = previewView.meteringPointFactory.createPoint(cx, cy)
                            val action = FocusMeteringAction.Builder(pt)
                                .setAutoCancelDuration(3, java.util.concurrent.TimeUnit.SECONDS)
                                .build()
                            camera?.cameraControl?.startFocusAndMetering(action)
                        }
                    } catch (_: Exception) {
                    }
                }
            } catch (e: Exception) {
                Toast.makeText(this, "Camera failed to start: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }, ContextCompat.getMainExecutor(this))
    }

    @androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
    private fun analyzeFrame(imageProxy: ImageProxy) {
        if (isDestroyedFlag.get()) {
            imageProxy.close()
            return
        }
        val now = System.currentTimeMillis()
        if (scanMode == "qr" && !qrHandled.get()) {
            val mediaImage = imageProxy.image
            if (mediaImage != null) {
                val inputImage = InputImage.fromMediaImage(
                    mediaImage,
                    imageProxy.imageInfo.rotationDegrees
                )
                barcodeScanner.process(inputImage)
                    .addOnSuccessListener { barcodes ->
                        val match = barcodes.firstOrNull { !it.rawValue.isNullOrBlank() }
                        if (match != null && qrHandled.compareAndSet(false, true)) {
                            runOnUiThread {
                                val resIntent = Intent().apply {
                                    putExtra(EXTRA_RESULT_TYPE, "qr")
                                    putExtra(EXTRA_QR_VALUE, match.rawValue)
                                }
                                setResult(Activity.RESULT_OK, resIntent)
                                finish()
                            }
                        }
                    }
                    .addOnCompleteListener {
                        imageProxy.close()
                    }
                return
            }
        } else if (scanMode == "card" && now - lastFrameCheckMs > 900) {
            lastFrameCheckMs = now
            // Estimate brightness quickly from Y plane
            try {
                val yBuffer = imageProxy.planes[0].buffer
                val step = maxOf(1, yBuffer.remaining() / 400)
                var sum = 0L
                var count = 0
                var idx = 0
                while (idx < yBuffer.limit()) {
                    sum += (yBuffer.get(idx).toInt() and 0xFF)
                    count++
                    idx += step
                }
                val meanLuma = if (count > 0) sum.toDouble() / count else 128.0
                runOnUiThread {
                    if (isDestroyedFlag.get()) return@runOnUiThread
                    if (meanLuma < 45.0 && !isTorchOn) {
                        statusPill.text = "Low light — tap ⚡ Flash or move to brighter spot"
                    } else {
                        statusPill.text = "Hold steady • Tap shutter to scan card"
                    }
                }
            } catch (_: Exception) {
            }
        }
        imageProxy.close()
    }

    private fun decodeSampledForQuality(path: String, reqW: Int, reqH: Int): android.graphics.Bitmap? {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, opts)
        var inSample = 1
        while (opts.outWidth / inSample > reqW * 2 || opts.outHeight / inSample > reqH * 2) {
            inSample *= 2
        }
        val decOpts = BitmapFactory.Options().apply { inSampleSize = inSample }
        return try {
            BitmapFactory.decodeFile(path, decOpts)
        } catch (_: OutOfMemoryError) {
            null
        }
    }

    private fun captureCardPhoto() {
        val capture = imageCapture ?: return
        statusPill.text = "Capturing & reading card..."
        val outFile = File(cacheDir, "card_scan_${System.currentTimeMillis()}.jpg")
        val outputOptions = ImageCapture.OutputFileOptions.Builder(outFile).build()

        capture.takePicture(
            outputOptions,
            ContextCompat.getMainExecutor(this),
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(outputFileResults: ImageCapture.OutputFileResults) {
                    val bmp = decodeSampledForQuality(outFile.absolutePath, 320, 240)
                    val metrics = ScanContactsModule.computeImageQuality(bmp)
                    bmp?.recycle()

                    val resIntent = Intent().apply {
                        putExtra(EXTRA_RESULT_TYPE, "image")
                        putExtra(EXTRA_IMAGE_URI, android.net.Uri.fromFile(outFile).toString())
                        putExtra(EXTRA_IS_DARK, metrics.isDark)
                        putExtra(EXTRA_IS_BLURRY, metrics.isBlurry)
                    }
                    setResult(Activity.RESULT_OK, resIntent)
                    finish()
                }

                override fun onError(exception: ImageCaptureException) {
                    statusPill.text = "Align visiting card or shop board inside frame"
                    Toast.makeText(
                        this@CardScannerActivity,
                        "Capture failed. Hold steady and try again.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        )
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == CAMERA_PERMISSION_CODE) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startCamera()
            } else {
                Toast.makeText(this, "Camera permission required to scan cards", Toast.LENGTH_SHORT).show()
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }
    }

    override fun onDestroy() {
        isDestroyedFlag.set(true)
        super.onDestroy()
        try {
            cameraExecutor.shutdown()
            barcodeScanner.close()
        } catch (_: Exception) {
        }
    }
}
