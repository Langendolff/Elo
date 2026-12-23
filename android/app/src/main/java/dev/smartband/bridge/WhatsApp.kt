package dev.smartband.bridge

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Parcelable
import android.service.notification.StatusBarNotification
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * WhatsApp conversations as seen through its notifications (no unofficial
 * clients, so no ban risk). Replies go through the notification's own
 * "Responder" action. Only chats that notified since the listener started
 * are known, and a chat can be answered while WhatsApp keeps its reply action.
 *
 * Data stays on the phone and is served to the band over the loopback server
 * only, never on the LAN port.
 */
object WhatsApp {
    private const val TAG = "BandBridge"
    private val PACKAGES = setOf("com.whatsapp", "com.whatsapp.w4b")
    private const val MAX_CHATS = 30
    private const val MAX_MESSAGES = 40

    private class Chat(val key: String) {
        var title = ""
        var group = false
        var pkg = "com.whatsapp"
        val messages = ArrayList<JSONObject>() // oldest first: {ts, sender, text, me}
        var unread = 0
        var updated = 0L
        var reply: Notification.Action? = null
        var markRead: Notification.Action? = null
    }

    private val chats = LinkedHashMap<String, Chat>()
    private var store: File? = null
    private var appContext: Context? = null

    val DEFAULT_REPLIES = listOf(
        "Ok", "Sim", "Não", "Já respondo", "Estou dirigindo, falo depois",
        "Te ligo depois", "Chegando", "Obrigado!", "Pode ser", "Em reunião",
    )

    @Synchronized
    fun init(context: Context) {
        if (appContext != null) return
        appContext = context.applicationContext
        store = File(context.filesDir, "whatsapp.json")
        load()
    }

    // ------------------------------------------------------------ from the listener

    @Synchronized
    fun onPosted(context: Context, sbn: StatusBarNotification) {
        if (sbn.packageName !in PACKAGES) return
        init(context)
        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val ex = n.extras
        val convTitle = ex.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()
        val title = convTitle ?: ex.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: return
        val key = n.shortcutId ?: sbn.tag ?: title
        val chat = chats.remove(key) ?: Chat(key)
        chats[key] = chat // move to the end = most recent
        chat.title = cleanTitle(title)
        chat.group = ex.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, convTitle != null)
        chat.pkg = sbn.packageName

        val added = mergeMessages(chat, ex)
        if (added == 0 && chat.messages.isEmpty()) {
            // No MessagingStyle: fall back to the plain text line.
            val text = ex.getCharSequence(Notification.EXTRA_TEXT)?.toString()
            if (!text.isNullOrBlank()) addMessage(chat, sbn.postTime, null, text, false)
        }
        chat.unread += added
        chat.updated = System.currentTimeMillis()

