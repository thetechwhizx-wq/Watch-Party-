
package com.watchparty

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.*
import android.widget.*
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import okhttp3.*
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var address: EditText
    private lateinit var status: TextView

    private val client = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private var socket: WebSocket? = null
    private var lastState: String? = null
    private val frames = mutableSetOf<JavaScriptReplyProxy>()

    private var server = ""
    private var room = ""
    private var fullView: View? = null
    private var fullCallback: WebChromeClient.CustomViewCallback? = null

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        address = EditText(this).apply {
            hint = "Website address"
            setSingleLine()
        }

        status = TextView(this).apply {
            text = "Not in a room"
            setPadding(24, 8, 24, 8)
        }

        web = WebView(this)

        val top = row(
            address to 1f,
            button("Go") {
                open(address.text.toString().trim())
            } to 0f
        )

        val bottom = row(
            button("Back") {
                if (web.canGoBack()) web.goBack()
            } to 1f,

            button("Room") {
                askRoom()
            } to 1f,

            button("Send page to friend") {
                send(
                    JSONObject()
                        .put("t", "video")
                        .put("url", web.url)
                        .toString()
                )
            } to 2f
        )

        setContentView(
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(top)
                addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
                addView(status)
                addView(bottom)
            }
        )

        setupWeb()
        open("https://www.google.com")
    }

    private fun button(label: String, action: () -> Unit) =
        Button(this).apply {
            text = label
            setOnClickListener { action() }
        }

    private fun row(vararg items: Pair<View, Float>) =
        LinearLayout(this).apply {
            items.forEach { (v, w) ->
                addView(
                    v,
                    LinearLayout.LayoutParams(
                        if (w > 0) 0 else -2,
                        -2,
                        w
                    )
                )
            }
        }

    private fun open(text: String) {
        val url = if (
            text.startsWith("http://") ||
            text.startsWith("https://")
        ) {
            text
        } else {
            "https://$text"
        }

        web.loadUrl(url)
    }

    private fun setupWeb() {
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                v: WebView,
                r: WebResourceRequest
            ): Boolean {
                return r.url.scheme !in listOf("http", "https")
            }

            override fun onPageStarted(
                v: WebView,
                url: String,
                icon: android.graphics.Bitmap?
            ) {
                frames.clear()
                address.setText(url)
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(
                view: View,
                cb: CustomViewCallback
            ) {
                fullView = view
                fullCallback = cb

                (window.decorView as FrameLayout).addView(
                    view,
                    FrameLayout.LayoutParams(-1, -1)
                )
            }

            override fun onHideCustomView() {
                (window.decorView as FrameLayout).removeView(fullView)
                fullView = null
                fullCallback = null
            }
        }

        if (
            !WebViewFeature.isFeatureSupported(
                WebViewFeature.DOCUMENT_START_SCRIPT
            ) ||
            !WebViewFeature.isFeatureSupported(
                WebViewFeature.WEB_MESSAGE_LISTENER
            )
        ) {
            status.text = "Update Android System WebView to use sync"
            return
        }

        WebViewCompat.addWebMessageListener(
            web,
            "wpBridge",
            setOf("*")
        ) { _, message, _, _, reply ->

            val m = runCatching {
                JSONObject(message.data ?: "")
            }.getOrNull() ?: return@addWebMessageListener

            when (m.optString("t")) {
                "hello" -> {
                    frames.add(reply)
                    lastState?.let { reply.postMessage(it) }

                    toast(
                        "Video found: ${m.optInt("seconds")} seconds"
                    )
                }

                "ctl", "ping" -> send(m.toString())
            }
        }

        val script = listOf("sync.js", "agent.js")
            .joinToString("\n") {
                assets.open(it).bufferedReader().readText()
            }

        WebViewCompat.addDocumentStartJavaScript(
            web,
            "(() => {\n$script\n})();",
            setOf("*")
        )
    }

    private fun askRoom() {
        val prefs = getPreferences(MODE_PRIVATE)

        val s = EditText(this).apply {
            hint = "Server (https://...)"
            setText(
                prefs.getString(
                    "server",
                    "https://watch-party-pw7h.onrender.com"
                )
            )
        }

        val r = EditText(this).apply {
            hint = "Room code"
            setText(prefs.getString("room", ""))
        }

        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(s)
            addView(r)
        }

        AlertDialog.Builder(this)
            .setTitle("Join a room")
            .setView(box)
            .setPositiveButton("Join") { _, _ ->

                server = s.text.toString().trim()
                room = r.text.toString().trim()

                prefs.edit()
                    .putString("server", server)
                    .putString("room", room)
                    .apply()

                lastState = null
                socket?.cancel()
                socket = null

                connect()
            }
            .show()
    }

    private fun connect() {
        if (
            room.isEmpty() ||
            !server.startsWith("https://") &&
            !server.startsWith("wss://")
        ) {
            status.text = "Enter a valid server and room code"
            return
        }

        val wsServer = server
            .replaceFirst("https://", "wss://")
            .removeSuffix("/")

        val request = runCatching {
            Request.Builder()
                .url(wsServer)
                .build()
        }.getOrNull() ?: run {
            status.text = "Invalid server address"
            return
        }

        status.text = "Connecting…"

        socket = client.newWebSocket(
            request,
            object : WebSocketListener() {

                override fun onOpen(
                    ws: WebSocket,
                    response: Response
                ) = ui(ws) {
                    status.text = "In room $room"

                    send(
                        JSONObject()
                            .put("t", "join")
                            .put("room", room)
                            .put("name", android.os.Build.MODEL)
                            .toString()
                    )

                    toFrames("{\"t\":\"open\"}")
                }

                override fun onMessage(
                    ws: WebSocket,
                    text: String
                ) = ui(ws) {
                    receive(text)
                }

                override fun onClosed(
                    ws: WebSocket,
                    code: Int,
                    reason: String
                ) = retry(ws)

                override fun onFailure(
                    ws: WebSocket,
                    t: Throwable,
                    response: Response?
                ) = ui(ws) {
                    status.text = "Connection failed: ${t.message ?: "Unknown error"}"
                    retry(ws)
                }
            }
        )
    }

    private fun receive(text: String) {
        val m = JSONObject(text)

        when (m.optString("t")) {
            "chat" -> toast(
                "${m.optString("name")} ${m.optString("text")}"
            )

            "video" -> {
                lastState = null
                val url = m.optString("url")
                if (url != web.url) open(url)
            }

            else -> {
                if (m.optString("t") == "state") {
                    lastState = text
                }

                toFrames(text)
            }
        }
    }

    private fun ui(
        ws: WebSocket,
        block: () -> Unit
    ) {
        runOnUiThread {
            if (ws === socket) block()
        }
    }

    private fun retry(ws: WebSocket) = ui(ws) {
        status.text = "Reconnecting…"

        web.postDelayed({
            if (ws === socket) connect()
        }, 3000)
    }

    private fun send(text: String) {
        socket?.send(text)
    }

    private fun toFrames(text: String) {
        frames.forEach {
            it.postMessage(text)
        }
    }

    private fun toast(text: String) {
        Toast.makeText(
            this,
            text,
            Toast.LENGTH_SHORT
        ).show()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        when {
            fullView != null -> fullCallback?.onCustomViewHidden()
            web.canGoBack() -> web.goBack()
            else -> super.onBackPressed()
        }
    }

    override fun onDestroy() {
        val ws = socket
        socket = null
        ws?.cancel()
        web.destroy()
        super.onDestroy()
    }
}
