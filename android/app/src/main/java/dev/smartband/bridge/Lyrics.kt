package dev.smartband.bridge

import android.content.Context
import android.provider.MediaStore
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest

/** One lyric line; [timeMs] is null for unsynced lyrics. */
data class LyricLine(val timeMs: Long?, val text: String)

data class LyricsResult(val source: String, val lines: List<LyricLine>) {
    val synced get() = lines.isNotEmpty() && lines.all { it.timeMs != null }

    /** Compact wire format: lines as [ms, text] pairs (ms = -1 when unsynced). */
    fun toJson(): JSONObject = JSONObject()
        .put("source", source)
        .put("synced", synced)
        .put("lines", JSONArray().apply {
            lines.forEach { put(JSONArray().put(it.timeMs ?: -1).put(it.text)) }
        })
}

/**
 * Finds lyrics for a track, in order: tags inside the FLAC file, a sidecar
 * .lrc next to it, then the public LRCLIB database. Results (including
 * "nothing found") are cached on disk so each track is looked up once.
 */
class Lyrics(private val context: Context) {

    private val cacheDir = File(context.cacheDir, "lyrics").apply { mkdirs() }

    fun find(title: String, artist: String?, album: String?, durationMs: Long): LyricsResult {
        val key = sha1("$title|${artist.orEmpty()}|${album.orEmpty()}")
        val cacheFile = File(cacheDir, "$key.json")
        if (cacheFile.exists()) {
            runCatching { return fromCache(JSONObject(cacheFile.readText())) }
        }

        val path = findFilePath(title, artist, album, durationMs)
        val result =
            path?.let { fromFlacTags(it) }
                ?: path?.let { fromSidecar(it) }
                ?: fromLrclib(title, artist, album, durationMs)
                ?: LyricsResult("none", emptyList())

        Log.i(TAG, "lyrics for '$title': ${result.source} (${result.lines.size} lines, file=$path)")
        // Don't cache network failures forever: only cache real hits and definite misses.
        if (result.source != "error") runCatching { cacheFile.writeText(result.toJson().toString()) }
        return result
    }

    fun clearCache() = cacheDir.listFiles()?.forEach { it.delete() }

    // ------------------------------------------------------------ locating the file

    /** Looks the track up in MediaStore (needs READ_MEDIA_AUDIO). */
    private fun findFilePath(title: String, artist: String?, album: String?, durationMs: Long): String? {
        val projection = arrayOf(
            MediaStore.Audio.Media.DATA,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.DURATION,
        )
        return try {
            context.contentResolver.query(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, projection,
                "${MediaStore.Audio.Media.TITLE} = ?", arrayOf(title), null,
            )?.use { c ->
                var best: String? = null
                var bestScore = Int.MIN_VALUE
                while (c.moveToNext()) {
                    var score = 0
                    if (artist != null && c.getString(1).equals(artist, ignoreCase = true)) score += 4
                    if (album != null && c.getString(2).equals(album, ignoreCase = true)) score += 2
                    if (durationMs > 0 && kotlin.math.abs(c.getLong(3) - durationMs) < 3000) score += 1
                    if (score > bestScore) { bestScore = score; best = c.getString(0) }
                }
                best
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "no permission to read the media library"); null
        }
    }

    // ------------------------------------------------------------ sources

    /** Reads Vorbis comments from the FLAC metadata blocks. */
    private fun fromFlacTags(path: String): LyricsResult? {
        if (!path.endsWith(".flac", ignoreCase = true)) return null
        val tags = try { readVorbisComments(File(path)) } catch (e: Exception) {
            Log.w(TAG, "cannot read tags of $path: $e"); return null
        }
        // Prefer a tag that actually carries timestamps.
        val candidates = listOf("SYNCEDLYRICS", "LYRICS", "UNSYNCEDLYRICS", "UNSYNCED LYRICS", "LYRICS_SYNCED")
            .mapNotNull { tags[it]?.takeIf(String::isNotBlank) }
        val text = candidates.firstOrNull { LRC_TIME.containsMatchIn(it) } ?: candidates.firstOrNull()
        return text?.let { LyricsResult("file", parse(it)) }
    }

    private fun fromSidecar(path: String): LyricsResult? {
        val lrc = File(path.substringBeforeLast('.') + ".lrc")
        return try {
            if (lrc.canRead()) LyricsResult("lrc", parse(lrc.readText())) else null
        } catch (e: Exception) {
            null // without "all files access" Android hides non-media files
        }
    }