        for (a in n.actions ?: emptyArray()) {
            val inputs = a.remoteInputs
            if (inputs != null && inputs.any { it.allowFreeFormInput }) chat.reply = a
            else if (a.semanticAction == Notification.Action.SEMANTIC_ACTION_MARK_AS_READ) chat.markRead = a
        }
        while (chats.size > MAX_CHATS) chats.remove(chats.keys.first())
        save()
    }

    /** WhatsApp drops chat titles like "Ana (2 mensagens)"; keep the name. */
    private fun cleanTitle(t: String) = t.replace(Regex("""\s*\(\d+ \S+\)$"""), "")

    private fun mergeMessages(chat: Chat, ex: Bundle): Int {
        @Suppress("DEPRECATION")
        val arr: Array<Parcelable> = ex.getParcelableArray(Notification.EXTRA_MESSAGES) ?: return 0
        var added = 0
        for (p in arr) {
            val b = p as? Bundle ?: continue
            val text = b.getCharSequence("text")?.toString() ?: continue
            val ts = b.getLong("time")
            @Suppress("DEPRECATION")
            val person = b.getParcelable<android.app.Person>("sender_person")
            val sender = (person?.name ?: b.getCharSequence("sender"))?.toString()
            if (addMessage(chat, ts, sender, text, sender == null)) added++
        }
        return added
    }

    private fun addMessage(chat: Chat, ts: Long, sender: String?, text: String, me: Boolean): Boolean {
        val dup = chat.messages.any {
            it.optLong("ts") == ts && it.optString("text") == text
        }
        if (dup) return false
        chat.messages += JSONObject()
            .put("ts", ts).put("sender", sender ?: "").put("text", text.take(2000)).put("me", me)
        chat.messages.sortBy { it.optLong("ts") }
        while (chat.messages.size > MAX_MESSAGES) chat.messages.removeAt(0)
        return !me
    }

    // ------------------------------------------------------------ to the band

    @Synchronized
    fun chatsJson(): JSONObject {
        val arr = JSONArray()
        for (c in chats.values.reversed()) {
            val last = c.messages.lastOrNull()
            arr.put(JSONObject()
                .put("key", c.key)
                .put("title", c.title)
                .put("group", c.group)
                .put("unread", c.unread)
                .put("ts", last?.optLong("ts") ?: c.updated)
                .put("last", last?.let { (if (it.optBoolean("me")) "Você: " else "") + it.optString("text").take(80) } ?: "")
                .put("canReply", c.reply != null))
        }
        return JSONObject().put("now", System.currentTimeMillis()).put("chats", arr)
    }

    /** Messages of one chat (newest last); opening it clears the unread count. */
    @Synchronized
    fun chatJson(key: String, limit: Int): JSONObject? {
        val c = chats[key] ?: return null
        c.unread = 0
        save()
        val msgs = JSONArray()
        for (m in c.messages.takeLast(limit)) msgs.put(m)
        return JSONObject()
            .put("now", System.currentTimeMillis())
            .put("key", c.key).put("title", c.title).put("group", c.group)
            .put("canReply", c.reply != null)
            .put("messages", msgs)
    }

    /** Sends [text] through the chat's notification reply action. */
    fun reply(key: String, text: String): JSONObject {
        val (action, ctx) = synchronized(this) { chats[key]?.reply to appContext }
        if (action == null || ctx == null) return JSONObject().put("ok", false)
            .put("error", "Sem ação de resposta. Espere uma nova mensagem dessa conversa.")
        return try {
            val inputs = action.remoteInputs
            val results = Bundle().apply { for (ri in inputs) putCharSequence(ri.resultKey, text) }
            val intent = Intent()
            RemoteInput.addResultsToIntent(inputs, intent, results)
            action.actionIntent.send(ctx, 0, intent)
            synchronized(this) {
                chats[key]?.let {
                    addMessage(it, System.currentTimeMillis(), null, text, true)
                    it.unread = 0
                }
                save()
            }
            JSONObject().put("ok", true)
        } catch (e: PendingIntent.CanceledException) {
            synchronized(this) { chats[key]?.reply = null }
            JSONObject().put("ok", false).put("error", "A notificação expirou. Espere uma nova mensagem.")
        } catch (e: Exception) {
            Log.w(TAG, "whatsapp reply failed: $e")
            JSONObject().put("ok", false).put("error", e.toString().take(120))
        }
    }

    fun markRead(key: String): JSONObject {
        val (action, ctx) = synchronized(this) { chats[key]?.markRead to appContext }
        if (action == null || ctx == null) return JSONObject().put("ok", false)
        return try {
            action.actionIntent.send(ctx, 0, Intent())
            synchronized(this) { chats[key]?.apply { unread = 0; markRead = null }; save() }
            JSONObject().put("ok", true)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.toString().take(120))
        }
    }

    @Synchronized
    fun repliesJson(context: Context): JSONObject {
        val saved = context.getSharedPreferences("pulso", Context.MODE_PRIVATE).getString("wa_replies", null)
        val list = saved?.let { s -> s.split("\n").map { it.trim() }.filter { it.isNotEmpty() } } ?: DEFAULT_REPLIES
        return JSONObject().put("replies", JSONArray(list))
    }

    @Synchronized
    fun clear() {
        chats.clear()
        save()
    }

    // ------------------------------------------------------------ persistence (actions are not kept)

    private fun save() {
        val f = store ?: return
        try {
            val arr = JSONArray()
            for (c in chats.values) arr.put(JSONObject()
                .put("key", c.key).put("title", c.title).put("group", c.group).put("pkg", c.pkg)
                .put("unread", c.unread).put("updated", c.updated)
                .put("messages", JSONArray(c.messages)))
            f.writeText(JSONObject().put("chats", arr).toString())
        } catch (e: Exception) {
            Log.w(TAG, "cannot save whatsapp: $e")
        }
    }

    private fun load() {
        val f = store ?: return
        try {
            if (!f.exists()) return
            val arr = JSONObject(f.readText()).optJSONArray("chats") ?: return
            for (i in 0 until arr.length()) {
                val j = arr.getJSONObject(i)
                val c = Chat(j.getString("key"))
                c.title = j.optString("title"); c.group = j.optBoolean("group"); c.pkg = j.optString("pkg", c.pkg)
                c.unread = j.optInt("unread"); c.updated = j.optLong("updated")
                val m = j.optJSONArray("messages") ?: JSONArray()
                for (k in 0 until m.length()) c.messages += m.getJSONObject(k)
                chats[c.key] = c
            }
        } catch (e: Exception) {
            Log.w(TAG, "cannot load whatsapp: $e")
        }
    }
}
