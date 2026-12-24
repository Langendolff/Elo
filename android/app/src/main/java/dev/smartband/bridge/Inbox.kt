package dev.smartband.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * The "Avisos" band app: one list of what arrived through Elo (new messages for
 * Recado, order changes for Pedido, Claude Code events), each opening the band
 * app that shows it in full. The band's own notification list only offers
 * "delete", and Zepp OS 1.0 does not let apps add actions to it.
 *
 * Relay: for the apps picked here, Elo posts its own short notice for every new
 * message or order, so the user can turn those apps off in Zepp and keep only
 * Elo's notices (one source of vibration, standard wording, opened from Avisos).
 */
object Inbox {
    private const val TAG = "BandBridge"
    private const val MAX_ITEMS = 40
    /** Read items older than this leave the list. */
    private const val KEEP_READ_MS = 24 * 3600_000L
    private const val KEEP_MS = 3 * 24 * 3600_000L
    private const val CHANNEL = "relay"
    private const val PREF_RELAY = "inbox_relay"

    /** [src] says which band app opens it: recado, pedido or claude. */
    private class Item(val id: String) {
        var src = ""
        var app = "" // the source app id (wa, ifood, ...), for the badge
        var title = ""
        var text = ""
        var count = 0
        var ts = 0L
        var read = false
        var open = "" // page of the band app; "" = its first page
        var param: JSONObject? = null
    }

    private val items = LinkedHashMap<String, Item>() // oldest first
    private var store: File? = null
    private var appContext: Context? = null

    @Synchronized
    fun init(context: Context) {
        if (appContext != null) return
        appContext = context.applicationContext
        store = File(context.filesDir, "inbox.json")
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Avisos repassados", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Mensagens e pedidos avisados pelo Elo, para a pulseira vibrar"
            }
        )
        load()
    }

    // ------------------------------------------------------------ relay settings

    private fun prefs() = appContext?.getSharedPreferences("pulso", Context.MODE_PRIVATE)

    private fun relayed(): Set<String> = prefs()?.getStringSet(PREF_RELAY, emptySet()) ?: emptySet()

    /** Elo posts its own notice for [appId] (a Messages or Orders app id). */
    fun isRelayed(appId: String) = appId in relayed()

    @Synchronized
    fun setRelayed(context: Context, appId: String, on: Boolean) {
        init(context)
        val set = relayed().toMutableSet()
        if (on) set += appId else set -= appId
        prefs()?.edit()?.putStringSet(PREF_RELAY, set)?.apply()
    }

    fun relayCount() = relayed().size

    // ------------------------------------------------------------ from Messages, Orders, ClaudeFeed

    /**
     * Adds or refreshes an item (one per chat, order or event) and moves it to
     * the top, unread. [added]: how many new things it carries (messages).
     */
    @Synchronized
    fun put(
        context: Context, id: String, src: String, app: String, title: String, text: String,
        open: String = "", param: JSONObject? = null, added: Int = 1,
    ) {
        init(context)
        val it = items.remove(id) ?: Item(id)
        items[id] = it
        it.src = src; it.app = app
        it.title = title.take(80); it.text = text.take(300)
        it.count = (if (it.read) 0 else it.count) + added.coerceAtLeast(1)
        it.read = false
        it.ts = System.currentTimeMillis()
        it.open = open; it.param = param
        prune()
        save()
    }

    /** Seen in its band app (or opened from Avisos): read, and its relayed notice goes away. */
    @Synchronized
    fun markRead(id: String) {
        val it = items[id] ?: return
        cancelRelay(id)
        if (it.read) return
        it.read = true
        it.count = 0
        save()
    }

    @Synchronized
    fun remove(id: String) {
        cancelRelay(id)
        if (items.remove(id) != null) save()
    }

    @Synchronized
    fun clear() {
        items.keys.forEach(::cancelRelay)
        items.clear()
        save()
    }

    /**
     * Elo's own notice, which Zepp forwards to the band. Cancelled first: Zepp
     * does not forward a notification that is only updated in place.
     */
    fun relay(id: String, title: String, text: String) {
        val ctx = appContext ?: return
        try {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            val n = Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(title.take(120))
                .setContentText(text.take(200))
                .setStyle(Notification.BigTextStyle().bigText(text.take(600)))
                .setAutoCancel(true)
                .build()
            nm.cancel(id, 0)
            nm.notify(id, 0, n)
        } catch (e: Exception) {
            Log.w(TAG, "relay notice failed: $e")
        }
    }

    private fun cancelRelay(id: String) {
        appContext?.getSystemService(NotificationManager::class.java)?.cancel(id, 0)
    }

    private fun prune() {
        val now = System.currentTimeMillis()
        items.values.removeAll { (it.read && now - it.ts > KEEP_READ_MS) || now - it.ts > KEEP_MS }
        while (items.size > MAX_ITEMS) items.remove(items.keys.first())
    }

    // ------------------------------------------------------------ to the band

    @Synchronized
    fun unread() = items.values.count { !it.read }

    @Synchronized
    fun listJson(): JSONObject {
        prune()
        val arr = JSONArray()
        for (it in items.values.reversed()) arr.put(JSONObject()
            .put("id", it.id).put("src", it.src).put("app", it.app)
            .put("title", it.title).put("text", it.text.take(120))
            .put("count", it.count).put("read", it.read).put("ts", it.ts))
        return JSONObject().put("now", System.currentTimeMillis()).put("items", arr)
    }

    /** Where the band should go for [id]; marks it read. */
    @Synchronized
    fun openJson(id: String): JSONObject? {
        val it = items[id] ?: return null
        markRead(id)
        val launch = JSONObject()
        if (it.open.isNotEmpty()) launch.put("open", it.open).put("param", it.param ?: JSONObject())
        return JSONObject().put("src", it.src).put("launch", launch)
    }

    // ------------------------------------------------------------ persistence

    private fun save() {
        val f = store ?: return
        try {
            val arr = JSONArray()
            for (it in items.values) arr.put(JSONObject()
                .put("id", it.id).put("src", it.src).put("app", it.app)
                .put("title", it.title).put("text", it.text).put("count", it.count)
                .put("ts", it.ts).put("read", it.read).put("open", it.open)
                .put("param", it.param ?: JSONObject.NULL))
            f.writeText(JSONObject().put("items", arr).toString())
        } catch (e: Exception) {
            Log.w(TAG, "cannot save inbox: $e")
        }
    }

    private fun load() {
        val f = store ?: return
        try {
            if (!f.exists()) return
            val arr = JSONObject(f.readText()).optJSONArray("items") ?: return
            for (i in 0 until arr.length()) {
                val j = arr.getJSONObject(i)
                val it = Item(j.getString("id"))
                it.src = j.optString("src"); it.app = j.optString("app")
                it.title = j.optString("title"); it.text = j.optString("text")
                it.count = j.optInt("count"); it.ts = j.optLong("ts"); it.read = j.optBoolean("read")
                it.open = j.optString("open"); it.param = j.optJSONObject("param")
                items[it.id] = it
            }
        } catch (e: Exception) {
            Log.w(TAG, "cannot load inbox: $e")
        }
    }
}
