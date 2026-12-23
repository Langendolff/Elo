package dev.smartband.bridge

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.media.session.MediaController
import android.media.session.PlaybackState
import android.net.Uri
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * The phone's own music (MediaStore: artists, albums, tracks, from the files'
 * tags), browsable from the band for players that don't share their library.
 * Ids: local:root, local:artists, local:albums, local:songs,
 * local:artist:<id>, local:album:<id>, local:track:<id>.
 */
class LocalLibrary(private val context: Context) {

    fun children(id: String): JSONArray? = try {
        when {
            id == ROOT -> JSONArray()
                .put(folder("local:artists", "Artistas", ""))
                .put(folder("local:albums", "Álbuns", ""))
                .put(folder("local:songs", "Todas as músicas", ""))
            id == "local:artists" -> sorted(artists())
            id == "local:albums" -> sorted(albums(null))
            id == "local:songs" -> sorted(tracks(null, null))
            id.startsWith("local:artist:") -> {
                val artistId = id.removePrefix("local:artist:").toLong()
                sorted(albums(artistId)).also { list ->
                    list.put(folder("local:artistsongs:$artistId", "Todas as músicas do artista", ""))
                }
            }
            id.startsWith("local:artistsongs:") -> sorted(tracks(null, id.removePrefix("local:artistsongs:").toLong()))
            id.startsWith("local:album:") -> tracks(id.removePrefix("local:album:").toLong(), null)
            else -> null
        }
    } catch (e: SecurityException) {
        null // READ_MEDIA_AUDIO not granted
    }

    private val collator = java.text.Collator.getInstance(java.util.Locale("pt", "BR")).apply {
        strength = java.text.Collator.PRIMARY // ignore case and accents
    }

    /** Alphabetical by title, Portuguese rules. */
    private fun sorted(arr: JSONArray): JSONArray {
        val list = (0 until arr.length()).map { arr.getJSONObject(it) }
            .sortedWith { a, b -> collator.compare(a.optString("title"), b.optString("title")) }
        return JSONArray(list)
    }

    private fun folder(id: String, title: String, subtitle: String) = JSONObject()
        .put("id", id).put("title", title).put("subtitle", subtitle)
        .put("browsable", true).put("playable", false).put("hasIcon", false)

