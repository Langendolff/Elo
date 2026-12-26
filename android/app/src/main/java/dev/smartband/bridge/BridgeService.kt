package dev.smartband.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

/** Foreground service that keeps the loopback HTTP bridge alive in the background. */
class BridgeService : Service() {

    private lateinit var player: PlayerLink
    private lateinit var lyrics: Lyrics
    private lateinit var claude: ClaudeFeed
    private lateinit var osm: OsmAndLink
    private var server: HttpServer? = null
    private var lanServer: HttpServer? = null

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Bridge", NotificationManager.IMPORTANCE_LOW)
        )
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Elo: pulseira conectada ao celular")
            .setContentText("127.0.0.1:$PORT")
            .setOngoing(true)
            .build()
        startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)

        player = PlayerLink(this).also { it.connect(); link = it }
        lyrics = Lyrics(this)
        claude = ClaudeFeed(this).also { feed = it }
        Messages.init(this)
        Orders.init(this)
        Inbox.init(this)
        osm = OsmAndLink(this).also { rumo = it }
        server = HttpServer("127.0.0.1", PORT, ::route).also { it.start() }
        // Reachable from the local network (the PC), token-protected, Claude endpoints only.
        lanServer = HttpServer("0.0.0.0", ClaudeFeed.LAN_PORT, ::routeLan).also { it.start() }
        running = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        player.connect() // reconnect if the player was restarted
        return START_STICKY
    }

    override fun onDestroy() {
        server?.stop()
        lanServer?.stop()
        player.disconnect()
        Palco.stop(this)
        feed = null
        link = null
        rumo = null
        running = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    /** Requests from the PC. Only Claude endpoints, and only with the right token. */
    private fun routeLan(req: HttpRequest): HttpResponse {
        if (req.headers["x-pulso-token"] != claude.token) return HttpResponse.error(401, "bad token")
        val id = req.query["id"]?.toLongOrNull() ?: -1
        return when {
            req.path == "/claude/ping" -> HttpResponse.json("""{"ok":true}""")
            req.path == "/claude/answer" -> HttpResponse.json(claude.askState(id).toString())
            req.method != "POST" -> HttpResponse.error(400, "POST expected")
            req.path == "/claude/ask" ->
                HttpResponse.json(claude.createAsk(org.json.JSONObject(req.bodyText)).toString())
            req.path == "/claude/cancel" -> { claude.cancelAsk(id); HttpResponse.json("""{"ok":true}""") }
            req.path == "/claude/event" ->
                HttpResponse.json(claude.addEvent(org.json.JSONObject(req.bodyText)).toString())
            req.path == "/claude/usage" -> {
                claude.setUsage(org.json.JSONObject(req.bodyText)); HttpResponse.json("""{"ok":true}""")
            }
            else -> HttpResponse.error(404, "unknown path ${req.path}")
        }
    }

    /** Requests from the band (through the Zepp side service), loopback only. */
    private fun route(req: HttpRequest): HttpResponse {
        val path = req.path
        val q = req.query
        if (path.startsWith("/claude/")) return routeClaude(path, q)
        // /msg/ since Telegram; /wa/ kept for band apps installed before.
        if (path.startsWith("/msg/")) return routeMessages(path.removePrefix("/msg"), q)
        if (path.startsWith("/wa/")) return routeMessages(path.removePrefix("/wa"), q)
        if (path.startsWith("/orders/")) return routeOrders(path, q)
        if (path == "/app-icon") {
            val size = (q["size"]?.toIntOrNull() ?: 192).coerceIn(16, 512)
            return AppIcons.png(this, q["app"] ?: "", size)
                ?.let { HttpResponse(200, "image/png", it) } ?: HttpResponse.error(404, "app não instalado")
        }
        if (path.startsWith("/inbox/")) return routeInbox(path, q)
        if (path == "/palco/status") return HttpResponse.json(Palco.status(this).toString())
        if (path == "/palco/press") return HttpResponse.json(Palco.press(this, q["key"] ?: "").toString())
        if (path.startsWith("/nav/")) return HttpResponse.json(routeNav(path, q).toString())
        if (path.startsWith("/reels/")) {
            return HttpResponse.json(VideoRemoteService.handle(path.removePrefix("/reels/"), q).toString())
        }
        // Lazily retry the browse connection on every request if it dropped.
        if (player.browseState != "connected" && player.browseState != "connecting") player.connect()
        return when {
            path == "/health" -> HttpResponse.json(player.health().toString())
            path == "/status" -> HttpResponse.json(player.status().toString())
            path == "/players" -> HttpResponse.json(org.json.JSONObject()
                .put("preferred", player.preferred)
                .put("players", org.json.JSONArray(player.players().map { (pkg, name) ->
                    org.json.JSONObject().put("id", pkg).put("name", name) }))
                .toString())
            path == "/player/set" -> {
                player.preferred = q["id"]?.takeIf { it.isNotEmpty() } ?: PlayerLink.AUTO
                HttpResponse.json("""{"ok":true}""")
            }
            path.startsWith("/control/") ->
                HttpResponse.json(player.control(path.removePrefix("/control/"), q).toString())
            path == "/browse" -> HttpResponse.json(
                player.browse(
                    q["id"]?.takeIf { it.isNotEmpty() },
                    q["offset"]?.toIntOrNull() ?: 0,
                    (q["limit"]?.toIntOrNull() ?: 20).coerceIn(1, 50),
                ).toString()
            )
            path == "/lyrics" -> {
                val t = player.currentTrack() ?: return HttpResponse.error(404, "nothing playing")
                val res = lyrics.find(t.title, t.artist, t.album, t.durationMs).toJson()
                HttpResponse.json(res.put("title", t.title).put("artist", t.artist ?: "").toString())
            }
            path == "/lyrics/clear" -> { lyrics.clearCache(); HttpResponse.json("""{"ok":true}""") }
            path == "/art.tga" -> {
                // Device-format cover for the band, base64 inside JSON so it survives the
                // side service's text-only fetch and the band's JSON messaging.
                val size = (q["size"]?.toIntOrNull() ?: 80).coerceIn(16, 160)
                val bmp = player.artBitmap() ?: return HttpResponse.error(404, "no artwork")
                val tga = ZeppTga.encodeSquare(bmp, size)
                HttpResponse.json(org.json.JSONObject()
                    .put("size", size)
                    .put("data", android.util.Base64.encodeToString(tga, android.util.Base64.NO_WRAP))
                    .toString())
            }
            path == "/art" -> png(player.art(q["size"]?.toIntOrNull() ?: 120))
            path == "/icon" -> png(player.icon(q["id"] ?: "", q["size"]?.toIntOrNull() ?: 64))
            else -> HttpResponse.error(404, "unknown path $path")
        }
    }

    private fun routeClaude(path: String, q: Map<String, String>): HttpResponse = when (path) {
        "/claude/events" -> HttpResponse.json(
            claude.listEvents(
                (q["limit"]?.toIntOrNull() ?: 15).coerceIn(1, 30),
                (q["text"]?.toIntOrNull() ?: 90).coerceIn(0, 4000),
            ).toString()
        )
        "/claude/event" -> claude.event(q["id"]?.toLongOrNull() ?: -1)
            ?.let { HttpResponse.json(it.toString()) } ?: HttpResponse.error(404, "no such event")
        "/claude/usage" -> HttpResponse.json(claude.usageJson().toString())
        "/claude/clear" -> { claude.clear(); HttpResponse.json("""{"ok":true}""") }
        "/claude/pending" -> HttpResponse.json(claude.pendingJson().toString())
        "/claude/reply" -> {
            val ok = claude.reply(q["id"]?.toLongOrNull() ?: -1, q["value"] ?: "")
            if (ok) HttpResponse.json("""{"ok":true}""") else HttpResponse.error(409, "pergunta expirou")
        }
        "/claude/remote" -> {
            claude.setRemote(q["on"] == "1"); HttpResponse.json(claude.pendingJson().toString())
        }
        else -> HttpResponse.error(404, "unknown path $path")
    }

    private fun routeMessages(path: String, q: Map<String, String>): HttpResponse {
        val key = q["key"] ?: ""
        return when (path) {
            "/chats" -> HttpResponse.json(Messages.chatsJson().toString())
            "/chat" -> Messages.chatJson(key, (q["limit"]?.toIntOrNull() ?: 20).coerceIn(1, 40))
                ?.let { HttpResponse.json(it.toString()) } ?: HttpResponse.error(404, "conversa não encontrada")
            "/reply" -> {
                val text = q["text"]?.trim().orEmpty()
                if (text.isEmpty()) HttpResponse.error(400, "texto vazio")
                else HttpResponse.json(Messages.reply(key, text).toString())
            }
            "/read" -> HttpResponse.json(Messages.markRead(key).toString())
            "/dismiss" -> HttpResponse.json(Messages.dismiss(key).toString())
            "/replies" -> HttpResponse.json(Messages.repliesJson(this).toString())
            "/clear" -> { Messages.clear(); HttpResponse.json("""{"ok":true}""") }
            else -> HttpResponse.error(404, "unknown path $path")
        }
    }

    private fun routeOrders(path: String, q: Map<String, String>): HttpResponse {
        val key = q["key"] ?: ""
        return when (path) {
            "/orders/list" -> HttpResponse.json(Orders.listJson().toString())
            "/orders/order" -> Orders.orderJson(key)
                ?.let { HttpResponse.json(it.toString()) }
                ?: HttpResponse.error(404, "pedido não encontrado").also { android.util.Log.w("BandBridge", "order not found: [$key]") }
            "/orders/hide" -> HttpResponse.json(Orders.hide(key).toString())
            else -> HttpResponse.error(404, "unknown path $path")
        }
    }

    private fun routeInbox(path: String, q: Map<String, String>): HttpResponse {
        val id = q["id"] ?: ""
        return when (path) {
            "/inbox/list" -> HttpResponse.json(Inbox.listJson().toString())
            "/inbox/open" -> Inbox.openJson(id)
                ?.let { HttpResponse.json(it.toString()) } ?: HttpResponse.error(404, "aviso não encontrado")
            "/inbox/hide" -> { Inbox.remove(id); HttpResponse.json("""{"ok":true}""") }
            "/inbox/clear" -> { Inbox.clear(); HttpResponse.json("""{"ok":true}""") }
            else -> HttpResponse.error(404, "unknown path $path")
        }
    }

    private fun routeNav(path: String, q: Map<String, String>): org.json.JSONObject {
        val lat = q["lat"]?.toDoubleOrNull()
        val lon = q["lon"]?.toDoubleOrNull()
        return when (path) {
            "/nav/status" -> osm.status()
            "/nav/places" -> osm.placesJson()
            "/nav/search" -> q["q"]?.trim()?.takeIf { it.isNotEmpty() }?.let(osm::search)
                ?: org.json.JSONObject().put("error", "busca vazia")
            "/nav/go" -> if (lat == null || lon == null) org.json.JSONObject().put("error", "destino inválido")
                else osm.go(lat, lon, q["name"] ?: "Destino", q["mode"])
            "/nav/prefs" -> osm.setPrefs(q["mode"], q["vibe"])
            "/nav/stop" -> osm.stop()
            else -> org.json.JSONObject().put("error", "unknown path $path")
        }
    }

    private fun png(bytes: ByteArray?) =
        if (bytes == null) HttpResponse.error(404, "no artwork")
        else HttpResponse(200, "image/png", bytes)

    companion object {
        const val PORT = 8765
        private const val CHANNEL = "bridge"
        @Volatile var running = false
        /** For the settings screen (shows the token and LAN address). */
        @Volatile var feed: ClaudeFeed? = null
        /** For the settings screen (music connection state). */
        @Volatile var link: PlayerLink? = null
        /** For the settings screen (Rumo saved places). */
        @Volatile var rumo: OsmAndLink? = null
    }
}
