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
    private var server: HttpServer? = null

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Bridge", NotificationManager.IMPORTANCE_LOW)
        )
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Pulso: ponte ativa")
            .setContentText("127.0.0.1:$PORT")
            .setOngoing(true)
            .build()
        startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)

        player = PlayerLink(this).also { it.connect() }
        lyrics = Lyrics(this)
        server = HttpServer(PORT, ::route).also { it.start() }
        running = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        player.connect() // reconnect if the player was restarted
        return START_STICKY
    }

    override fun onDestroy() {
        server?.stop()
        player.disconnect()
        running = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun route(path: String, q: Map<String, String>): HttpResponse {
        // Lazily retry the browse connection on every request if it dropped.
        if (player.browseState != "connected" && player.browseState != "connecting") player.connect()
        return when {
            path == "/health" -> HttpResponse.json(player.health().toString())
            path == "/status" -> HttpResponse.json(player.status().toString())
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

    private fun png(bytes: ByteArray?) =
        if (bytes == null) HttpResponse.error(404, "no artwork")
        else HttpResponse(200, "image/png", bytes)

    companion object {
        const val PORT = 8765
        private const val CHANNEL = "bridge"
        @Volatile var running = false
    }
}
