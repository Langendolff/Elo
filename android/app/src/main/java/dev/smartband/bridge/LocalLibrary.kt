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
    fun play(id: String, controller: MediaController?, player: String?): JSONObject {
        val trackId = id.removePrefix("local:track:").toLongOrNull()
            ?: return JSONObject().put("error", "bad id")
        val uri: Uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, trackId)
        val target = player ?: controller?.packageName
        val actions = controller?.playbackState?.actions ?: 0L
        if (controller != null && (target == null || controller.packageName == target) &&
            actions and PlaybackState.ACTION_PLAY_FROM_URI != 0L) {
            controller.transportControls.playFromUri(uri, null)
            return JSONObject().put("ok", true).put("via", "session")
        }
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
    }
}
