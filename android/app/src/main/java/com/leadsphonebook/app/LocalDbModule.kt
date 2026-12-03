package com.leadsphonebook.app

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class LocalDbModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val KEY_ALIAS = "ScanContactsMasterKey"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val DB_NAME = "scan_contacts.db"
        private const val DB_VERSION = 1
    }

    private class DbHelper(context: Context) :
        SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS contacts (
                    id TEXT PRIMARY KEY,
                    name TEXT,
                    company TEXT,
                    type TEXT NOT NULL DEFAULT 'business',
                    primary_phone TEXT,
                    phones_json TEXT NOT NULL,
                    payload_enc TEXT NOT NULL,
                    sync_status TEXT NOT NULL DEFAULT 'pending',
                    version INTEGER NOT NULL DEFAULT 1,
                    deleted INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """.trimIndent()
            )
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(primary_phone)")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_contacts_sync ON contacts(sync_status)")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_contacts_updated ON contacts(updated_at)")

            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS outbox (
                    contact_id TEXT PRIMARY KEY,
                    operation TEXT NOT NULL,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    next_retry_at INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL
                )
                """.trimIndent()
            )

            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS recently_replaced (
                    id TEXT PRIMARY KEY,
                    contact_id TEXT NOT NULL,
                    payload_enc TEXT NOT NULL,
                    replaced_at INTEGER NOT NULL
                )
                """.trimIndent()
            )

            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS meta (
                    k TEXT PRIMARY KEY,
                    v TEXT NOT NULL
                )
                """.trimIndent()
            )

            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS secure_kv (
                    k TEXT PRIMARY KEY,
                    v_enc TEXT NOT NULL
                )
                """.trimIndent()
            )
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
            // Future schema migrations handled incrementally here
        }
    }

    private val dbHelper by lazy { DbHelper(reactContext) }

    override fun getName(): String = "LocalDbModule"

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGen.init(spec)
        return keyGen.generateKey()
    }

    private fun encrypt(plainText: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(1 + iv.size + encrypted.size)
        combined[0] = iv.size.toByte()
        System.arraycopy(iv, 0, combined, 1, iv.size)
        System.arraycopy(encrypted, 0, combined, 1 + iv.size, encrypted.size)
        return Base64.encodeToString(combined, Base64.NO_WRAP)
    }

    private fun decrypt(cipherBase64: String): String {
        val combined = Base64.decode(cipherBase64, Base64.NO_WRAP)
        val ivLen = combined[0].toInt() and 0xFF
        val iv = combined.copyOfRange(1, 1 + ivLen)
        val encrypted = combined.copyOfRange(1 + ivLen, combined.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        val plain = cipher.doFinal(encrypted)
        return String(plain, Charsets.UTF_8)
    }

    private fun tryDecrypt(cipherBase64: String): String? {
        return try {
            decrypt(cipherBase64)
        } catch (_: Exception) {
            null
        }
    }

    @ReactMethod
    fun upsertContact(
        id: String,
        name: String,
        company: String,
        type: String,
        primaryPhone: String,
        phonesJson: String,
        payloadJson: String,
        syncStatus: String,
        version: Int,
        deleted: Boolean,
        createdAt: String,
        updatedAt: String,
        promise: Promise
    ) {
        Thread {
            try {
                val db = dbHelper.writableDatabase
                val values = ContentValues().apply {
                    put("id", id)
                    put("name", name)
                    put("company", company)
                    put("type", type)
                    put("primary_phone", primaryPhone)
                    put("phones_json", phonesJson)
                    put("payload_enc", encrypt(payloadJson))
                    put("sync_status", syncStatus)
                    put("version", version)
                    put("deleted", if (deleted) 1 else 0)
                    put("created_at", createdAt)
                    put("updated_at", updatedAt)
                }
                db.insertWithOnConflict("contacts", null, values, SQLiteDatabase.CONFLICT_REPLACE)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DB_UPSERT_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun getAllContacts(includeDeleted: Boolean, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.readableDatabase
                val where = if (includeDeleted) null else "deleted = 0"
                val cursor = db.query(
                    "contacts",
                    arrayOf("payload_enc", "sync_status", "version", "deleted", "updated_at"),
                    where,
                    null,
                    null,
                    null,
                    "updated_at DESC"
                )
                val arr = Arguments.createArray()
                cursor.use {
                    while (it.moveToNext()) {
                        val json = tryDecrypt(it.getString(0)) ?: continue
                        val row = Arguments.createMap().apply {
                            putString("payloadJson", json)
                            putString("syncStatus", it.getString(1))
                            putInt("version", it.getInt(2))
                            putBoolean("deleted", it.getInt(3) == 1)
                            putString("updatedAt", it.getString(4))
                        }
                        arr.pushMap(row)
                    }
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("DB_READ_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun getPendingSyncContacts(limit: Int, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.readableDatabase
                val cursor = db.query(
                    "contacts",
                    arrayOf("payload_enc", "version", "deleted", "updated_at"),
                    "sync_status = 'pending'",
                    null,
                    null,
                    null,
                    "updated_at ASC",
                    limit.toString()
                )
                val arr = Arguments.createArray()
                cursor.use {
                    while (it.moveToNext()) {
                        val json = tryDecrypt(it.getString(0)) ?: continue
                        arr.pushString(json)
                    }
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("DB_PENDING_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun markContactsSynced(ids: ReadableArray, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.writableDatabase
                db.beginTransaction()
                try {
                    val values = ContentValues().apply { put("sync_status", "synced") }
                    for (i in 0 until ids.size()) {
                        val id = ids.getString(i) ?: continue
                        db.update("contacts", values, "id = ?", arrayOf(id))
                        db.delete("outbox", "contact_id = ?", arrayOf(id))
                    }
                    db.setTransactionSuccessful()
                } finally {
                    db.endTransaction()
                }
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DB_MARK_SYNCED_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun saveRecentlyReplaced(id: String, contactId: String, payloadJson: String, replacedAtMs: Double, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.writableDatabase
                val sevenDaysAgo = System.currentTimeMillis() - 7L * 24L * 60L * 60L * 1000L
                db.delete("recently_replaced", "replaced_at < ?", arrayOf(sevenDaysAgo.toString()))
                val values = ContentValues().apply {
                    put("id", id)
                    put("contact_id", contactId)
                    put("payload_enc", encrypt(payloadJson))
                    put("replaced_at", replacedAtMs.toLong())
                }
                db.insertWithOnConflict("recently_replaced", null, values, SQLiteDatabase.CONFLICT_REPLACE)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DB_REPLACED_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun getRecentlyReplaced(promise: Promise) {
        Thread {
            try {
                val db = dbHelper.readableDatabase
                val sevenDaysAgo = System.currentTimeMillis() - 7L * 24L * 60L * 60L * 1000L
                val cursor = db.query(
                    "recently_replaced",
                    arrayOf("id", "contact_id", "payload_enc", "replaced_at"),
                    "replaced_at >= ?",
                    arrayOf(sevenDaysAgo.toString()),
                    null,
                    null,
                    "replaced_at DESC"
                )
                val arr = Arguments.createArray()
                cursor.use {
                    while (it.moveToNext()) {
                        val json = tryDecrypt(it.getString(2)) ?: continue
                        arr.pushMap(Arguments.createMap().apply {
                            putString("id", it.getString(0))
                            putString("contactId", it.getString(1))
                            putString("payloadJson", json)
                            putDouble("replacedAt", it.getLong(3).toDouble())
                        })
                    }
                }
                promise.resolve(arr)
            } catch (e: Exception) {
                promise.reject("DB_REPLACED_READ_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun setMeta(key: String, value: String, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.writableDatabase
                val values = ContentValues().apply {
                    put("k", key)
                    put("v", value)
                }
                db.insertWithOnConflict("meta", null, values, SQLiteDatabase.CONFLICT_REPLACE)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DB_META_SET_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun getMeta(key: String, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.readableDatabase
                val cursor = db.query("meta", arrayOf("v"), "k = ?", arrayOf(key), null, null, null)
                var value: String? = null
                cursor.use {
                    if (it.moveToFirst()) value = it.getString(0)
                }
                promise.resolve(value)
            } catch (e: Exception) {
                promise.reject("DB_META_GET_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun setSecureItem(key: String, value: String, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.writableDatabase
                val values = ContentValues().apply {
                    put("k", key)
                    put("v_enc", encrypt(value))
                }
                db.insertWithOnConflict("secure_kv", null, values, SQLiteDatabase.CONFLICT_REPLACE)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DB_SECURE_SET_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun getSecureItem(key: String, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.readableDatabase
                val cursor = db.query("secure_kv", arrayOf("v_enc"), "k = ?", arrayOf(key), null, null, null)
                var value: String? = null
                cursor.use {
                    if (it.moveToFirst()) value = tryDecrypt(it.getString(0))
                }
                promise.resolve(value)
            } catch (e: Exception) {
                promise.reject("DB_SECURE_GET_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun removeSecureItem(key: String, promise: Promise) {
        Thread {
            try {
                val db = dbHelper.writableDatabase
                db.delete("secure_kv", "k = ?", arrayOf(key))
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DB_SECURE_DEL_ERROR", e.message, e)
            }
        }.start()
    }

    @ReactMethod
    fun clearAllLocalData(promise: Promise) {
        Thread {
            try {
                val db = dbHelper.writableDatabase
                db.delete("contacts", null, null)
                db.delete("outbox", null, null)
                db.delete("recently_replaced", null, null)
                db.delete("meta", null, null)
                db.delete("secure_kv", null, null)
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("DB_CLEAR_ERROR", e.message, e)
            }
        }.start()
    }
}
