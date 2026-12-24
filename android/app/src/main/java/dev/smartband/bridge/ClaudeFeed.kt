package dev.smartband.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.SecureRandom

/**
 * Claude Code events and plan usage pushed from the PC (hooks + statusline
 * script). Keeps the latest events, raises an Android notification for each
 * one — the Zepp app forwards it to the band, which vibrates — and serves both
 * to the band app over the loopback server.
 */
class ClaudeFeed(private val context: Context) {

    private val store = File(context.filesDir, "claude.json")
    private val events = ArrayList<JSONObject>() // newest last
    private var usage: JSONObject? = null
    private var nextId = 1L

    /** Shared secret the PC must send in the X-Pulso-Token header. */
    val token: String = loadOrCreateToken()

    /** Questions and permission requests waiting for an answer from the band. */
    private val asks = LinkedHashMap<Long, JSONObject>()
    private var nextAskId = 1L

    /** When on, hooks on the PC wait for the band to answer; off = answer on the PC. */
    @Volatile var remote: Boolean =
        context.getSharedPreferences("pulso", Context.MODE_PRIVATE).getBoolean("remote", false)
        private set

    init {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Claude Code", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Avisos do Claude Code vindos do PC"
            }
        )
        load()
    }

    // ------------------------------------------------------------ from the PC

    @Synchronized
    fun addEvent(input: JSONObject): JSONObject {
        val e = JSONObject()
            .put("id", nextId++)
            .put("ts", System.currentTimeMillis())
            .put("kind", input.optString("kind", "notification"))
            .put("project", input.optString("project", "").take(60))
            .put("title", input.optString("title", "").take(120))
            .put("text", input.optString("text", "").take(MAX_TEXT))
        events += e
        while (events.size > MAX_EVENTS) events.removeAt(0)
        save()
        // A pending ask already raised its own notification; don't buzz twice.
        if (!(e.optString("kind") == "permission" && pendingAsk() != null)) notify(e)
        Inbox.put(context, "claude:" + e.getLong("id"), "claude", e.optString("kind"), titleOf(e),
            e.optString("text").ifBlank { e.optString("title") }, "pages/detail", JSONObject().put("id", e.getLong("id")))
        return e
    }

    @Synchronized
    fun setUsage(input: JSONObject) {
        usage = JSONObject()
            .put("received", System.currentTimeMillis())
            .put("five_hour", input.optJSONObject("five_hour") ?: JSONObject.NULL)
            .put("seven_day", input.optJSONObject("seven_day") ?: JSONObject.NULL)
            .put("model", input.optString("model", ""))
        save()
    }

    /**
     * A permission request or question from a Claude Code hook. Returns
     * {wait:false} when remote answering is off, so the hook falls back to the PC.
     */
    @Synchronized
    fun createAsk(input: JSONObject): JSONObject {
        expireAsks()
        if (!remote) return JSONObject().put("wait", false)
        val a = JSONObject()
            .put("id", nextAskId++)
            .put("ts", System.currentTimeMillis())
            .put("type", input.optString("type", "permission"))
            .put("project", input.optString("project", "").take(60))
            .put("tool", input.optString("tool", "").take(60))
            .put("summary", input.optString("summary", "").take(1500))
            .put("questions", input.optJSONArray("questions") ?: JSONArray())
            .put("state", "pending")
        asks[a.getLong("id")] = a
        while (asks.size > 20) asks.remove(asks.keys.first())
        notifyAsk(a)
        // The band's first page opens a pending ask by itself.
        Inbox.put(context, "claude:ask:" + a.getLong("id"), "claude", "ask",
            askLabel(a).let { l -> a.optString("project").let { if (it.isNotBlank()) "$l · $it" else l } }, askText(a))
        return JSONObject().put("wait", true).put("id", a.getLong("id"))
    }

    @Synchronized
    fun askState(id: Long): JSONObject {
        expireAsks()
        val a = asks[id] ?: return JSONObject().put("state", "unknown")
        return JSONObject().put("state", a.optString("state")).put("answer", a.optString("answer", ""))
    }

    /** The hook gave up (timeout, or Claude Code moved on). */
    @Synchronized
    fun cancelAsk(id: Long) {
        val a = asks[id] ?: return
        if (a.optString("state") == "pending") a.put("state", "cancelled")
        cancelAskNotification(id)
        Inbox.remove("claude:ask:$id")
    }

    // ------------------------------------------------------------ to the band

    @Synchronized
    fun pendingJson(): JSONObject {
        expireAsks()
        return JSONObject()
            .put("now", System.currentTimeMillis())
            .put("remote", remote)
            .put("ask", pendingAsk() ?: JSONObject.NULL)
    }

    /** [value]: "allow" / "deny" / "pc" for permissions, JSON answers or "pc" for questions. */
    @Synchronized
    fun reply(id: Long, value: String): Boolean {
        val a = asks[id] ?: return false
        if (a.optString("state") != "pending") return false
        a.put("state", "answered").put("answer", value.take(4000))
        cancelAskNotification(id)
        Inbox.remove("claude:ask:$id")
        return true
    }

    fun setRemote(on: Boolean) {
        remote = on
        context.getSharedPreferences("pulso", Context.MODE_PRIVATE).edit().putBoolean("remote", on).apply()
    }

    private fun pendingAsk(): JSONObject? = asks.values.firstOrNull { it.optString("state") == "pending" }

    private fun expireAsks() {
        val limit = System.currentTimeMillis() - ASK_TTL_MS
        for (a in asks.values) {
            if (a.optString("state") == "pending" && a.optLong("ts") < limit) {
                a.put("state", "expired")
                Inbox.remove("claude:ask:" + a.optLong("id"))
            }
        }
    }

    /** Newest first; texts trimmed to [maxText] so lists stay small over Bluetooth. */
    @Synchronized
    fun listEvents(limit: Int, maxText: Int): JSONObject {
        val arr = JSONArray()
        for (e in events.asReversed().take(limit)) {
            arr.put(JSONObject(e.toString()).put("text", e.optString("text").take(maxText)))
        }
        return JSONObject().put("now", System.currentTimeMillis()).put("events", arr)
    }

    @Synchronized
    fun event(id: Long): JSONObject? = events.firstOrNull { it.optLong("id") == id }
        ?.also { Inbox.markRead("claude:$id") }

    /** For the settings screen: (events kept, five-hour %, weekly %). */
    @Synchronized
    fun summary(): Triple<Int, Double?, Double?> = Triple(
        events.size,
        usage?.optJSONObject("five_hour")?.optDouble("used_percentage"),
        usage?.optJSONObject("seven_day")?.optDouble("used_percentage"),
    )

    @Synchronized
    fun usageJson(): JSONObject =
        JSONObject().put("now", System.currentTimeMillis()).put("usage", usage ?: JSONObject.NULL)

    @Synchronized
    fun clear() {
        events.clear()
        save()
        context.getSystemService(NotificationManager::class.java).cancelAll()
    }

    // ------------------------------------------------------------ internals

    private fun titleOf(e: JSONObject): String {
        val label = when (e.optString("kind")) {
            "stop" -> "Claude terminou"
            "permission" -> "Claude pede permissão"
            "idle" -> "Claude está esperando você"
            "subagent" -> "Subagente terminou"
            else -> e.optString("title").ifBlank { "Claude Code" }
        }
        val project = e.optString("project")
        return if (project.isNotBlank()) "$label · $project" else label
    }

    private fun askLabel(a: JSONObject) =
        if (a.optString("type") == "question") "Claude pergunta" else "Claude pede permissão"

    private fun askText(a: JSONObject) = if (a.optString("type") == "question") {
        val qs = a.optJSONArray("questions") ?: JSONArray()
        if (qs.length() > 0) qs.getJSONObject(0).optString("question") else ""
    } else listOf(a.optString("tool"), a.optString("summary")).filter { it.isNotBlank() }.joinToString(": ")

    private fun notify(e: JSONObject) {
        val title = titleOf(e)
        val text = e.optString("text").ifBlank { e.optString("title") }
        val n = Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title)
            .setContentText(text.take(200))
            .setStyle(Notification.BigTextStyle().bigText(text.take(1000)))
            .setAutoCancel(true)
            .build()
        context.getSystemService(NotificationManager::class.java)
            .notify(NOTIFY_BASE + (e.optLong("id") % 50).toInt(), n)
    }

    private fun notifyAsk(a: JSONObject) {
        val label = askLabel(a)
        val project = a.optString("project")
        val text = askText(a)
        val n = Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(if (project.isNotBlank()) "$label · $project" else label)
            .setContentText(("Abra o app Claude na pulseira. " + text).take(200))
            .setStyle(Notification.BigTextStyle().bigText(("Abra o app Claude na pulseira.\n" + text).take(1000)))
            .setAutoCancel(true)
            .build()
        context.getSystemService(NotificationManager::class.java)
            .notify(ASK_NOTIFY_BASE + (a.optLong("id") % 50).toInt(), n)
    }

    private fun cancelAskNotification(id: Long) {
        context.getSystemService(NotificationManager::class.java).cancel(ASK_NOTIFY_BASE + (id % 50).toInt())
    }

    private fun load() {
        try {
            if (!store.exists()) return
            val j = JSONObject(store.readText())
            val arr = j.optJSONArray("events") ?: JSONArray()
            for (i in 0 until arr.length()) events += arr.getJSONObject(i)
            usage = j.optJSONObject("usage")
            nextId = (events.maxOfOrNull { it.optLong("id") } ?: 0L) + 1
        } catch (e: Exception) {
            Log.w(TAG, "cannot load claude feed: $e")
        }
    }

    private fun save() {
        try {
            store.writeText(JSONObject()
                .put("events", JSONArray(events))
                .put("usage", usage ?: JSONObject.NULL)
                .toString())
        } catch (e: Exception) {
            Log.w(TAG, "cannot save claude feed: $e")
        }
    }

    private fun loadOrCreateToken(): String {
        val prefs = context.getSharedPreferences("pulso", Context.MODE_PRIVATE)
        prefs.getString("token", null)?.let { return it }
        val bytes = ByteArray(18).also { SecureRandom().nextBytes(it) }
        val t = android.util.Base64.encodeToString(bytes, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP)
        prefs.edit().putString("token", t).apply()
        return t
    }

    companion object {
        private const val TAG = "BandBridge"
        private const val CHANNEL = "claude"
        private const val NOTIFY_BASE = 1000
        private const val ASK_NOTIFY_BASE = 1100
        private const val ASK_TTL_MS = 15 * 60 * 1000L
        private const val MAX_EVENTS = 30
        private const val MAX_TEXT = 4000
        const val LAN_PORT = 8766
    }
}
