package dev.smartband.bridge

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaDescription
import android.media.MediaMetadata
import android.media.browse.MediaBrowser
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Talks to any music player through the platform media APIs: controls the
 * active media session (needs notification access) and browses the player's
 * library when it offers a MediaBrowserService.
 * Every MediaBrowser/MediaController call runs on the main looper; HTTP threads
 * block on [onMain] until the result is ready.
 */
data class Track(val title: String, val artist: String?, val album: String?, val durationMs: Long)

class PlayerLink(private val context: Context) {

    private val main = Handler(Looper.getMainLooper())
    private var browser: MediaBrowser? = null
    private var browserController: MediaController? = null

    /** Last state of the browse connection, reported by /health. */
    @Volatile var browseState: String = "idle"
        private set

    /** Package the browse connection belongs to. */
    @Volatile var browsePackage: String? = null
        private set

    /** Descriptions seen while browsing, so /icon can serve their artwork. */
    private val seenItems = ConcurrentHashMap<String, MediaDescription>()

    private val prefs = context.getSharedPreferences("pulso", Context.MODE_PRIVATE)

    /** The phone's own music, for players that don't share their library. */
    private val local = LocalLibrary(context)

    /** Players that refused the browse connection (package -> when); not retried for a while. */
    private val refused = ConcurrentHashMap<String, Long>()

    private fun refusedRecently(pkg: String) =
        refused[pkg]?.let { System.currentTimeMillis() - it < REFUSED_RETRY_MS } == true

    /** True when [pkg] has a library the band can browse. */
    fun canBrowse(pkg: String) = browseService(pkg) != null && !refusedRecently(pkg)

    /** "auto" (follow whatever is playing) or a player package chosen in Elo. */
    var preferred: String
        get() = prefs.getString("player", AUTO) ?: AUTO
        set(v) {
            prefs.edit().putString("player", v).apply()
            connect()
        }

    // ---------------------------------------------------------------- connection

    /** (Re)connects the browse connection to the current player, if it supports browsing. */
    fun connect() = main.post {
        val target = browseTarget() ?: run {
            if (browser == null) browseState = "unsupported"
            return@post
        }
        if (target.packageName == browsePackage &&
            (browser?.isConnected == true || browseState == "connecting")) return@post
        browser?.disconnect()
        browserController = null
        childCache.clear()
        browsePackage = target.packageName
        browseState = "connecting"
        var b: MediaBrowser? = null
        b = MediaBrowser(
            context, target,
            object : MediaBrowser.ConnectionCallback() {
                override fun onConnected() {
                    val bb = b ?: return
                    if (browser !== bb) return
                    browseState = "connected"
                    browserController = MediaController(context, bb.sessionToken)
                    Log.i(TAG, "browse connected to ${target.packageName}, root=${bb.root}")
                }
                override fun onConnectionFailed() {
                    refused[target.packageName] = System.currentTimeMillis()
                    if (browser !== b) return
                    browseState = "refused"
                    Log.w(TAG, "browse connection refused by ${target.packageName}")
                }
                override fun onConnectionSuspended() {
                    if (browser !== b) return
                    browseState = "suspended"
                    browserController = null
                }
            },
            null,
        )
        browser = b
        b.connect()
    }

    fun disconnect() = main.post {
        browser?.disconnect()
        browser = null
        browserController = null
        browsePackage = null
        browseState = "idle"
    }

    private fun sessionOf(pkg: String): MediaController? = sessions().firstOrNull { it.packageName == pkg }

    private fun sessions(): List<MediaController> = try {
        context.getSystemService(MediaSessionManager::class.java)
            .getActiveSessions(ComponentName(context, MediaNotificationListener::class.java))
    } catch (e: SecurityException) {
        emptyList() // notification access not granted
    }

    /**
     * The player to control: the chosen one, or (auto) whichever is playing,
     * else the most recently active session, else the browse connection.
     */
    private fun controller(): MediaController? {
        val all = sessions()
        val pref = preferred
        if (pref != AUTO) {
            return all.firstOrNull { it.packageName == pref }
                ?: browserController?.takeIf { browsePackage == pref }
        }
        return all.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
            ?: all.firstOrNull()
            ?: browserController
    }

