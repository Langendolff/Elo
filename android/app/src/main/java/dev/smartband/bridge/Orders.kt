package dev.smartband.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.service.notification.StatusBarNotification
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.Normalizer

/**
 * Orders and rides in progress ("Pedido" band app), read from the notifications
 * of delivery, ride and shopping apps. While an order is open those apps keep
 * one notification and rewrite it ("Preparando", "Saiu para entrega", "Motorista
 * a 3 min"); Zepp does not forward those updates, so Elo posts its own short
 * notice on every change and the band vibrates.
 *
 * Promotions from the same apps are left out by their wording.
 */
object Orders {
    private const val TAG = "BandBridge"
    private const val MAX_ORDERS = 20
    private const val MAX_STEPS = 10
    /** Finished orders stay on the band this long after their last update. */
    private const val KEEP_DONE_MS = 6 * 3600_000L
    /** Open orders with no news for this long are dropped (a notification that never went away). */
    private const val KEEP_STALE_MS = 24 * 3600_000L
    private const val CHANNEL = "orders"
    private const val NOTIFY_BASE = 2000
    private const val PREF_OFF = "order_apps_off"
    private const val PREF_ALERT = "order_alert"

    /** A supported app. [id] goes to the band, which draws its badge. */
    class App(val id: String, val label: String, val kind: String, val packages: Set<String>)

    val APPS = listOf(
        App("ifood", "iFood", "Comida", setOf("br.com.brainweb.ifood")),
        App("rappi", "Rappi", "Comida", setOf("com.grability.rappi")),
        App("ueats", "Uber Eats", "Comida", setOf("com.ubercab.eats")),
        App("uber", "Uber", "Corrida", setOf("com.ubercab")),
        App("99", "99", "Corrida", setOf("com.taxis99")),
        App("indrive", "inDrive", "Corrida", setOf("sinet.startup.inDriver")),
        App("meli", "Mercado Livre", "Compras", setOf("com.mercadolibre")),
        App("shopee", "Shopee", "Compras", setOf("com.shopee.br")),
        App("amazon", "Amazon", "Compras", setOf("com.amazon.mShop.android.shopping")),
        App("ali", "AliExpress", "Compras", setOf("com.alibaba.aliexpresshd")),
    )
    private fun appOf(pkg: String) = APPS.firstOrNull { pkg in it.packages }

    // Matched on lower-case text without accents.
    private val ORDER_WORDS = Regex(
        """\b(pedido|entrega|entregue|entregador|motorista|corrida|viagem|chegando|chegou|caminho|""" +
            """saiu|preparando|preparo|confirmad|aceit|pacote|envio|enviado|despachado|rastre|""" +
            """retirada|coleta|coletado|chega|embarque|destino|transportadora|cancelad)""")
    private val PROMO_WORDS = Regex(
        """(cupom|desconto|%|\boff\b|promo|oferta|aproveite|so hoje|cashback|frete gratis|""" +
            """imperdive|liquida|black friday|ganhe|economize|confira)""")

    private class Order(val key: String) {
        var app = ""
        var title = ""
        var text = ""
        var progress = -1 // 0..100, -1 = none
        var active = true
        var created = 0L
        var updated = 0L
        val steps = ArrayList<JSONObject>() // oldest first: {ts, text}
    }

    private val orders = LinkedHashMap<String, Order>()
    private val hidden = HashSet<String>() // keys removed from the band until their notification goes away
    private var store: File? = null
    private var appContext: Context? = null

