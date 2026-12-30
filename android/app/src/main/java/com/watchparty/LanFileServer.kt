package com.watchparty

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors

/**
 * Lightweight local Wi-Fi HTTP/1.1 Range server (206 Partial Content).
 * Lets friends on the same Wi-Fi stream a local movie with zero re-encoding,
 * instant seeking, and 100% original quality straight from this phone.
 */
class LanFileServer(private val context: Context) {
    private var serverSocket: ServerSocket? = null
    private val pool = Executors.newCachedThreadPool()
    @Volatile private var running = false
    @Volatile private var fileUri: Uri? = null
    @Volatile private var fileSize: Long = -1L
    @Volatile private var mimeType: String = "video/mp4"
    @Volatile private var fileName: String = "video.mp4"

    fun start(uri: Uri): Pair<String, String>? {
        stop()
        val resolver = context.contentResolver
        mimeType = resolver.getType(uri) ?: "video/mp4"
        fileSize = -1L
        fileName = "movie.mp4"
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                val nIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sIdx = c.getColumnIndex(OpenableColumns.SIZE)
                if (nIdx >= 0) fileName = c.getString(nIdx) ?: fileName
                if (sIdx >= 0) fileSize = c.getLong(sIdx)
            }
        }
        if (fileSize <= 0L) {
            runCatching {
                resolver.openAssetFileDescriptor(uri, "r")?.use { fileSize = it.length }
            }
        }
        if (fileSize <= 0L) return null

        val ip = localWifiIp() ?: return null
        val ss = ServerSocket(0)
        serverSocket = ss
        fileUri = uri
        running = true

        pool.execute {
            while (running) {
                val client = try { ss.accept() } catch (_: Exception) { break }
                pool.execute { handle(client) }
            }
        }
        val url = "http://$ip:${ss.localPort}/video"
        return url to fileName
    }

    fun stop() {
        running = false
        try { serverSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        fileUri = null
    }

    private fun handle(socket: Socket) {
        socket.use { s ->
            val reader = BufferedReader(InputStreamReader(s.getInputStream()))
            val reqLine = reader.readLine() ?: return
            var rangeHeader: String? = null
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
                if (line.startsWith("Range:", ignoreCase = true)) {
                    rangeHeader = line.substringAfter(":").trim()
                }
            }

            val uri = fileUri ?: return
            val total = fileSize
            val out = s.getOutputStream()

            if (!reqLine.startsWith("GET ") && !reqLine.startsWith("HEAD ")) {
                out.write("HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n".toByteArray())
                out.flush()
                return
            }

            var start = 0L
            var end = total - 1L
            var partial = false

            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                val spec = rangeHeader.removePrefix("bytes=").substringBefore(",").trim()
                val parts = spec.split("-")
                if (parts.isNotEmpty() && parts[0].isNotEmpty()) {
                    start = parts[0].toLongOrNull()?.coerceIn(0L, total - 1L) ?: 0L
                    if (parts.size > 1 && parts[1].isNotEmpty()) {
                        end = parts[1].toLongOrNull()?.coerceIn(start, total - 1L) ?: (total - 1L)
                    }
                    partial = true
                }
            }

            val contentLen = (end - start + 1L).coerceAtLeast(0L)
            val status = if (partial) "206 Partial Content" else "200 OK"
            val headers = buildString {
                append("HTTP/1.1 $status\r\n")
                append("Content-Type: $mimeType\r\n")
                append("Accept-Ranges: bytes\r\n")
                append("Content-Length: $contentLen\r\n")
                if (partial) append("Content-Range: bytes $start-$end/$total\r\n")
                append("Access-Control-Allow-Origin: *\r\n")
                append("Connection: close\r\n\r\n")
            }
            out.write(headers.toByteArray(Charsets.UTF_8))

            if (reqLine.startsWith("HEAD ")) {
                out.flush()
                return
            }

            context.contentResolver.openInputStream(uri)?.use { input ->
                var remainingToSkip = start
                while (remainingToSkip > 0L) {
                    val skipped = input.skip(remainingToSkip)
                    if (skipped <= 0L) break
                    remainingToSkip -= skipped
                }
                val buf = ByteArray(64 * 1024)
                var remaining = contentLen
                while (remaining > 0L && running) {
                    val toRead = minOf(buf.size.toLong(), remaining).toInt()
                    val n = input.read(buf, 0, toRead)
                    if (n <= 0) break
                    out.write(buf, 0, n)
                    remaining -= n
                }
                out.flush()
            }
        }
    }

    private fun localWifiIp(): String? {
        return runCatching {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            while (interfaces.hasMoreElements()) {
                val ni = interfaces.nextElement()
                if (!ni.isUp || ni.isLoopback) continue
                val addrs = ni.inetAddresses
                while (addrs.hasMoreElements()) {
                    val a = addrs.nextElement()
                    if (a is Inet4Address && !a.isLoopbackAddress && a.isSiteLocalAddress) {
                        return@runCatching a.hostAddress
                    }
                }
            }
            null
        }.getOrNull()
    }
}