    /** MediaBrowserService of [pkg], if it has one. */
    private fun browseService(pkg: String): ComponentName? {
        val intent = android.content.Intent("android.media.browse.MediaBrowserService").setPackage(pkg)
        val info = context.packageManager.queryIntentServices(intent, 0).firstOrNull()?.serviceInfo
            ?: return null
        return ComponentName(info.packageName, info.name)
    }

    private fun browseTarget(): ComponentName? {
        val pref = preferred
        val candidates = listOfNotNull(
            if (pref != AUTO) pref else controller()?.packageName,
            browsePackage,
            PLAYER_PACKAGE,
        )
        return candidates.filterNot(::refusedRecently).firstNotNullOfOrNull { browseService(it) }
    }

    /** Players for Elo's picker: apps with a media session now or a browse service. */
    fun players(): List<Pair<String, String>> {
        val pm = context.packageManager
        val pkgs = LinkedHashSet<String>()
        onMain { sessions() }.forEach { pkgs += it.packageName }
        pm.queryIntentServices(android.content.Intent("android.media.browse.MediaBrowserService"), 0)
            .forEach { pkgs += it.serviceInfo.packageName }
        return pkgs.filter { it != context.packageName }.map { it to label(it) }.sortedBy { it.second.lowercase() }
    }

    fun label(pkg: String): String = try {
        val pm = context.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    } catch (e: Exception) {
        pkg
    }

    /** For Elo: (player name or null, state word). */
    fun summary(): Pair<String?, String> = onMain {
        val c = controller()
        (c?.packageName?.let(::label)) to (stateName(c?.playbackState?.state))
    }

    // ---------------------------------------------------------------- endpoints

    fun health(): JSONObject = onMain {
        JSONObject()
            .put("browse", browseState)
            .put("browsePackage", browsePackage ?: JSONObject.NULL)
            .put("root", browser?.takeIf { it.isConnected }?.root ?: JSONObject.NULL)
            .put("controller", when {
                browserController != null -> "browse"
                controller() != null -> "active-session"
                else -> "none"
            })
    }

    fun status(): JSONObject = onMain {
        val c = controller() ?: return@onMain JSONObject().put("error", "no-controller")
        val md = c.metadata
        val st = c.playbackState
        // Keep the browse connection on the player being controlled.
        if (c.packageName != browsePackage && canBrowse(c.packageName)) connect()
        JSONObject()
            .put("player", c.packageName)
            .put("playerName", label(c.packageName))
            .put("canBrowse", canBrowse(c.packageName))
            .put("state", stateName(st?.state))
            .put("position", st?.let { currentPosition(it) } ?: 0)
            .put("duration", md?.getLong(MediaMetadata.METADATA_KEY_DURATION) ?: 0)
            .put("canSeek", st != null && st.actions and PlaybackState.ACTION_SEEK_TO != 0L)
            .put("title", md?.getString(MediaMetadata.METADATA_KEY_TITLE) ?: JSONObject.NULL)
            .put("artist", md?.getString(MediaMetadata.METADATA_KEY_ARTIST) ?: JSONObject.NULL)
            .put("album", md?.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: JSONObject.NULL)
            .put("mediaId", md?.getString(MediaMetadata.METADATA_KEY_MEDIA_ID) ?: JSONObject.NULL)
            .put("hasArt", md?.let { artBitmap(it) != null || artUri(it) != null } ?: false)
            .put("volume", c.playbackInfo?.currentVolume ?: 0)
            .put("maxVolume", c.playbackInfo?.maxVolume ?: 0)
    }

    /** Title, artist, album and duration of the current track, or null. */
    fun currentTrack(): Track? = onMain {
        val md = controller()?.metadata ?: return@onMain null
        val title = md.getString(MediaMetadata.METADATA_KEY_TITLE) ?: return@onMain null
        Track(
            title,
            md.getString(MediaMetadata.METADATA_KEY_ARTIST),
            md.getString(MediaMetadata.METADATA_KEY_ALBUM),
            md.getLong(MediaMetadata.METADATA_KEY_DURATION),
        )
    }