    @Synchronized
    fun init(context: Context) {
        if (appContext != null) return
        appContext = context.applicationContext
        store = File(context.filesDir, "orders.json")
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Pedidos", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Mudanças nos pedidos e corridas, para a pulseira vibrar"
            }
        )
        load()
    }

    // ------------------------------------------------------------ settings

    private fun prefs() = appContext?.getSharedPreferences("pulso", Context.MODE_PRIVATE)

    private fun offApps(): Set<String> = prefs()?.getStringSet(PREF_OFF, emptySet()) ?: emptySet()

    fun isOn(appId: String) = appId !in offApps()

    @Synchronized
    fun setOn(context: Context, appId: String, on: Boolean) {
        init(context)
        val off = offApps().toMutableSet()
        if (on) off -= appId else off += appId
        prefs()?.edit()?.putStringSet(PREF_OFF, off)?.apply()
    }

    /** Elo's own notice on every change, so the band vibrates. */
    var alert: Boolean
        get() = prefs()?.getBoolean(PREF_ALERT, true) ?: true
        set(v) { prefs()?.edit()?.putBoolean(PREF_ALERT, v)?.apply() }

    // ------------------------------------------------------------ from the listener

    /** Called once the listener connects: what is still in the shade is open, the rest finished. */
    @Synchronized
    fun onListenerConnected(context: Context, active: Array<StatusBarNotification>) {
        init(context)
        orders.values.forEach { it.active = false }
        active.forEach { onPosted(context, it, quiet = true) }
        save()
    }

    @Synchronized
    fun onPosted(context: Context, sbn: StatusBarNotification, quiet: Boolean = false) {
        val app = appOf(sbn.packageName) ?: return
        init(context)
        if (!isOn(app.id)) return
        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val ex = n.extras
        val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val text = (ex.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: ex.getCharSequence(Notification.EXTRA_TEXT)
            ?: n.tickerText)?.toString()?.trim().orEmpty()
        if (title.isEmpty() && text.isEmpty()) return

        val ongoing = n.flags and Notification.FLAG_ONGOING_EVENT != 0
        val max = ex.getInt(Notification.EXTRA_PROGRESS_MAX, 0)
        val indeterminate = ex.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE, false)
        val progress = if (max > 0 && !indeterminate)
            (ex.getInt(Notification.EXTRA_PROGRESS, 0) * 100 / max).coerceIn(0, 100) else -1
        val key = sbn.packageName + ":" + (sbn.tag ?: "") + ":" + sbn.id
        val known = orders.containsKey(key)

        val words = plain("$title $text")
        val tracker = ongoing || progress >= 0 || n.category == Notification.CATEGORY_PROGRESS ||
            n.category == Notification.CATEGORY_STATUS || n.category == Notification.CATEGORY_NAVIGATION
        if (!tracker && !known) {
            if (!ORDER_WORDS.containsMatchIn(words) || PROMO_WORDS.containsMatchIn(words)) return
        }
        if (key in hidden) return

        val o = orders.remove(key) ?: Order(key).also { it.created = System.currentTimeMillis() }
        orders[key] = o // move to the end = most recent
        o.app = app.id
        o.active = true
        val changed = o.title != title || o.text != text
        o.title = title
        o.text = text
        o.progress = progress
        if (changed) {
            o.updated = System.currentTimeMillis()
            val step = listOf(title, text).filter { it.isNotEmpty() }.joinToString(" · ").take(160)
            if (o.steps.lastOrNull()?.optString("text") != step) {
                o.steps += JSONObject().put("ts", o.updated).put("text", step)
                while (o.steps.size > MAX_STEPS) o.steps.removeAt(0)
            }
            // A plain new notification already reaches the band through Zepp; updates
            // of a notification and ongoing ones do not. A relayed app is off in Zepp,
            // so Elo announces its new orders too.
            val relayNew = !known && Inbox.isRelayed(app.id)
            if (!quiet && ((alert && (ongoing || known)) || relayNew)) notify(o, app)
            if (!quiet) Inbox.put(context, "pedido:$key", "pedido", app.id,
                "${app.label}: ${title.ifEmpty { text }}", if (title.isEmpty()) "" else text,
                "pages/order", JSONObject().put("key", key))
        }
        prune()
        save()
    }

    @Synchronized
    fun onRemoved(context: Context, sbn: StatusBarNotification) {
        if (appOf(sbn.packageName) == null) return
        init(context)
        val key = sbn.packageName + ":" + (sbn.tag ?: "") + ":" + sbn.id
        hidden -= key
        val o = orders[key] ?: return
        o.active = false
        o.updated = System.currentTimeMillis()
        cancelNotice(key)
        save()
    }

    private fun plain(s: String) =
        Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")

    private fun prune() {
        val now = System.currentTimeMillis()
        orders.values.removeAll {
            (!it.active && now - it.updated > KEEP_DONE_MS) || now - it.updated > KEEP_STALE_MS
        }
        while (orders.size > MAX_ORDERS) orders.remove(orders.keys.first())
    }

    private fun notify(o: Order, app: App) {
        val ctx = appContext ?: return
        try {
            val body = listOf(o.title, o.text).filter { it.isNotEmpty() }.joinToString("\n")
            val n = Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_more)
                .setContentTitle("${app.label}: ${o.title.ifEmpty { o.text }}".take(120))
                .setContentText(o.text.ifEmpty { o.title })
                .setStyle(Notification.BigTextStyle().bigText(body.take(600)))
                .setCategory(Notification.CATEGORY_STATUS)
                .setAutoCancel(true)
                .build()
            ctx.getSystemService(NotificationManager::class.java).notify(noticeId(o.key), n)
        } catch (e: Exception) {
            Log.w(TAG, "order notice failed: $e")
        }
    }

    private fun noticeId(key: String) = NOTIFY_BASE + Math.floorMod(key.hashCode(), 500)

    private fun cancelNotice(key: String) {
        appContext?.getSystemService(NotificationManager::class.java)?.cancel(noticeId(key))
    }

    // ------------------------------------------------------------ to the band

    private fun visible(): List<Order> {
        val off = offApps()
        return orders.values.filter { it.app !in off }
    }

    /** For the settings screen: (open, finished). */
    @Synchronized
    fun counts(): Pair<Int, Int> {
        prune()
        val v = visible()
        return v.count { it.active } to v.count { !it.active }
    }

    private fun label(appId: String) = APPS.firstOrNull { it.id == appId }?.label ?: appId

    @Synchronized
    fun listJson(): JSONObject {
        prune()
        val arr = JSONArray()
        // Open orders first, then finished; most recent first in each.
        val list = visible().reversed().sortedBy { if (it.active) 0 else 1 }
        for (o in list) arr.put(JSONObject()
            .put("key", o.key).put("app", o.app).put("label", label(o.app))
            .put("title", o.title.take(120)).put("text", o.text.take(160))
            .put("progress", o.progress).put("active", o.active).put("ts", o.updated))
        return JSONObject().put("now", System.currentTimeMillis()).put("orders", arr)
    }

    @Synchronized
    fun orderJson(key: String): JSONObject? {
        val o = orders[key]?.takeIf { isOn(it.app) } ?: return null
        Inbox.markRead("pedido:$key")
        return JSONObject()
            .put("now", System.currentTimeMillis())
            .put("key", o.key).put("app", o.app).put("label", label(o.app))
            .put("title", o.title).put("text", o.text.take(600))
            .put("progress", o.progress).put("active", o.active)
            .put("ts", o.updated).put("created", o.created)
            .put("steps", JSONArray(o.steps))
    }

    /** Removes an order from the band. An open one stays hidden until its notification goes away. */
    @Synchronized
    fun hide(key: String): JSONObject {
        val o = orders.remove(key) ?: return JSONObject().put("ok", false).put("error", "pedido não encontrado")
        if (o.active) hidden += key
        cancelNotice(key)
        Inbox.remove("pedido:$key")
        save()
        return JSONObject().put("ok", true)
    }

    @Synchronized
    fun clear() {
        orders.keys.forEach(::cancelNotice)
        orders.clear()
        save()
    }

    // ------------------------------------------------------------ persistence

    private fun save() {
        val f = store ?: return
        try {
            val arr = JSONArray()
            for (o in orders.values) arr.put(JSONObject()
                .put("key", o.key).put("app", o.app).put("title", o.title).put("text", o.text)
                .put("progress", o.progress).put("active", o.active)
                .put("created", o.created).put("updated", o.updated)
                .put("steps", JSONArray(o.steps)))
            f.writeText(JSONObject().put("orders", arr).toString())
        } catch (e: Exception) {
            Log.w(TAG, "cannot save orders: $e")
        }
    }

    private fun load() {
        val f = store ?: return
        try {
            if (!f.exists()) return
            val arr = JSONObject(f.readText()).optJSONArray("orders") ?: return
            for (i in 0 until arr.length()) {
                val j = arr.getJSONObject(i)
                val o = Order(j.getString("key"))
                o.app = j.optString("app"); o.title = j.optString("title"); o.text = j.optString("text")
                o.progress = j.optInt("progress", -1); o.active = j.optBoolean("active")
                o.created = j.optLong("created"); o.updated = j.optLong("updated")
                val s = j.optJSONArray("steps") ?: JSONArray()
                for (k in 0 until s.length()) o.steps += s.getJSONObject(k)
                orders[o.key] = o
            }
        } catch (e: Exception) {
            Log.w(TAG, "cannot load orders: $e")
        }
    }
}
