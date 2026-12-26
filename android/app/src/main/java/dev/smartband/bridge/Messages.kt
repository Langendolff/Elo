package dev.smartband.bridge

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Parcelable
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Conversations of messaging apps (WhatsApp, Telegram, Instagram, Discord) as seen through their
 * notifications (no unofficial clients, so no ban risk). Every supported app
 * posts Android's standard MessagingStyle notification with an inline reply
 * action, so one reader serves them all. Replies go through the notification's
 * own "Responder" action. Only chats that notified since the listener started
 * are known, and a chat can be answered while the app keeps its reply action.
 *
 * Data stays on the phone and is served to the band over the loopback server
 * only, never on the LAN port.
 */
object Messages {
    private const val TAG = "BandBridge"
    private const val MAX_CHATS = 30
    private const val MAX_MESSAGES = 40

    /**
     * A supported messaging app. [id] goes to the band and prefixes chat keys.
     * [chatsOnly]: the app also posts non-chat notifications with a reply box
     * (Instagram comments, Discord mentions in feeds), so only MessagingStyle
     * notifications count as conversations.
     */
    class App(val id: String, val label: String, val packages: Set<String>, val chatsOnly: Boolean = false)

    val APPS = listOf(
        App("wa", "WhatsApp", setOf("com.whatsapp", "com.whatsapp.w4b")),
        App("tg", "Telegram", setOf("org.telegram.messenger", "org.telegram.messenger.web")),
        App("ig", "Instagram", setOf("com.instagram.android"), chatsOnly = true),
        App("dc", "Discord", setOf("com.discord"), chatsOnly = true),
    )
    private fun appOf(pkg: String) = APPS.firstOrNull { pkg in it.packages }

    private class Chat(val key: String) {
        var title = ""
        var group = false
        var app = "wa"
        var pkg = "com.whatsapp"
        val messages = ArrayList<JSONObject>() // oldest first: {ts, sender, text, me}
        var unread = 0
        var updated = 0L
        var reply: Notification.Action? = null
        var markRead: Notification.Action? = null
        /** The app's notification for this chat, to dismiss it (not kept). */
        var notifKey: String? = null
        /** Read on the phone or dismissed on the band: off the band's list until a new message. */
        var dismissed = false
    }

    private val chats = LinkedHashMap<String, Chat>()
    private var store: File? = null
    private var appContext: Context? = null
    private const val PREF_OFF = "msg_apps_off"

    val DEFAULT_REPLIES = listOf(
        "Ok", "Sim", "Não", "Já respondo", "Estou dirigindo, falo depois",
        "Te ligo depois", "Chegando", "Obrigado!", "Pode ser", "Em reunião",
    )

    @Synchronized
    fun init(context: Context) {
        if (appContext != null) return
        appContext = context.applicationContext
        store = File(context.filesDir, "messages.json")
        load()
    }

    // ------------------------------------------------------------ which apps are on

    private fun offApps(): Set<String> = appContext
        ?.getSharedPreferences("pulso", Context.MODE_PRIVATE)
        ?.getStringSet(PREF_OFF, emptySet()) ?: emptySet()

    fun isOn(appId: String) = appId !in offApps()

    /** Turns an app on or off. Off hides its chats on the band and stops reading it. */
    @Synchronized
    fun setOn(context: Context, appId: String, on: Boolean) {
        init(context)
        val off = offApps().toMutableSet()
        if (on) off -= appId else off += appId
        context.getSharedPreferences("pulso", Context.MODE_PRIVATE).edit().putStringSet(PREF_OFF, off).apply()
    }

    private fun visible(): List<Chat> {
        val off = offApps()
        return chats.values.filter { it.app !in off }
    }

    // ------------------------------------------------------------ from the listener

