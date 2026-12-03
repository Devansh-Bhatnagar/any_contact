package com.leadsphonebook.app

import android.app.Activity
import android.app.PendingIntent
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.nfc.NdefMessage
import android.nfc.NfcAdapter
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileOutputStream

class PlatformBridgeModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        @Volatile
        var pendingInitialPayload: WritableMap? = null

        @Volatile
        private var instance: PlatformBridgeModule? = null

        fun handleIncomingIntent(context: Activity, intent: Intent?) {
            if (intent == null) return
            val action = intent.action ?: return
            val payload = parseIntentToMap(context, action, intent) ?: return

            val mod = instance
            if (mod != null && mod.reactContext.hasActiveReactInstance()) {
                mod.emit("onIntakePayload", payload)
            } else {
                pendingInitialPayload = payload
            }
        }

        private fun parseIntentToMap(context: Activity, action: String, intent: Intent): WritableMap? {
            if (action == Intent.ACTION_SEND) {
                val mime = intent.type ?: ""
                val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
                @Suppress("DEPRECATION")
                val streamUri = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)

                if (mime.startsWith("image/") && streamUri != null) {
                    val outFile = File(context.cacheDir, "shared_img_${System.currentTimeMillis()}.jpg")
                    context.contentResolver.openInputStream(streamUri)?.use { input ->
                        FileOutputStream(outFile).use { output -> input.copyTo(output) }
                    }
                    return Arguments.createMap().apply {
                        putString("kind", "image")
                        putString("uri", Uri.fromFile(outFile).toString())
                        putString("mimeType", mime)
                    }
                }

                if (streamUri != null) {
                    var name = "shared_file"
                    context.contentResolver.query(streamUri, null, null, null, null)?.use { c ->
                        val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0 && c.moveToFirst()) name = c.getString(idx) ?: name
                    }
                    val bytes = context.contentResolver.openInputStream(streamUri)?.use { it.readBytes() }
                        ?: ByteArray(0)
                    return Arguments.createMap().apply {
                        putString("kind", "file")
                        putString("name", name)
                        putString("mimeType", mime)
                        putString("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                        if (name.endsWith(".vcf", true) || name.endsWith(".csv", true) || mime.contains("vcard") || mime.startsWith("text/")) {
                            putString("text", String(bytes, Charsets.UTF_8))
                        }
                    }
                }

                if (!sharedText.isNullOrBlank()) {
                    return Arguments.createMap().apply {
                        putString("kind", "text")
                        putString("text", sharedText)
                        putString("mimeType", mime)
                    }
                }
            }

            if (action == Intent.ACTION_VIEW) {
                val dataUri = intent.data ?: return null
                val scheme = dataUri.scheme?.lowercase() ?: ""
                if (scheme in listOf("tel", "mailto", "sms", "smsto", "geo")) {
                    return Arguments.createMap().apply {
                        putString("kind", "link")
                        putString("scheme", scheme)
                        putString("url", dataUri.toString())
                    }
                }
                val mime = intent.type ?: ""
                if (mime.contains("vcard") || dataUri.toString().endsWith(".vcf", true)) {
                    val bytes = context.contentResolver.openInputStream(dataUri)?.use { it.readBytes() }
                        ?: ByteArray(0)
                    return Arguments.createMap().apply {
                        putString("kind", "file")
                        putString("name", "contact.vcf")
                        putString("mimeType", "text/x-vcard")
                        putString("text", String(bytes, Charsets.UTF_8))
                    }
                }
            }

            if (action == NfcAdapter.ACTION_NDEF_DISCOVERED ||
                action == NfcAdapter.ACTION_TAG_DISCOVERED ||
                action == NfcAdapter.ACTION_TECH_DISCOVERED
            ) {
                @Suppress("DEPRECATION")
                val rawMsgs = intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
                if (!rawMsgs.isNullOrEmpty()) {
                    val ndefMsg = rawMsgs[0] as? NdefMessage
                    val recordsText = mutableListOf<String>()
                    ndefMsg?.records?.forEach { rec ->
                        val payload = rec.payload
                        val payloadStr = if (
                            rec.tnf == android.nfc.NdefRecord.TNF_WELL_KNOWN &&
                            rec.type.contentEquals(android.nfc.NdefRecord.RTD_TEXT) &&
                            payload.isNotEmpty()
                        ) {
                            val encoding = if ((payload[0].toInt() and 0x80) == 0) Charsets.UTF_8 else Charsets.UTF_16
                            val langLen = payload[0].toInt() and 0x3F
                            val textOffset = 1 + langLen
                            if (payload.size > textOffset) {
                                String(payload, textOffset, payload.size - textOffset, encoding)
                            } else {
                                ""
                            }
                        } else {
                            String(payload, Charsets.UTF_8)
                        }
                        if (payloadStr.isNotBlank()) {
                            recordsText.add(payloadStr)
                        }
                    }
                    if (recordsText.isNotEmpty()) {
                        return Arguments.createMap().apply {
                            putString("kind", "nfc")
                            putString("text", recordsText.joinToString("\n"))
                        }
                    }
                }
            }

            return null
        }
    }

    init {
        instance = this
    }

    override fun getName(): String = "PlatformBridgeModule"

    @ReactMethod
    fun getInitialIntakePayload(promise: Promise) {
        val payload = pendingInitialPayload
        pendingInitialPayload = null
        promise.resolve(payload)
    }

    @ReactMethod
    fun getNfcStatus(promise: Promise) {
        try {
            val adapter = NfcAdapter.getDefaultAdapter(reactContext)
            promise.resolve(Arguments.createMap().apply {
                putBoolean("supported", adapter != null)
                putBoolean("enabled", adapter?.isEnabled == true)
            })
        } catch (_: Exception) {
            promise.resolve(Arguments.createMap().apply {
                putBoolean("supported", false)
                putBoolean("enabled", false)
            })
        }
    }

    @ReactMethod
    fun enableNfcForegroundDispatch(promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.resolve(false)
            return
        }
        try {
            val adapter = NfcAdapter.getDefaultAdapter(activity)
            if (adapter == null || !adapter.isEnabled) {
                promise.resolve(false)
                return
            }
            val intent = Intent(activity, activity.javaClass).apply {
                addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            val pendingIntent = PendingIntent.getActivity(activity, 0, intent, flags)
            val ndefFilter = IntentFilter(NfcAdapter.ACTION_NDEF_DISCOVERED).apply {
                try {
                    addDataType("*/*")
                } catch (_: Exception) {
                }
            }
            val filters = arrayOf(
                ndefFilter,
                IntentFilter(NfcAdapter.ACTION_TAG_DISCOVERED)
            )
            activity.runOnUiThread {
                try {
                    adapter.enableForegroundDispatch(activity, pendingIntent, filters, null)
                } catch (_: Exception) {
                }
            }
            promise.resolve(true)
        } catch (_: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun disableNfcForegroundDispatch(promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity != null) {
            try {
                val adapter = NfcAdapter.getDefaultAdapter(activity)
                activity.runOnUiThread {
                    try {
                        adapter?.disableForegroundDispatch(activity)
                    } catch (_: Exception) {
                    }
                }
            } catch (_: Exception) {
            }
        }
        promise.resolve(true)
    }

    @ReactMethod
    fun addListener(eventName: String?) {
        // Required for React Native NativeEventEmitter compatibility
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for React Native NativeEventEmitter compatibility
    }

    private fun emit(eventName: String, params: WritableMap) {
        if (reactContext.hasActiveReactInstance()) {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, params)
        }
    }
}
