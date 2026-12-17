package cn.aurange.schedule

import android.content.Context
import android.annotation.SuppressLint
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.time.LocalDate
import java.time.LocalTime
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Durable session/alarm writes happen on IO workers and must finish before the receiver exits.
@SuppressLint("ApplySharedPref")
class LocalStore(context: Context, private val engine: ScheduleEngine = loadScheduleEngine(context)) {
    companion object {
        // AtomicFile does not lock readers against writers. All stores for this process share the same cache path.
        private val snapshotLock = Any()
    }
    private val prefs = context.getSharedPreferences("schedule-private", Context.MODE_PRIVATE)
    private val cache = AtomicFile(File(context.filesDir, "snapshot.json"))
    private val keyAlias = "camp-schedule-session-v1"

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(keyAlias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(keyAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }

    @Synchronized fun session(): Session? = runCatching {
        val blob = prefs.getString("session", null) ?: return null
        val parts = blob.split(':')
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
        val json = JSONObject(String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8))
        Session(json.getString("access"), json.getString("refresh"), json.getLong("expires"), json.getString("email"), json.getString("user"))
    }.getOrNull()

    @Synchronized fun session(session: Session) {
        val text = JSONObject().put("access", session.accessToken).put("refresh", session.refreshToken)
            .put("expires", session.expiresAt).put("email", session.email).put("user", session.userId).toString()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val encrypted = cipher.doFinal(text.toByteArray(Charsets.UTF_8))
        val blob = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP)
        check(prefs.edit().putString("session", blob).commit()) { "无法保存本机登录状态。" }
    }

    @Synchronized fun snapshot(): Snapshot = synchronized(snapshotLock) {
        runCatching {
            if (session() == null) return Snapshot()
            NativeJson.snapshot(cache.openRead().bufferedReader().use { it.readText() })
        }.getOrDefault(Snapshot())
    }

    @Synchronized fun snapshot(snapshot: Snapshot): Unit = synchronized(snapshotLock) {
        val saved = overrides()
        // Older installs have absolute times only. Bind them to the cached schedule before replacing it.
        val anchored = if (saved.times.keys.all { it in saved.taskDays }) saved
            else saved.forSnapshot(engine, this.snapshot()).also { saveOverrides(it) }
        val stream = cache.startWrite()
        try { stream.write(NativeJson.snapshot(snapshot).toByteArray(Charsets.UTF_8)); cache.finishWrite(stream) }
        catch (e: Exception) { cache.failWrite(stream); throw e }
        val active = anchored.forSnapshot(engine, snapshot)
        if (active != anchored) saveOverrides(active)
    }

    @Synchronized fun clearAccount() = synchronized(snapshotLock) {
        prefs.edit().remove("session").remove("custom").remove("customDays").remove("delivered")
            .remove("skipped").remove("batch").putBoolean("demo", false).commit()
        cache.delete()
    }
    fun demo(): Boolean = prefs.getBoolean("demo", false)
    fun demo(value: Boolean) { prefs.edit().putBoolean("demo", value).apply() }

    fun settings(): ReminderSettings = ReminderSettings(prefs.getBoolean("enabled", true),
        runCatching { LocalTime.parse(prefs.getString("summary", "09:00")) }.getOrDefault(LocalTime.of(9, 0)),
        prefs.getInt("lead", 15).coerceIn(0, 1440))
    fun settings(value: ReminderSettings) {
        prefs.edit().putBoolean("enabled", value.enabled).putString("summary", value.summaryTime.toString())
            .putInt("lead", value.leadMinutes).apply()
    }
    private fun readTimes(key: String): Map<String, Long> = runCatching {
        val json = JSONObject(prefs.getString(key, "{}")!!)
        json.keys().asSequence().associateWith { json.getLong(it) }
    }.getOrDefault(emptyMap())
    private fun overrides() = ReminderOverrides(readTimes("custom"), readTimes("customDays"))
    private fun saveOverrides(value: ReminderOverrides): Boolean =
        prefs.edit().putString("custom", JSONObject(value.times as Map<*, *>).toString())
            .putString("customDays", JSONObject(value.taskDays as Map<*, *>).toString()).commit()
    @Synchronized fun custom(snapshot: Snapshot? = null): Map<String, Long> {
        val saved = overrides()
        return if (saved.times.isEmpty()) emptyMap() else saved.forSnapshot(engine, snapshot ?: this.snapshot()).times
    }
    @Synchronized fun custom(taskId: String, at: Long?, expectedDate: LocalDate? = null): Boolean = synchronized(snapshotLock) {
        val old = overrides()
        val storedDay = old.taskDays[taskId]
        if (at == null && expectedDate != null && storedDay != null && storedDay != expectedDate.toEpochDay())
            return@synchronized false
        val times = if (at == null) old.times - taskId else old.times + (taskId to at)
        val days = if (expectedDate == null || at == null) old.taskDays - taskId
            else old.taskDays + (taskId to expectedDate.toEpochDay())
        val active = ReminderOverrides(times, days).forSnapshot(engine, snapshot())
        if (at != null && taskId !in active.times) return@synchronized false
        saveOverrides(active)
    }
    @Synchronized fun delivered(): Map<String, Long> = readTimes("delivered")
    @Synchronized fun processed(): Set<String> = delivered().keys + readTimes("skipped").keys
    @Synchronized internal fun recordOutcome(outcome: ReminderOutcome, now: Long) {
        fun update(key: String, events: List<ReminderEvent>): String {
            val recent = readTimes(key).filterValues { it > now - 14L * 86400_000 }.toMutableMap()
            events.forEach { recent[it.id] = now }
            return JSONObject(recent as Map<*, *>).toString()
        }
        prefs.edit().putString("delivered", update("delivered", outcome.handled))
            .putString("skipped", update("skipped", outcome.skipped)).commit()
    }
    @Synchronized fun batch(value: AlarmBatch?) {
        if (value == null) { prefs.edit().remove("batch").commit(); return }
        val json = JSONObject().put("at", value.at).put("events", org.json.JSONArray(value.events.map { event ->
            JSONObject().put("id", event.id).put("at", event.at).put("taskId", event.taskId).put("summary", event.summary)
        }))
        prefs.edit().putString("batch", json.toString()).commit()
    }
    @Synchronized fun batch(): AlarmBatch? = runCatching {
        val json = JSONObject(prefs.getString("batch", null) ?: return null)
        AlarmBatch(json.getLong("at"), json.getJSONArray("events").objects().map {
            ReminderEvent(it.getString("id"), it.getLong("at"), it.getString("taskId"), it.getBoolean("summary"))
        })
    }.getOrNull()
}