    /** [quiet]: replayed from the shade when the listener connects; no relayed notice. */
    @Synchronized
    fun onPosted(context: Context, sbn: StatusBarNotification, quiet: Boolean = false) {
        val app = appOf(sbn.packageName) ?: return
        init(context)
        if (!isOn(app.id)) return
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
        if (messages == null && app.chatsOnly) return // a like, comment or mention

        val self = selfName(ex)
        val group = ex.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION,
            ex.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) != null)
        // Same contact on two apps = two chats, so the key carries the app.
        val id = n.shortcutId ?: sbn.tag ?: sbn.id.toString()
        val key = app.id + ":" + id
        val chat = chats.remove(key) ?: Chat(key)
        chats[key] = chat // move to the end = most recent
        chat.group = group
        chat.app = app.id
        chat.pkg = sbn.packageName
        title(ex, messages, self, group)?.let { chat.title = it }
        if (chat.title.isEmpty()) chat.title = "Conversa"

        var added = if (messages != null) mergeMessages(chat, messages, self) else 0
        if (messages == null && chat.messages.isEmpty()) {
            val text = ex.getCharSequence(Notification.EXTRA_TEXT)?.toString()
            if (!text.isNullOrBlank() && addMessage(chat, sbn.postTime, null, text, false)) added = 1
        }
        chat.unread += added
        chat.updated = System.currentTimeMillis()
        chat.notifKey = sbn.key
        if (added > 0) chat.dismissed = false

        if (replyAction != null) chat.reply = replyAction
        (n.actions ?: emptyArray()).firstOrNull {
            it.semanticAction == Notification.Action.SEMANTIC_ACTION_MARK_AS_READ
        }?.let { chat.markRead = it }
        while (chats.size > MAX_CHATS) chats.remove(chats.keys.first())
        save()
        if (added > 0) toInbox(context, chat, app, added, quiet)
    }

    /**
     * The app took its notification away. When that is because the chat was
     * seen (opened on the phone, the notification tapped or swiped away), the
     * chat leaves the band's list and its notice leaves Avisos.
     */
    @Synchronized
    fun onRemoved(context: Context, sbn: StatusBarNotification, reason: Int) {
        val app = appOf(sbn.packageName) ?: return
        if (sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        if (reason !in SEEN_REASONS) return
        init(context)
        val n = sbn.notification
        val chat = chats[app.id + ":" + (n.shortcutId ?: sbn.tag ?: sbn.id.toString())] ?: return
        dismissLocal(chat)
    }

    /**
     * When the listener (re)connects: chats whose notification is gone were seen
     * while Elo was not listening, so they leave the band's list too.
     */
    @Synchronized
    fun onListenerConnected(context: Context, active: Array<StatusBarNotification>) {
        init(context)
        val open = HashSet<String>()
        for (sbn in active) {
            val app = appOf(sbn.packageName) ?: continue
            val n = sbn.notification
            if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) continue
            open += app.id + ":" + (n.shortcutId ?: sbn.tag ?: sbn.id.toString())
        }
        chats.values.filter { !it.dismissed && it.key !in open }.forEach(::dismissLocal)
    }

    private val SEEN_REASONS = setOf(
        NotificationListenerService.REASON_CLICK,
        NotificationListenerService.REASON_CANCEL,
        NotificationListenerService.REASON_CANCEL_ALL,
        NotificationListenerService.REASON_APP_CANCEL,
        NotificationListenerService.REASON_APP_CANCEL_ALL,
        NotificationListenerService.REASON_LISTENER_CANCEL,
        NotificationListenerService.REASON_LISTENER_CANCEL_ALL,
        NotificationListenerService.REASON_GROUP_SUMMARY_CANCELED,
    )

    private fun dismissLocal(chat: Chat) {
        chat.dismissed = true
        chat.unread = 0
        chat.notifKey = null
        Inbox.remove("recado:" + chat.key)
        save()
    }

    /**
     * From the band: marks the chat read in its app when the notification offers
     * that, takes the notification off the phone, and the chat off the band's list.
     */
    fun dismiss(key: String): JSONObject {
        val (chat, ctx) = synchronized(this) { chats[key] to appContext }
        if (chat == null || ctx == null) return JSONObject().put("ok", false).put("error", "conversa não encontrada")
        chat.markRead?.let {
            try {
                it.actionIntent.send(ctx, 0, Intent())
            } catch (e: Exception) {
                Log.w(TAG, "mark as read failed: $e")
            }
        }
        chat.notifKey?.let { MediaNotificationListener.dismiss(it) }
        synchronized(this) {
            chat.markRead = null
            dismissLocal(chat)
        }
        return JSONObject().put("ok", true)
    }

    /** One "Avisos" item per chat, opening it in Recado; Elo's own notice if the app is relayed. */
    private fun toInbox(context: Context, chat: Chat, app: App, added: Int, quiet: Boolean) {
        val last = chat.messages.lastOrNull { !it.optBoolean("me") } ?: return
        val sender = last.optString("sender")
        val text = (if (chat.group && sender.isNotEmpty()) "$sender: " else "") + last.optString("text")
        val id = "recado:" + chat.key
        Inbox.put(context, id, "recado", app.id, chat.title, text,
            "pages/chat", JSONObject().put("key", chat.key).put("title", chat.title), added)
        if (!quiet && Inbox.isRelayed(app.id)) Inbox.relay(id, "${app.label} · ${chat.title}", text)
    }

    /** The phone owner's name as the app puts it on their own messages. */
    private fun selfName(ex: Bundle): String? {
        @Suppress("DEPRECATION")
        val user = ex.getParcelable<android.app.Person>(Notification.EXTRA_MESSAGING_PERSON)
        @Suppress("DEPRECATION")
        return (user?.name ?: ex.getCharSequence(Notification.EXTRA_SELF_DISPLAY_NAME))?.toString()
    }

    /**
     * Chat name. Groups: the conversation title. One-to-one: the other person
     * (the app may put the owner's own name in the title after a reply).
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

    /** Titles like "Ana (2 mensagens)"; keep the name. */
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
            if (me) dup.put("ts", ts) // keep the app's time for our own reply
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
    fun counts(): Pair<Int, Int> = visible().let { v -> v.size to v.count { it.reply != null } }

    @Synchronized
    fun chatsJson(): JSONObject {
        val arr = JSONArray()
        for (c in visible().reversed()) {
            if (c.dismissed) continue
            val last = c.messages.lastOrNull()
            arr.put(JSONObject()
                .put("key", c.key)
                .put("app", c.app)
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
        val c = chats[key]?.takeIf { isOn(it.app) } ?: return null
        c.unread = 0
        save()
        Inbox.markRead("recado:" + key)
        val msgs = JSONArray()
        for (m in c.messages.takeLast(limit)) msgs.put(m)
        return JSONObject()
            .put("now", System.currentTimeMillis())
            .put("key", c.key).put("app", c.app).put("title", c.title).put("group", c.group)
            .put("canReply", c.reply != null)
            .put("canMarkRead", c.markRead != null)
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
                Inbox.markRead("recado:" + key)
                save()
            }
            JSONObject().put("ok", true)
        } catch (e: PendingIntent.CanceledException) {
            synchronized(this) { chats[key]?.reply = null }
            JSONObject().put("ok", false).put("error", "A notificação expirou. Espere uma nova mensagem.")
        } catch (e: Exception) {
            Log.w(TAG, "message reply failed: $e")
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
                .put("key", c.key).put("title", c.title).put("group", c.group)
                .put("app", c.app).put("pkg", c.pkg)
                .put("unread", c.unread).put("updated", c.updated).put("dismissed", c.dismissed)
                .put("messages", JSONArray(c.messages)))
            f.writeText(JSONObject().put("chats", arr).toString())
        } catch (e: Exception) {
            Log.w(TAG, "cannot save messages: $e")
        }
    }

    private fun load() {
        val f = store ?: return
        // Before Telegram the file was whatsapp.json, with keys without the app prefix.
        val old = File(f.parentFile, "whatsapp.json")
        val legacy = !f.exists() && old.exists()
        val src = if (legacy) old else f
        try {
            if (!src.exists()) return
            val arr = JSONObject(src.readText()).optJSONArray("chats") ?: return
            for (i in 0 until arr.length()) {
                val j = arr.getJSONObject(i)
                val c = Chat(if (legacy) "wa:" + j.getString("key") else j.getString("key"))
                c.title = j.optString("title"); c.group = j.optBoolean("group"); c.pkg = j.optString("pkg", c.pkg)
                c.app = j.optString("app", appOf(c.pkg)?.id ?: "wa")
                c.unread = j.optInt("unread"); c.updated = j.optLong("updated")
                c.dismissed = j.optBoolean("dismissed")
                val m = j.optJSONArray("messages") ?: JSONArray()
                for (k in 0 until m.length()) c.messages += m.getJSONObject(k)
                chats[c.key] = c
            }
        } catch (e: Exception) {
            Log.w(TAG, "cannot load messages: $e")
        }
        if (legacy) { save(); old.delete() }
    }
}