    private fun fromLrclib(title: String, artist: String?, album: String?, durationMs: Long): LyricsResult? {
        if (artist.isNullOrBlank()) return null
        val q = buildString {
            append("track_name=").append(enc(title))
            append("&artist_name=").append(enc(artist))
            if (!album.isNullOrBlank()) append("&album_name=").append(enc(album))
            if (durationMs > 0) append("&duration=").append(durationMs / 1000)
        }
        return try {
            val conn = URL("https://lrclib.net/api/get?$q").openConnection() as HttpURLConnection
            conn.connectTimeout = 5000
            conn.readTimeout = 8000
            conn.setRequestProperty("User-Agent", "BandBridge/0.1 (personal smartband remote)")
            when (conn.responseCode) {
                200 -> {
                    val body = JSONObject(conn.inputStream.bufferedReader().readText())
                    val synced = body.optString("syncedLyrics").takeIf { it.isNotBlank() && it != "null" }
                    val plain = body.optString("plainLyrics").takeIf { it.isNotBlank() && it != "null" }
                    (synced ?: plain)?.let { LyricsResult("lrclib", parse(it)) }
                        ?: LyricsResult("none", emptyList()) // instrumental / no text
                }
                404 -> null // not in the database: caller turns this into a cached "none"
                else -> LyricsResult("error", emptyList())
            }
        } catch (e: Exception) {
            Log.w(TAG, "lrclib failed: $e")
            LyricsResult("error", emptyList())
        }
    }

    // ------------------------------------------------------------ parsing

    /** Parses LRC (with [mm:ss.xx] stamps) or plain text into lines. */
    private fun parse(text: String): List<LyricLine> {
        val raw = text.replace("\r\n", "\n").replace('\r', '\n').lines()
        if (raw.none { LRC_TIME.containsMatchIn(it) }) {
            return raw.map { LyricLine(null, it.trim()) }.trimBlankEdges()
        }
        val out = mutableListOf<LyricLine>()
        for (line in raw) {
            val stamps = LRC_TIME.findAll(line).toList()
            if (stamps.isEmpty()) continue // metadata like [ar:...] or stray text
            val words = line.substring(stamps.last().range.last + 1).trim()
            for (m in stamps) {
                val min = m.groupValues[1].toLong()
                val sec = m.groupValues[2].toLong()
                val frac = m.groupValues[3]
                val ms = when (frac.length) { 0 -> 0L; 1 -> frac.toLong() * 100; 2 -> frac.toLong() * 10; else -> frac.take(3).toLong() }
                out += LyricLine(min * 60_000 + sec * 1000 + ms, words)
            }
        }
        return out.sortedBy { it.timeMs }
    }

    private fun List<LyricLine>.trimBlankEdges() =
        dropWhile { it.text.isBlank() }.dropLastWhile { it.text.isBlank() }

    private fun fromCache(j: JSONObject): LyricsResult {
        val arr = j.getJSONArray("lines")
        val lines = (0 until arr.length()).map {
            val p = arr.getJSONArray(it)
            LyricLine(p.getLong(0).takeIf { t -> t >= 0 }, p.getString(1))
        }
        return LyricsResult(j.getString("source"), lines)
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    private fun sha1(s: String) = MessageDigest.getInstance("SHA-1")
        .digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    companion object {
        private const val TAG = "BandBridge"
        private val LRC_TIME = Regex("""\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?]""")

        /** Minimal FLAC metadata reader: returns upper-cased Vorbis comment keys. */
        fun readVorbisComments(file: File): Map<String, String> {
            RandomAccessFile(file, "r").use { f ->
                val magic = ByteArray(4).also { f.readFully(it) }
                require(String(magic, Charsets.US_ASCII) == "fLaC") { "not a FLAC file" }
                while (true) {
                    val header = f.readInt()
                    val last = header ushr 31 == 1
                    val type = (header ushr 24) and 0x7F
                    val length = header and 0xFFFFFF
                    if (type == 4) {
                        val block = ByteArray(length).also { f.readFully(it) }
                        return parseVorbisBlock(block)
                    }
                    f.seek(f.filePointer + length)
                    if (last) return emptyMap()
                }
            }
        }

        private fun parseVorbisBlock(b: ByteArray): Map<String, String> {
            var pos = 0
            fun u32(): Int {
                val v = (b[pos].toInt() and 0xFF) or ((b[pos + 1].toInt() and 0xFF) shl 8) or
                    ((b[pos + 2].toInt() and 0xFF) shl 16) or ((b[pos + 3].toInt() and 0xFF) shl 24)
                pos += 4
                return v
            }
            val vendorLen = u32() // read first: `pos += u32()` would use the stale pos
            pos += vendorLen
            val count = u32()
            val out = HashMap<String, String>()
            repeat(count) {
                val len = u32()
                val entry = String(b, pos, len, Charsets.UTF_8)
                pos += len
                val eq = entry.indexOf('=')
                if (eq > 0) {
                    val k = entry.substring(0, eq).uppercase()
                    // Keep the first occurrence; multi-valued tags are rare for lyrics.
                    out.putIfAbsent(k, entry.substring(eq + 1))
                }
            }
            return out
        }
    }
}