    fun control(action: String, query: Map<String, String>): JSONObject = onMain {
        val localId = query["id"]?.takeIf { action == "playId" && it.startsWith("local:track:") }
        if (localId != null && controller() == null) {
            return@onMain local.play(localId, null, preferred.takeIf { it != AUTO }, ::sessionOf)
        }
        val c = controller() ?: return@onMain JSONObject().put("error", "no-controller")
        val t = c.transportControls
        when (action) {
            "play" -> t.play()
            "pause" -> t.pause()
            "toggle" -> if (c.playbackState?.state == PlaybackState.STATE_PLAYING) t.pause() else t.play()
            "next" -> t.skipToNext()
            "prev" -> t.skipToPrevious()
            "seek" -> t.seekTo(query["ms"]?.toLongOrNull() ?: return@onMain err("missing ms"))
            "playId" -> {
                val id = query["id"] ?: return@onMain err("missing id")
                if (id.startsWith("local:track:")) {
                    return@onMain local.play(id, c, preferred.takeIf { it != AUTO }, ::sessionOf)
                }
                t.playFromMediaId(id, null)
            }
            "search" -> t.playFromSearch(query["q"] ?: return@onMain err("missing q"), null)
            // Volume of the output the player uses (media volume for local playback); flags=0: no system UI.
            "volUp" -> c.adjustVolume(android.media.AudioManager.ADJUST_RAISE, 0)
            "volDown" -> c.adjustVolume(android.media.AudioManager.ADJUST_LOWER, 0)
            "vol" -> c.setVolumeTo(query["v"]?.toIntOrNull() ?: return@onMain err("missing v"), 0)
            else -> return@onMain err("unknown action $action")
        }
        JSONObject().put("ok", true)
            .put("volume", c.playbackInfo?.currentVolume ?: 0)
            .put("maxVolume", c.playbackInfo?.maxVolume ?: 0)
    }

    /** Full child lists, cached briefly so paging through them doesn't re-query the player. */
    private val childCache = ConcurrentHashMap<String, Pair<Long, JSONArray>>()

    /**
     * A slice of a browse node's children. Without [parentId]: the current
     * player's library (with the phone library as an extra entry), or the phone
     * library when the player doesn't share one. Waits up to 8 s for the player.
     */
    fun browse(parentId: String?, offset: Int, limit: Int): JSONObject {
        if (parentId != null && parentId.startsWith("local:")) {
            val all = local.children(parentId) ?: return err("Libere a biblioteca de músicas no Elo")
            return slice(parentId, all, offset, limit)
        }
        val current = onMain { controller()?.packageName }
        val playerRoot = onMain { browser?.takeIf { it.isConnected }?.root }
        if (parentId == null && (playerRoot == null || (current != null && !canBrowse(current)))) {
            return browse(LocalLibrary.ROOT, offset, limit)
        }
        val id = parentId ?: playerRoot!!
        val cached = childCache[id]?.takeIf { System.currentTimeMillis() - it.first < CACHE_MS }?.second
        var all = cached ?: loadChildren(id).let { res ->
            res.optJSONArray("items")?.also { childCache[id] = System.currentTimeMillis() to it }
                ?: return res
        }
        if (id == playerRoot) {
            all = JSONArray(all.toString()).put(JSONObject()
                .put("id", LocalLibrary.ROOT).put("title", "Biblioteca do celular")
                .put("subtitle", "Músicas salvas no aparelho")
                .put("browsable", true).put("playable", false).put("hasIcon", false))
        }
        return slice(id, all, offset, limit)
    }

    private fun slice(id: String, all: JSONArray, offset: Int, limit: Int): JSONObject {
        val page = JSONArray()
        val end = minOf(all.length(), offset + limit)
        for (i in offset.coerceAtLeast(0) until end) page.put(all.get(i))
        return JSONObject().put("parent", id).put("total", all.length()).put("offset", offset).put("items", page)
    }