    private fun artists(): JSONArray {
        val out = JSONArray()
        context.contentResolver.query(
            MediaStore.Audio.Artists.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.Audio.Artists._ID, MediaStore.Audio.Artists.ARTIST,
                MediaStore.Audio.Artists.NUMBER_OF_ALBUMS, MediaStore.Audio.Artists.NUMBER_OF_TRACKS),
            null, null, MediaStore.Audio.Artists.ARTIST + " ASC",
        )?.use { c ->
            while (c.moveToNext()) {
                val albums = c.getInt(2)
                val tracks = c.getInt(3)
                out.put(folder("local:artist:${c.getLong(0)}", c.getString(1) ?: "?",
                    "$albums ${if (albums == 1) "álbum" else "álbuns"} · $tracks músicas"))
            }
        }
        return out
    }

    private fun albums(artistId: Long?): JSONArray {
        val out = JSONArray()
        val seen = HashSet<Long>()
        // Albums of an artist come from their tracks (also catches albums credited to others).
        val (sel, args) = if (artistId != null)
            "${MediaStore.Audio.Media.ARTIST_ID}=? AND ${MediaStore.Audio.Media.IS_MUSIC}!=0" to arrayOf(artistId.toString())
        else "${MediaStore.Audio.Media.IS_MUSIC}!=0" to null
        context.contentResolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.Audio.Media.ALBUM_ID, MediaStore.Audio.Media.ALBUM,
                MediaStore.Audio.Media.ALBUM_ARTIST, MediaStore.Audio.Media.ARTIST, MediaStore.Audio.Media.YEAR),
            sel, args, MediaStore.Audio.Media.ALBUM + " ASC",
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0)
                if (!seen.add(id)) continue
                val year = c.getInt(4)
                val by = c.getString(2) ?: c.getString(3) ?: ""
                out.put(folder("local:album:$id", c.getString(1) ?: "?",
                    listOf(by, if (year > 0) year.toString() else "").filter { it.isNotBlank() }.joinToString(" · ")))
            }
        }
        return out
    }

    private fun tracks(albumId: Long?, artistId: Long?): JSONArray {
        val out = JSONArray()
        val conds = mutableListOf("${MediaStore.Audio.Media.IS_MUSIC}!=0")
        val args = mutableListOf<String>()
        if (albumId != null) { conds += "${MediaStore.Audio.Media.ALBUM_ID}=?"; args += albumId.toString() }
        if (artistId != null) { conds += "${MediaStore.Audio.Media.ARTIST_ID}=?"; args += artistId.toString() }
        val order = if (albumId != null)
            "${MediaStore.Audio.Media.DISC_NUMBER} ASC, ${MediaStore.Audio.Media.CD_TRACK_NUMBER} ASC, ${MediaStore.Audio.Media.TRACK} ASC"
        else MediaStore.Audio.Media.TITLE + " ASC"
        context.contentResolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE,
                MediaStore.Audio.Media.ARTIST, MediaStore.Audio.Media.DURATION),
            conds.joinToString(" AND "), args.toTypedArray(), order,
        )?.use { c ->
            while (c.moveToNext()) {
                val secs = c.getLong(3) / 1000
                out.put(JSONObject()
                    .put("id", "local:track:${c.getLong(0)}")
                    .put("title", c.getString(1) ?: "?")
                    .put("subtitle", "${c.getString(2) ?: ""} · ${secs / 60}:${"%02d".format(secs % 60)}")
                    .put("browsable", false).put("playable", true).put("hasIcon", false))
            }
        }
        return out
    }

    /**
     * Plays a local track on [player] (or the player behind [controller]):
     * first through the media session ("play this URI"), else by opening the
     * file in that app. Opening an app from the background needs Elo's
     * "display over other apps" permission on recent Android versions.
     */
    fun play(
        id: String, controller: MediaController?, player: String?,
        findSession: (String) -> MediaController?,
    ): JSONObject {
        val trackId = id.removePrefix("local:track:").toLongOrNull()
            ?: return JSONObject().put("error", "bad id")
        val uri: Uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, trackId)
        val target = player ?: controller?.packageName
        if (target == GRAMOPHONE) return playOnGramophone(trackId)
        val c = controller?.takeIf { target == null || it.packageName == target }
        if (c == null) {
            if (target == null) return openInPlayer(uri, null)
            // No session yet (players often drop it when idle): open the app,
            // wait for its session, then ask it to play.
            if (!Settings.canDrawOverlays(context)) return openInPlayer(uri, target)
            val launch = context.packageManager.getLaunchIntentForPackage(target)
                ?: return openInPlayer(uri, target)
            context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            waitForSession(target, 0, findSession) { found ->
                if (found != null) play(id, found, target, findSession) else openInPlayer(uri, target)
            }
            return JSONObject().put("ok", true).put("via", "launch")
        }
        val expected = title(trackId)
        val actions = c.playbackState?.actions ?: 0L
        // Try, in order, what the player supports; check each one actually
        // switched to the chosen song before moving on (many players accept a
        // request and just resume what they had).
        val attempts = ArrayList<() -> Unit>()
        // Search by title + artist first: Media3 players (e.g. Gramophone)
        // resolve it against their own library and queue the result.
        val query = searchQuery(trackId)
        if (query != null && actions and PlaybackState.ACTION_PLAY_FROM_SEARCH != 0L) attempts += {
            c.transportControls.playFromSearch(query, android.os.Bundle())
        }
        if (actions and PlaybackState.ACTION_PLAY_FROM_URI != 0L) attempts += {
            c.transportControls.playFromUri(uri, null)
        }
        if (actions and PlaybackState.ACTION_PLAY_FROM_MEDIA_ID != 0L) attempts += {
            c.transportControls.playFromMediaId(trackId.toString(), android.os.Bundle())
        }
        attempts += { openInPlayer(uri, target) }
        runAttempts(attempts, 0, c, expected)
        return JSONObject().put("ok", true)
    }

    private fun waitForSession(
        pkg: String, tries: Int, find: (String) -> MediaController?, done: (MediaController?) -> Unit,
    ) {
        main.postDelayed({
            val found = find(pkg)
            when {
                found != null -> done(found)
                tries >= 10 -> done(null)
                else -> waitForSession(pkg, tries + 1, find, done)
            }
        }, 500)
    }

    private fun runAttempts(attempts: List<() -> Unit>, i: Int, c: MediaController, expected: String?) {
        if (i >= attempts.size) return
        attempts[i]()
        if (i == attempts.size - 1 || expected == null) return
        check(attempts, i, c, expected, 0)
    }

    /** Checks the player switched to [expected]; waits longer while it is still loading. */
    private fun check(attempts: List<() -> Unit>, i: Int, c: MediaController, expected: String, waited: Int) {
        main.postDelayed({
            val st = c.playbackState?.state
            val loading = st in setOf(PlaybackState.STATE_BUFFERING, PlaybackState.STATE_CONNECTING) ||
                (c.metadata == null && st !in setOf(PlaybackState.STATE_STOPPED, PlaybackState.STATE_NONE, PlaybackState.STATE_ERROR))
            if (loading && waited < 3) {
                check(attempts, i, c, expected, waited + 1)
                return@postDelayed
            }
            val now = c.metadata?.getString(android.media.MediaMetadata.METADATA_KEY_TITLE)
            val playing = c.playbackState?.state == PlaybackState.STATE_PLAYING
            if (now == expected && playing) {
                Log.i("BandBridge", "local track playing (attempt ${i + 1})")
            } else {
                Log.i("BandBridge", "attempt ${i + 1} didn't play the song (now: $now); trying the next")
                runAttempts(attempts, i + 1, c, expected)
            }
        }, if (waited == 0) 2500L else 1500L)
    }

    /**
     * Gramophone ignores the session's play-from requests; its main screen
     * takes a MediaStore id in the "AutoStartId" extra and plays it (the same
     * path its own preview's "Open" button uses).
     */
    private fun playOnGramophone(trackId: Long): JSONObject {
        if (!Settings.canDrawOverlays(context)) {
            return JSONObject().put("error",
                "Libere \"Abrir músicas no player\" no Elo (tela do Pulso) para tocar a partir da pulseira.")
        }
        return try {
            context.startActivity(Intent().setClassName(GRAMOPHONE, "$GRAMOPHONE.ui.MainActivity")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra("AutoStartId", trackId.toString()))
            JSONObject().put("ok", true).put("via", "gramophone")
        } catch (e: Exception) {
            Log.w("BandBridge", "gramophone: $e")
            JSONObject().put("error", "O Gramophone não abriu a música")
        }
    }

    private val main = android.os.Handler(android.os.Looper.getMainLooper())

    private fun searchQuery(trackId: Long): String? = try {
        context.contentResolver.query(
            ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, trackId),
            arrayOf(MediaStore.Audio.Media.TITLE, MediaStore.Audio.Media.ARTIST), null, null, null,
        )?.use { c -> if (c.moveToFirst()) listOfNotNull(c.getString(0), c.getString(1)?.takeIf { it != "<unknown>" }).joinToString(" ") else null }
    } catch (e: Exception) {
        null
    }

    private fun title(trackId: Long): String? = try {
        context.contentResolver.query(
            ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, trackId),
            arrayOf(MediaStore.Audio.Media.TITLE), null, null, null,
        )?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    } catch (e: Exception) {
        null
    }

    /** Opens the file in [target] (or the default player). */
    private fun openInPlayer(uri: Uri, target: String?): JSONObject {
        if (!Settings.canDrawOverlays(context)) {
            return JSONObject().put("error",
                "Libere \"Abrir músicas no player\" no Elo (tela do Pulso) para tocar a partir da pulseira.")
        }
        return try {
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "audio/*")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            if (target != null) intent.setPackage(target)
            context.startActivity(intent)
            JSONObject().put("ok", true).put("via", "intent")
        } catch (e: Exception) {
            Log.w("BandBridge", "cannot open $uri in $target: $e")
            JSONObject().put("error", "O player não abriu a música (${e.javaClass.simpleName})")
        }
    }

    companion object {
        const val ROOT = "local:root"
        private const val GRAMOPHONE = "org.akanework.gramophone"
    }
}
