package dev.smartband.bridge

import android.util.Log
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import kotlin.concurrent.thread

class HttpResponse(
    val status: Int,
    val contentType: String,
    val body: ByteArray,
) {
    companion object {
        fun json(text: String, status: Int = 200) =
            HttpResponse(status, "application/json; charset=utf-8", text.toByteArray())

        fun error(status: Int, message: String) =
            json("""{"error":${org.json.JSONObject.quote(message)}}""", status)
    }
}

class HttpRequest(
    val method: String,
    val path: String,
    val query: Map<String, String>,
    /** Header names are lower-cased. */
    val headers: Map<String, String>,
    val body: ByteArray,
) {
    val bodyText get() = String(body, Charsets.UTF_8)
}

/**
 * Minimal HTTP/1.0 server. [host] decides who can reach it: "127.0.0.1" keeps
 * it on the phone, "0.0.0.0" exposes it to the local network.
 */
class HttpServer(
    private val host: String,
    private val port: Int,
    private val handler: (HttpRequest) -> HttpResponse,
) {
    private var socket: ServerSocket? = null

    fun start() {
        val server = ServerSocket(port, 16, InetAddress.getByName(host))
        socket = server
        thread(name = "http-accept-$port", isDaemon = true) {
            while (!server.isClosed) {
                val client = try { server.accept() } catch (e: Exception) { break }
                thread(name = "http-client", isDaemon = true) { serve(client) }
            }
        }
        Log.i(TAG, "listening on $host:$port")
    }

    fun stop() {
        socket?.close()
        socket = null
    }

    private fun serve(client: Socket) {
        client.use { s ->
            s.soTimeout = 10_000
            val input = BufferedInputStream(s.getInputStream())
            val requestLine = readLine(input) ?: return
            val headers = HashMap<String, String>()
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
            }
            val length = headers["content-length"]?.toIntOrNull()?.coerceIn(0, MAX_BODY) ?: 0
            val body = ByteArray(length)
            var read = 0
            while (read < length) {
                val n = input.read(body, read, length - read)
                if (n < 0) break
                read += n
            }

            val parts = requestLine.split(" ")
            val method = parts.getOrNull(0) ?: "GET"
            val target = parts.getOrNull(1) ?: "/"
            val req = HttpRequest(
                method, target.substringBefore('?'), parseQuery(target.substringAfter('?', "")), headers, body,
            )

            Log.i(TAG, "request $method ${req.path}")
            val response = try {
                handler(req)
            } catch (e: Exception) {
                Log.e(TAG, "handler failed for $target", e)
                HttpResponse.error(500, e.toString())
            }

            val out = s.getOutputStream()
            val head = "HTTP/1.0 ${response.status} ${reason(response.status)}\r\n" +
                "Content-Type: ${response.contentType}\r\n" +
                "Content-Length: ${response.body.size}\r\n" +
                "Connection: close\r\n\r\n"
            out.write(head.toByteArray())
            out.write(response.body)
            out.flush()
        }
    }

    /** Reads one CRLF/LF-terminated header line as UTF-8. */
    private fun readLine(input: InputStream): String? {
        val buf = ByteArrayOutputStream()
        while (true) {
            val b = input.read()
            if (b < 0) return if (buf.size() == 0) null else buf.toString("UTF-8")
            if (b == '\n'.code) return buf.toString("UTF-8").trimEnd('\r')
            buf.write(b)
            if (buf.size() > 8192) return buf.toString("UTF-8")
        }
    }

    private fun parseQuery(q: String): Map<String, String> =
        q.split('&').filter { it.isNotEmpty() }.associate {
            val k = it.substringBefore('=')
            val v = it.substringAfter('=', "")
            URLDecoder.decode(k, "UTF-8") to URLDecoder.decode(v, "UTF-8")
        }

    private fun reason(code: Int) = when (code) {
        200 -> "OK"; 400 -> "Bad Request"; 401 -> "Unauthorized"; 404 -> "Not Found"
        503 -> "Service Unavailable"; 504 -> "Gateway Timeout"; else -> "Error"
    }

    companion object {
        private const val TAG = "BandBridge"
        private const val MAX_BODY = 64 * 1024
    }
}