    private fun loadChildren(id: String): JSONObject {
        val result = AtomicReference<JSONObject>()
        val done = CountDownLatch(1)
        main.post {
            val b = browser
            if (b == null || !b.isConnected) {
                result.set(err("browse not connected ($browseState)")); done.countDown(); return@post
            }
            val cb = object : MediaBrowser.SubscriptionCallback() {
                override fun onChildrenLoaded(pid: String, children: List<MediaBrowser.MediaItem>) {
                    if (done.count == 0L) return
                    val items = JSONArray()
                    for (item in children) {
                        val d = item.description
                        val mid = item.mediaId ?: continue
                        if (mid == "empty") continue // Symfonium's "Sem resultados" placeholder
                        seenItems[mid] = d
                        items.put(JSONObject()
                            .put("id", mid)
                            .put("title", d.title?.toString() ?: "")
                            .put("subtitle", d.subtitle?.toString() ?: "")
                            .put("browsable", item.isBrowsable)
                            .put("playable", item.isPlayable)
                            .put("hasIcon", d.iconBitmap != null || d.iconUri != null))
                    }
                    result.set(JSONObject().put("items", items))
                    b.unsubscribe(pid, this)
                    done.countDown()
                }
                override fun onError(pid: String) {
                    if (done.count == 0L) return
                    result.set(err("player returned an error for $pid"))
                    done.countDown()
                }
            }
            b.subscribe(id, cb)
        }
        if (!done.await(8, TimeUnit.SECONDS)) return err("timeout waiting for player")
        return result.get()
    }

    /** Current track artwork as a bitmap, or null. */
    fun artBitmap(): Bitmap? = onMain {
        val md = controller()?.metadata ?: return@onMain null
        artBitmap(md) ?: artUri(md)?.let { loadUri(it) }
    }

    /** Current track artwork as PNG, scaled so its longer side is [size] px. */
    fun art(size: Int): ByteArray? = artBitmap()?.let { png(it, size) }

    /** Artwork of a browsed item (album, artist...) as PNG. */
    fun icon(id: String, size: Int): ByteArray? {
        val d = seenItems[id] ?: return null
        val bmp = d.iconBitmap ?: d.iconUri?.let { loadUri(it) } ?: return null
        return png(bmp, size)
    }

    // ---------------------------------------------------------------- helpers

    private fun artBitmap(md: MediaMetadata): Bitmap? =
        md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
            ?: md.getBitmap(MediaMetadata.METADATA_KEY_ART)
            ?: md.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)

    private fun artUri(md: MediaMetadata): Uri? =
        (md.getString(MediaMetadata.METADATA_KEY_ALBUM_ART_URI)
            ?: md.getString(MediaMetadata.METADATA_KEY_ART_URI)
            ?: md.getString(MediaMetadata.METADATA_KEY_DISPLAY_ICON_URI))?.let(Uri::parse)

    private fun loadUri(uri: Uri): Bitmap? = try {
        context.contentResolver.openInputStream(uri)?.use(BitmapFactory::decodeStream)
    } catch (e: Exception) {
        Log.w(TAG, "cannot open artwork $uri: $e"); null
    }

    private fun png(bmp: Bitmap, size: Int): ByteArray {
        val scale = size.toFloat() / maxOf(bmp.width, bmp.height)
        val scaled = if (scale < 1f)
            Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt().coerceAtLeast(1),
                (bmp.height * scale).toInt().coerceAtLeast(1), true)
        else bmp
        return ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private fun currentPosition(st: PlaybackState): Long {
        if (st.state != PlaybackState.STATE_PLAYING) return st.position
        val elapsed = android.os.SystemClock.elapsedRealtime() - st.lastPositionUpdateTime
        return st.position + (elapsed * st.playbackSpeed).toLong()
    }

    private fun stateName(s: Int?) = when (s) {
        PlaybackState.STATE_PLAYING -> "playing"
        PlaybackState.STATE_PAUSED -> "paused"
        PlaybackState.STATE_STOPPED -> "stopped"
        PlaybackState.STATE_BUFFERING -> "buffering"
        PlaybackState.STATE_NONE, null -> "none"
        else -> "other"
    }

    private fun err(msg: String) = JSONObject().put("error", msg)

    private fun <T> onMain(block: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        val ref = AtomicReference<Result<T>>()
        val latch = CountDownLatch(1)
        main.post { ref.set(runCatching(block)); latch.countDown() }
        if (!latch.await(5, TimeUnit.SECONDS)) throw IllegalStateException("main thread busy")
        return ref.get().getOrThrow()
    }

    companion object {
        private const val TAG = "BandBridge"
        private const val CACHE_MS = 60_000L
        private const val REFUSED_RETRY_MS = 10 * 60_000L
        const val AUTO = "auto"
        /** Fallback browse target when nothing else is known (the user's usual player). */
        const val PLAYER_PACKAGE = "app.symfonik.music.player"
    }
}
