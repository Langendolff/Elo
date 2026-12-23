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
        // "Procurando novas mensagens" and other status notifications.
        if (n.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_FOREGROUND_SERVICE) != 0) return
        val ex = n.extras
        @Suppress("DEPRECATION")
        val messages: Array<Parcelable>? = ex.getParcelableArray(Notification.EXTRA_MESSAGES)
        val replyAction = (n.actions ?: emptyArray()).firstOrNull { a ->
            a.remoteInputs?.any { it.allowFreeFormInput } == true
        }
        if (messages == null && replyAction == null) return // not a conversation

        val self = selfName(ex)
        val group = ex.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION,
            ex.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) != null)
        val key = n.shortcutId ?: sbn.tag ?: return
        val chat = chats.remove(key) ?: Chat(key)
        chats[key] = chat // move to the end = most recent
        chat.group = group
        chat.pkg = sbn.packageName
        title(ex, messages, self, group)?.let { chat.title = it }
        if (chat.title.isEmpty()) chat.title = "Conversa"

        val added = if (messages != null) mergeMessages(chat, messages, self) else 0
        if (messages == null && chat.messages.isEmpty()) {
            val text = ex.getCharSequence(Notification.EXTRA_TEXT)?.toString()
            if (!text.isNullOrBlank()) addMessage(chat, sbn.postTime, null, text, false)
        }
        chat.unread += added
        chat.updated = System.currentTimeMillis()

        if (replyAction != null) chat.reply = replyAction
        (n.actions ?: emptyArray()).firstOrNull {
            it.semanticAction == Notification.Action.SEMANTIC_ACTION_MARK_AS_READ
        }?.let { chat.markRead = it }
        while (chats.size > MAX_CHATS) chats.remove(chats.keys.first())
        save()
    }

    /** The phone owner's name as WhatsApp puts it on their own messages. */
    private fun selfName(ex: Bundle): String? {
        @Suppress("DEPRECATION")
        val user = ex.getParcelable<android.app.Person>(Notification.EXTRA_MESSAGING_PERSON)
        @Suppress("DEPRECATION")
        return (user?.name ?: ex.getCharSequence(Notification.EXTRA_SELF_DISPLAY_NAME))?.toString()
    }

    /**
     * Chat name. Groups: the conversation title. One-to-one: the other person
     * (WhatsApp puts the owner's own name in the title after a reply).
     */
    private fun title(ex: Bundle, messages: Array<Parcelable>?, self: String?, group: Boolean): String? {
        if (group) ex.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.let { return cleanTitle(it.toString()) }
        messages?.reversed()?.forEach { p ->
            val sender = senderOf(p as? Bundle ?: return@forEach)
            if (sender != null && sender != self) return cleanTitle(sender)
        }
        val t = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.let(::cleanTitle)
        return if (t != null && t != self) t else null
    }

    private fun senderOf(b: Bundle): String? {
        @Suppress("DEPRECATION")
        val person = b.getParcelable<android.app.Person>("sender_person")
        return (person?.name ?: b.getCharSequence("sender"))?.toString()
    }

    /** WhatsApp titles like "Ana (2 mensagens)"; keep the name. */
    private fun cleanTitle(t: String) = t.replace(Regex("""\s*\(\d+ \S+\)$"""), "")

    private fun mergeMessages(chat: Chat, arr: Array<Parcelable>, self: String?): Int {
        var added = 0
        for (p in arr) {
            val b = p as? Bundle ?: continue
            val text = b.getCharSequence("text")?.toString() ?: continue
            val sender = senderOf(b)
            val me = sender == null || sender == self
            if (addMessage(chat, b.getLong("time"), if (me) null else sender, text, me)) added++
        }
        return added
    }

    private fun addMessage(chat: Chat, ts: Long, sender: String?, text: String, me: Boolean): Boolean {
        val dup = chat.messages.firstOrNull {
            it.optString("text") == text && (it.optLong("ts") == ts ||
                (me && it.optBoolean("me") && Math.abs(it.optLong("ts") - ts) < 5 * 60_000))
        }
        if (dup != null) {
            if (me) dup.put("ts", ts) // keep WhatsApp's time for our own reply
            return false
        }
        chat.messages += JSONObject()
            .put("ts", ts).put("sender", sender ?: "").put("text", text.take(2000)).put("me", me)
        chat.messages.sortBy { it.optLong("ts") }
        while (chat.messages.size > MAX_MESSAGES) chat.messages.removeAt(0)
        return !me
    }

    // ------------------------------------------------------------ to the band

    /** For the settings screen: (chats, chats that can be answered now). */
    @Synchronized
    fun counts(): Pair<Int, Int> = chats.size to chats.values.count { it.reply != null }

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
