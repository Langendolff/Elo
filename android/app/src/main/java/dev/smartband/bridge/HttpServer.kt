package dev.smartband.bridge

import android.util.Log
import java.io.BufferedReader
import java.io.InputStreamReader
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

/** Minimal HTTP/1.0 server bound to loopback only: nothing outside the phone can reach it. */
class HttpServer(
    private val port: Int,
    private val handler: (path: String, query: Map<String, String>) -> HttpResponse,
) {
    private var socket: ServerSocket? = null

    fun start() {
        val server = ServerSocket(port, 16, InetAddress.getByName("127.0.0.1"))
        socket = server
        thread(name = "http-accept", isDaemon = true) {
            while (!server.isClosed) {
                val client = try { server.accept() } catch (e: Exception) { break }
                thread(name = "http-client", isDaemon = true) { serve(client) }
            }
        }
        Log.i(TAG, "listening on 127.0.0.1:$port")
    }

    fun stop() {
        socket?.close()
        socket = null
    }

    private fun serve(client: Socket) {
        client.use { s ->
            s.soTimeout = 10_000
            val reader = BufferedReader(InputStreamReader(s.getInputStream()))
            val requestLine = reader.readLine() ?: return
            // Drain headers; requests carry no body we care about.
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
            }
            val target = requestLine.split(" ").getOrNull(1) ?: "/"
            val path = target.substringBefore('?')
            val query = parseQuery(target.substringAfter('?', ""))

            Log.i(TAG, "request $target")
            val response = try {
                handler(path, query)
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

    private fun parseQuery(q: String): Map<String, String> =
        q.split('&').filter { it.isNotEmpty() }.associate {
            val k = it.substringBefore('=')
            val v = it.substringAfter('=', "")
            URLDecoder.decode(k, "UTF-8") to URLDecoder.decode(v, "UTF-8")
        }

    private fun reason(code: Int) = when (code) {
        200 -> "OK"; 400 -> "Bad Request"; 404 -> "Not Found"
        503 -> "Service Unavailable"; 504 -> "Gateway Timeout"; else -> "Error"
    }

    companion object { private const val TAG = "BandBridge" }
}
