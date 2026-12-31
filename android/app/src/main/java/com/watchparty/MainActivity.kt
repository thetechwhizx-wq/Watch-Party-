package com.watchparty

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.net.Uri
import android.os.Bundle
import android.os.CountDownTimer
import android.os.Message
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.webkit.*
import android.widget.*
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import okhttp3.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

class MainActivity : Activity() {

    private data class VideoFrame(
        val frameId: String,
        val reply: JavaScriptReplyProxy,
        var host: String,
        var seconds: Int,
        var time: Int,
        var area: Int,
        var paused: Boolean,
        var lastSeen: Long
    )

    // Calm obsidian + warm cinema gold palette (matches web app, zero flicker on mobile GPUs)
    private val bgDark = Color.parseColor("#0b0d12")
    private val surface = Color.parseColor("#12151c")
    private val surface2 = Color.parseColor("#181c26")
    private val borderCol = Color.parseColor("#2a3142")
    private val textMain = Color.parseColor("#f3f5f8")
    private val textMuted = Color.parseColor("#98a1b5")
    private val accent = Color.parseColor("#f5c451")
    private val accentInk = Color.parseColor("#101319")
    private val good = Color.parseColor("#2dd4a0")
    private val warn = Color.parseColor("#f59e0b")
    private val bad = Color.parseColor("#f43f5e")

    private val REQ_FILE_CHOOSER = 1001
    private val REQ_MIC_PERMISSION = 1002
    private val REQ_LAN_FILE = 1003
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingMicRequest: PermissionRequest? = null
    private lateinit var audioManager: AudioManager
    private lateinit var lanServer: LanFileServer
    private var lanSharingUrl: String? = null
    private var speakerForced = false

    private lateinit var web: WebView
    private lateinit var address: EditText
    private lateinit var statusDot: View
    private lateinit var statusText: TextView
    private lateinit var chatBtn: Button
    private lateinit var roomBtn: Button
    private lateinit var progressBar: ProgressBar

    private val client = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private var socket: WebSocket? = null
    private var lastState: String? = null
    private var pendingRetry: Runnable? = null
    private var connected = false
    private var peerCount = 0
    private var unreadChat = 0
    private var clientId = ""

    private val frames = LinkedHashMap<String, VideoFrame>()
    private var activeFrameId: String? = null
    private var manualFrameLock = false

    private val chatHistory = ArrayList<String>()
    private var chatDialog: AlertDialog? = null
    private var chatLogView: TextView? = null

    private var server = "https://watch-party-pw7h.onrender.com"
    private var room = "" // internal room ID for invite URLs/routing only
    private var roomName = "" // user-facing room name (zero room codes!)
    private var roomPassword = ""
    private var displayName = ""
    private var favoriteUrl = ""
    private var blockRedirects = true
    private var handRaised = false
    private var pinnedNote = ""
    private var rpsDialog: AlertDialog? = null
    private var rpsTimer: CountDownTimer? = null
    private var rpsStatusView: TextView? = null
    private var rpsRoundId = ""
    private var localRpsChoice = ""
    private var myVibe = "none"
    private var triviaDialog: AlertDialog? = null
    private var triviaTimer: CountDownTimer? = null
    private var triviaRoundId = ""
    private var localTriviaChoice = -1
    private var wheelOptionsCsv = "Dune, Parasite, Up, Interstellar"
    private var sleepTimer: CountDownTimer? = null
    private var sleepMinutesLeft = 0
    private var fullView: View? = null
    private var fullCallback: WebChromeClient.CustomViewCallback? = null

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = surface
        window.navigationBarColor = surface
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        volumeControlStream = AudioManager.STREAM_MUSIC
        lanServer = LanFileServer(this)

        val prefs = getPreferences(MODE_PRIVATE)
        server = prefs.getString("server", "https://watch-party-pw7h.onrender.com") ?: server
        room = prefs.getString("room", "") ?: ""
        roomName = prefs.getString("roomName", "") ?: ""
        displayName = prefs.getString("name", android.os.Build.MODEL ?: "Android") ?: "Android"
        favoriteUrl = prefs.getString("favoriteUrl", "") ?: ""
        blockRedirects = prefs.getBoolean("blockRedirects", true)
        clientId = prefs.getString("clientId", null) ?: UUID.randomUUID().toString().also {
            prefs.edit().putString("clientId", it).apply()
        }

        // Top address / search bar
        address = EditText(this).apply {
            hint = "Search Google or enter URL"
            setHintTextColor(textMuted)
            setTextColor(textMain)
            textSize = 14f
            setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = EditorInfo.IME_ACTION_GO
            background = pillBg(surface2, borderCol, 10)
            setPadding(dp(12), dp(8), dp(12), dp(8))
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_NULL) {
                    open(text.toString().trim())
                    true
                } else {
                    false
                }
            }
        }

        val goBtn = styledButton("Go", accent, accentInk) {
            open(address.text.toString().trim())
        }
        val reloadBtn = styledButton("↻", surface2, textMain) {
            if (web.url.isNullOrEmpty() || web.url?.startsWith("data:") == true) {
                showHome()
            } else {
                web.reload()
            }
        }
        val homeBtn = styledButton("⌂", surface2, textMain) { showHome() }

        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(surface)
            setPadding(dp(8), dp(8), dp(8), dp(6))
            gravity = Gravity.CENTER_VERTICAL
            addView(homeBtn, lpWrap(marginEnd = 4))
            addView(address, LinearLayout.LayoutParams(0, dp(38), 1f))
            addView(reloadBtn, lpWrap(marginStart = 4))
            addView(goBtn, lpWrap(marginStart = 4))
        }

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            visibility = View.GONE
            progressDrawable.setColorFilter(accent, android.graphics.PorterDuff.Mode.SRC_IN)
        }

        // Live sync status bar (tap to pick video / resync / toggle ad-redirect shield)
        statusDot = View(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(bad)
            }
        }
        statusText = TextView(this).apply {
            text = "Not in a room — tap Room to join"
            setTextColor(textMain)
            textSize = 12f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        val statusBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(surface2)
            setPadding(dp(12), dp(6), dp(12), dp(6))
            gravity = Gravity.CENTER_VERTICAL
            setOnClickListener { showSyncMenu() }
            addView(statusDot, LinearLayout.LayoutParams(dp(9), dp(9)).apply { marginEnd = dp(8) })
            addView(statusText, LinearLayout.LayoutParams(0, -2, 1f))
            addView(TextView(this@MainActivity).apply {
                text = "Menu ▾"
                setTextColor(accent)
                textSize = 11f
                setTypeface(null, Typeface.BOLD)
            })
        }

        // Bottom control bar
        val backBtn = styledButton("←", surface2, textMain) {
            if (web.canGoBack()) web.goBack() else showHome()
        }
        roomBtn = styledButton("Room", if (room.isEmpty() && roomName.isEmpty()) accent else surface2, if (room.isEmpty() && roomName.isEmpty()) accentInk else textMain) {
            askRoom()
        }
        val sendPageBtn = styledButton("Send Page", surface2, textMain) {
            val curUrl = web.url
            if (room.isEmpty() && roomName.isEmpty()) {
                toast("Join a room first")
                askRoom()
            } else if (!connected) {
                toast("Not connected yet — wait for room to connect")
            } else if (curUrl.isNullOrEmpty() || !curUrl.startsWith("http")) {
                toast("Open a website or video page first")
            } else {
                val title = web.title?.take(80)?.ifBlank { curUrl } ?: curUrl
                val ok = send(
                    JSONObject()
                        .put("t", "video")
                        .put("url", curUrl)
                        .put("meta", JSONObject().put("title", title).put("source", "android"))
                        .toString()
                )
                if (ok) {
                    appendChat("• You sent page: $title")
                    send(
                        JSONObject()
                            .put("t", "chat")
                            .put("text", "shared page: $title")
                            .toString()
                    )
                    toast("Sent page to friend!")
                } else {
                    toast("Send failed — reconnecting…")
                    connect()
                }
            }
        }
        val resyncBtn = styledButton("Sync", surface2, accent) {
            forceResync()
        }
        chatBtn = styledButton("Chat", surface2, textMain) {
            showChatDialog()
        }

        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(surface)
            setPadding(dp(6), dp(6), dp(6), dp(8))
            gravity = Gravity.CENTER_VERTICAL
            addView(backBtn, LinearLayout.LayoutParams(dp(42), dp(40)).apply { marginEnd = dp(4) })
            addView(roomBtn, LinearLayout.LayoutParams(0, dp(40), 1f).apply { marginEnd = dp(4) })
            addView(sendPageBtn, LinearLayout.LayoutParams(0, dp(40), 1.3f).apply { marginEnd = dp(4) })
            addView(resyncBtn, LinearLayout.LayoutParams(0, dp(40), 0.9f).apply { marginEnd = dp(4) })
            addView(chatBtn, LinearLayout.LayoutParams(0, dp(40), 0.9f))
        }

        web = WebView(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bgDark)
            fitsSystemWindows = true
            addView(top)
            addView(progressBar, LinearLayout.LayoutParams(-1, dp(2)))
            addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
            addView(statusBar)
            addView(bottom)
        }
        setContentView(root)

        setupWeb()
        if ((room.isNotEmpty() || roomName.isNotEmpty()) && server.startsWith("http")) {
            connect()
        }
        if (!handleIncomingIntent(intent)) {
            showHome()
        }
        checkForApkUpdate(silent = true)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(incoming: Intent?): Boolean {
        if (incoming?.action != Intent.ACTION_SEND || incoming.type != "text/plain") return false
        val shared = incoming.getStringExtra(Intent.EXTRA_TEXT)?.trim() ?: return false
        val urlMatch = Regex("https?://\\S+", RegexOption.IGNORE_CASE).find(shared)?.value ?: return false
        val uri = runCatching { Uri.parse(urlMatch) }.getOrNull() ?: return false
        val sharedRoom = uri.getQueryParameter("room")
        if (!sharedRoom.isNullOrBlank()) {
            server = "${uri.scheme}://${uri.authority}"
            room = sharedRoom
            roomName = ""
            getPreferences(MODE_PRIVATE).edit()
                .putString("server", server)
                .putString("room", room)
                .putString("roomName", "")
                .apply()
            connect()
            showHome()
            toast("Joined invite link! Tap Room to enter password if locked.")
            return true
        }
        open(urlMatch)
        toast("Opened shared link in Watch Party")
        return true
    }

    private fun setupWeb() {
        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        s.loadWithOverviewMode = true
        s.useWideViewPort = true
        s.builtInZoomControls = true
        s.displayZoomControls = false
        s.allowContentAccess = true
        s.javaScriptCanOpenWindowsAutomatically = false
        // Block target=_blank popup ad tabs
        s.setSupportMultipleWindows(true)

        // Strip `; wv` so embedded players (like Cinejoy) don't reject the WebView browser.
        val defaultUa = s.userAgentString ?: ""
        val cleanUa = defaultUa
            .replace("; wv", "")
            .replace(Regex("Version/\\d+\\.\\d+\\s*"), "")
        if (cleanUa.isNotBlank()) s.userAgentString = cleanUa

        // Third-party cookies are essential for cross-domain embedded players!
        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(web, true)

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val uri = r.url ?: return true
                val scheme = uri.scheme?.lowercase() ?: ""
                if (scheme !in listOf("http", "https")) return true

                // Optional top-frame ad redirect shield when tapping Play on streaming sites
                if (blockRedirects && r.isForMainFrame && r.isRedirect.not()) {
                    val curHost = runCatching { Uri.parse(v.url).host?.lowercase() ?: "" }.getOrDefault("")
                    val destHost = uri.host?.lowercase() ?: ""
                    if (isLikelyAdDomain(destHost) && destHost != curHost) {
                        toast("Blocked ad redirect ($destHost)")
                        return true
                    }
                }
                return false
            }

            override fun onPageStarted(v: WebView, url: String, icon: Bitmap?) {
                if (!url.startsWith("data:")) {
                    address.setText(url)
                } else {
                    address.setText("")
                }
                // Only clear tracked video frames on real top-level http navigations
                if (url.startsWith("http")) {
                    frames.clear()
                    activeFrameId = null
                    manualFrameLock = false
                    updateStatusBar()
                }
            }

            override fun onPageFinished(v: WebView, url: String) {
                progressBar.visibility = View.GONE
                cookies.flush()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame != true) return
                val failedUrl = request.url?.toString() ?: ""
                val host = request.url?.host ?: failedUrl
                val desc = error?.description?.toString() ?: "Connection error"
                progressBar.visibility = View.GONE
                showLoadError(failedUrl, host, desc)
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                toast("Blocked popup ad")
                return false
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                // Critical for Local Movie & Subtitle file pickers inside the WebView!
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback

                val accept = params?.acceptTypes?.filter { it.isNotBlank() } ?: emptyList()
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = when {
                        accept.size == 1 && accept[0].startsWith("video/") -> "video/*"
                        accept.any { it.contains("video") } -> "video/*"
                        else -> "*/*"
                    }
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
                }
                return try {
                    @Suppress("DEPRECATION")
                    startActivityForResult(Intent.createChooser(intent, "Select file"), REQ_FILE_CHOOSER)
                    true
                } catch (_: Exception) {
                    filePathCallback = null
                    toast("Could not open file picker")
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                val req = request ?: return
                val originHost = req.origin?.host?.lowercase() ?: ""
                val serverHost = runCatching { Uri.parse(server).host?.lowercase() ?: "" }.getOrDefault("")
                val isOwnServer = originHost.isNotEmpty() && (originHost == serverHost || originHost == "localhost" || originHost == "127.0.0.1")

                val wantsMic = req.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                val wantsDrm = req.resources.contains(PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID)

                if (wantsMic && isOwnServer) {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        val grant = req.resources.filter {
                            it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID
                        }.toTypedArray()
                        req.grant(grant)
                    } else {
                        pendingMicRequest = req
                        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC_PERMISSION)
                    }
                } else if (wantsDrm) {
                    req.grant(arrayOf(PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID))
                } else {
                    req.deny()
                }
            }

            override fun onShowCustomView(view: View, cb: CustomViewCallback) {
                fullView = view
                fullCallback = cb
                (window.decorView as FrameLayout).addView(
                    view,
                    FrameLayout.LayoutParams(-1, -1)
                )
            }

            override fun onHideCustomView() {
                fullView?.let { (window.decorView as FrameLayout).removeView(it) }
                fullView = null
                fullCallback = null
            }
        }

        if (
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        ) {
            statusText.text = "Update Android System WebView from Play Store"
            return
        }

        WebViewCompat.addWebMessageListener(
            web,
            "wpBridge",
            setOf("*")
        ) { _, message, _, _, reply ->
            val m = runCatching { JSONObject(message.data ?: "") }.getOrNull()
                ?: return@addWebMessageListener

            when (m.optString("t")) {
                "hello" -> handleFrameHello(m, reply)
                "gone" -> {
                    val fid = m.optString("frameId")
                    frames.remove(fid)
                    if (activeFrameId == fid) {
                        activeFrameId = null
                        manualFrameLock = false
                        chooseBestFrame()
                    }
                    updateStatusBar()
                }
                "blocked" -> {
                    if (m.optString("frameId") == activeFrameId) {
                        toast("Tap play on the video to join sync")
                    }
                }
                "ping" -> {
                    if (m.optString("frameId") == activeFrameId || activeFrameId == null) {
                        send(JSONObject().put("t", "ping").put("c", m.optLong("c")).toString())
                    }
                }
                "ctl" -> {
                    if (m.optString("frameId") == activeFrameId) {
                        send(
                            JSONObject()
                                .put("t", "ctl")
                                .put("playing", m.optBoolean("playing"))
                                .put("time", m.optDouble("time", 0.0))
                                .put("rate", m.optDouble("rate", 1.0))
                                .put("at", m.optLong("at", System.currentTimeMillis()))
                                .toString()
                        )
                    }
                }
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

    private fun handleFrameHello(m: JSONObject, reply: JavaScriptReplyProxy) {
        val fid = m.optString("frameId")
        if (fid.isEmpty()) return
        val now = System.currentTimeMillis()

        val existing = frames[fid]
        val wasNew = existing == null
        val vf = VideoFrame(
            frameId = fid,
            reply = reply,
            host = m.optString("host", "embed"),
            seconds = m.optInt("seconds", 0),
            time = m.optInt("time", 0),
            area = m.optInt("area", 0),
            paused = m.optBoolean("paused", true),
            lastSeen = now
        )
        frames[fid] = vf

        // Drop stale frames silent for >12s
        val it = frames.entries.iterator()
        while (it.hasNext()) {
            val e = it.next()
            if (e.key != fid && now - e.value.lastSeen > 12000) {
                if (activeFrameId == e.key) {
                    activeFrameId = null
                    manualFrameLock = false
                }
                it.remove()
            }
        }

        val prevActive = activeFrameId
        if (!manualFrameLock) chooseBestFrame()

        if (activeFrameId == fid && (wasNew || prevActive != fid)) {
            sendToFrame(reply, JSONObject().put("t", "active").put("frameId", fid).toString())
            lastState?.let { sendToFrame(reply, it) }
            if (vf.seconds > 60) {
                toast("Synced movie (${fmtDur(vf.seconds)}) on ${vf.host}")
            }
        }
        updateStatusBar()
    }

    private fun chooseBestFrame() {
        val best = frames.values.maxWithOrNull(
            compareBy<VideoFrame>(
                { if (it.seconds > 60) 1 else 0 },
                { it.seconds },
                { it.area }
            )
        )
        val nextId = best?.frameId
        if (nextId != activeFrameId) {
            activeFrameId = nextId
            broadcastActiveFrame()
        }
    }

    private fun broadcastActiveFrame() {
        val active = activeFrameId ?: return
        val msg = JSONObject().put("t", "active").put("frameId", active).toString()
        val it = frames.entries.iterator()
        while (it.hasNext()) {
            val entry = it.next()
            val ok = sendToFrame(entry.value.reply, msg)
            if (!ok) it.remove()
        }
        lastState?.let { st -> frames[active]?.let { sendToFrame(it.reply, st) } }
    }

    private fun sendToFrame(proxy: JavaScriptReplyProxy, text: String): Boolean {
        return try {
            proxy.postMessage(text)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun forceResync() {
        val id = activeFrameId
        val vf = id?.let { frames[it] }
        if (vf == null) {
            toast("No video detected yet — start playing the movie first")
            return
        }
        broadcastActiveFrame()
        sendToFrame(vf.reply, JSONObject().put("t", "resync").toString())
        lastState?.let { sendToFrame(vf.reply, it) }
        toast("Resynced with room!")
    }

    private fun displayRoomLabel(): String = roomName.ifBlank { if (room.isNotBlank()) room else "" }

    private fun showSyncMenu() {
        val items = mutableListOf<String>()
        val actions = mutableListOf<() -> Unit>()

        items.add("Create / join room")
        actions.add { askRoom() }

        items.add("Play Stone · Paper · Scissors (10s)")
        actions.add { hapticTap(); startRpsFromNative() }

        items.add("Movie Trivia Blitz (10s quiz)")
        actions.add { hapticTap(); startTriviaFromNative() }

        items.add("Spin the Movie Wheel")
        actions.add { hapticTap(); showWheelDialog() }

        items.add("Rate tonight's movie (1–5 ★)")
        actions.add { showRateDialog() }

        items.add("Set movie mood (now: ${myVibe.replaceFirstChar { it.uppercase() }})")
        actions.add { showVibeDialog() }

        items.add(if (sleepMinutesLeft > 0) "Sleep timer (${sleepMinutesLeft}m left)" else "Sleep timer (auto-pause)")
        actions.add { showSleepTimerDialog() }

        items.add(if (handRaised) "Lower hand" else "Raise hand ✋")
        actions.add {
            hapticTap()
            handRaised = !handRaised
            if (connected) send(JSONObject().put("t", "hand-raise").put("raised", handRaised).toString())
            toast(if (handRaised) "Hand raised ✋" else "Hand lowered")
        }

        items.add("Force resync video now")
        actions.add { hapticTap(); forceResync() }

        items.add("Share invite link")
        actions.add {
            if (room.isEmpty() && roomName.isEmpty()) toast("Join a room first")
            else {
                val invite = if (room.isNotEmpty()) "${server.removeSuffix("/")}/?room=${Uri.encode(room)}" else server
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Watch Party Invite", invite))
                val label = displayRoomLabel().ifBlank { "Movie Night" }
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, "Join my Watch Party \"$label\": $invite")
                }
                startActivity(Intent.createChooser(shareIntent, "Share Watch Party invite"))
            }
        }

        items.add("Share chat summary")
        actions.add { shareSummary() }

        items.add("Save current page as Favorite")
        actions.add {
            val cur = web.url ?: ""
            if (!cur.startsWith("http")) {
                toast("Open a working website first")
            } else {
                favoriteUrl = cur
                getPreferences(MODE_PRIVATE).edit().putString("favoriteUrl", favoriteUrl).apply()
                toast("Saved as Favorite!")
            }
        }

        if (lanSharingUrl == null) {
            items.add("Share movie on Wi-Fi (LAN lossless)")
            actions.add {
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "video/*"
                }
                @Suppress("DEPRECATION")
                startActivityForResult(Intent.createChooser(intent, "Pick movie for Wi-Fi LAN"), REQ_LAN_FILE)
            }
        } else {
            items.add("Stop Wi-Fi LAN sharing")
            actions.add {
                lanServer.stop()
                lanSharingUrl = null
                toast("Stopped Wi-Fi LAN server")
            }
        }

        items.add("Open Full Web App (Audio Studio, Recap & Diary)")
        actions.add {
            val url = if (room.isNotEmpty()) "${server.removeSuffix("/")}/?room=${Uri.encode(room)}" else server.removeSuffix("/")
            open(url)
        }

        items.add("Privacy & Safety")
        actions.add { showPrivacyDialog() }

        items.add("Feedback Insights")
        actions.add { open("${server.removeSuffix("/")}/feedback") }

        items.add("Speakerphone boost: ${if (speakerForced) "ON (loud)" else "AUTO"}")
        actions.add {
            speakerForced = !speakerForced
            runCatching {
                audioManager.mode = AudioManager.MODE_NORMAL
                @Suppress("DEPRECATION")
                audioManager.isSpeakerphoneOn = speakerForced
            }
            toast(if (speakerForced) "Audio forced to loud speaker mode" else "Audio set to automatic")
        }

        items.add("Ad-redirect shield: ${if (blockRedirects) "ON" else "OFF"}")
        actions.add {
            blockRedirects = !blockRedirects
            getPreferences(MODE_PRIVATE).edit().putBoolean("blockRedirects", blockRedirects).apply()
            toast("Ad-redirect shield ${if (blockRedirects) "enabled" else "disabled"}")
        }

        items.add("Check for APK update")
        actions.add { checkForApkUpdate(silent = false) }

        if (frames.isNotEmpty()) {
            frames.values.forEach { vf ->
                val mark = if (vf.frameId == activeFrameId) "✓ " else "   "
                items.add("${mark}Use video: ${vf.host} (${fmtDur(vf.seconds)})")
                actions.add {
                    activeFrameId = vf.frameId
                    manualFrameLock = true
                    broadcastActiveFrame()
                    toast("Switched sync to ${vf.host}")
                    updateStatusBar()
                }
            }
        }

        val label = displayRoomLabel()
        AlertDialog.Builder(this)
            .setTitle(if (label.isNotEmpty()) label else "Watch Party Menu")
            .setItems(items.toTypedArray()) { _, which -> actions[which]() }
            .show()
    }

    private fun updateStatusBar() {
        val active = activeFrameId?.let { frames[it] }
        val dotColor = when {
            !connected -> bad
            active != null -> good
            else -> warn
        }
        (statusDot.background as? GradientDrawable)?.setColor(dotColor)

        val label = displayRoomLabel()
        statusText.text = when {
            label.isEmpty() -> "No room yet — tap Room to start"
            !connected -> "Connecting to $label…"
            active != null -> "Synced • ${active.host} (${fmtDur(active.seconds)}) • $peerCount live"
            else -> "$label ($peerCount live) • Press play on a video"
        }

        chatBtn.text = if (unreadChat > 0) "Chat ($unreadChat)" else "Chat"
        roomBtn.text = if (label.isNotEmpty()) label.take(8) else "Room"
    }

    private fun showLoadError(failedUrl: String, host: String, desc: String) {
        val safeHost = TextUtils.htmlEncode(host)
        val safeDesc = TextUtils.htmlEncode(desc)
        val safeUrl = TextUtils.htmlEncode(failedUrl)
        val searchUrl = TextUtils.htmlEncode("https://www.google.com/search?q=${Uri.encode(host.replace(".", " "))}")
        val html = """
            <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
            <style>
              body{margin:0;padding:24px 16px;font:15px/1.5 system-ui,sans-serif;background:#0b0d12;color:#f3f5f8}
              .card{background:#12151c;border:1px solid #2a3142;border-radius:12px;padding:16px}
              h2{margin:0 0 8px;font-size:18px;color:#f43f5e}
              p{margin:8px 0;color:#98a1b5;font-size:14px}
              code{color:#f5c451;word-break:break-all}
              .btn{display:block;width:100%;box-sizing:border-box;text-align:center;text-decoration:none;background:#f5c451;color:#101319;font-weight:700;padding:12px;border-radius:9px;margin-top:10px}
              .btn.sec{background:#181c26;color:#f3f5f8;border:1px solid #2a3142}
            </style></head><body>
              <div class="card">
                <h2>Could not reach $safeHost</h2>
                <p>Error: <code>$safeDesc</code></p>
                <p>If this is <b>ERR_NAME_NOT_RESOLVED</b>:</p>
                <p>1. The site's domain may have changed — search for the current URL below.<br>
                   2. Your mobile ISP may be blocking the domain — try Android Settings → Network &amp; Internet → <b>Private DNS</b> → <code>dns.google</code> or <code>one.one.one.one</code>.</p>
                <a class="btn" href="$searchUrl">Search on Google</a>
                <a class="btn sec" href="$safeUrl">Retry</a>
              </div>
            </body></html>
        """.trimIndent()
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    private fun showHome() {
        val label = displayRoomLabel()
        val roomLabel = TextUtils.htmlEncode(if (label.isNotEmpty()) label else "Not in a room")
        val roomStateColor = when {
            label.isEmpty() -> "#98a2b7"
            connected -> "#2dd4a0"
            else -> "#f59e0b"
        }
        val baseWeb = if (room.isNotEmpty()) {
            "${server.removeSuffix("/")}/?room=${Uri.encode(room)}"
        } else {
            server.removeSuffix("/")
        }
        val sep = if (baseWeb.contains("?")) "&" else "?"
        val localUrl = TextUtils.htmlEncode("$baseWeb${sep}mode=local")
        val streamUrl = TextUtils.htmlEncode("$baseWeb${sep}mode=stream")
        val linkUrl = TextUtils.htmlEncode("$baseWeb${sep}mode=link")
        val feedbackUrl = TextUtils.htmlEncode("${server.removeSuffix("/")}/feedback")
        val privacyUrl = TextUtils.htmlEncode("${server.removeSuffix("/")}/privacy")
        val siteTarget = if (favoriteUrl.startsWith("http")) favoriteUrl else "https://www.google.com/search?q=cinejoy"
        val siteSub = if (favoriteUrl.startsWith("http")) {
            runCatching { Uri.parse(favoriteUrl).host ?: "Saved site" }.getOrDefault("Saved site")
        } else {
            "Search or enter site URL"
        }
        val safeSite = TextUtils.htmlEncode(siteTarget)
        val safeSiteSub = TextUtils.htmlEncode(siteSub)

        val html = """
            <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
            <style>
              *{box-sizing:border-box}
              body{margin:0;padding:18px 14px 24px;font:14px/1.45 -apple-system,system-ui,sans-serif;background:radial-gradient(circle at 80% 0%,rgba(245,196,81,0.14),transparent 46%),#080a0e;color:#f4f6fa;min-height:100vh}
              .head{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:8px}
              .brand{display:flex;align-items:center;gap:8px;font-size:19px;font-weight:800;letter-spacing:-0.02em}
              .mark{width:26px;height:26px;border-radius:7px;background:#f5c451;color:#101319;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:900}
              .ver{font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(245,196,81,0.14);color:#f5c451;font-family:ui-monospace,monospace;font-weight:700}
              .pill{padding:4px 10px;border-radius:99px;background:#141821;border:1px solid #2a3142;color:$roomStateColor;font-size:11px;font-weight:700;max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
              .hero{margin:4px 0 14px}
              .hero h1{margin:0 0 4px;font-size:21px;font-weight:800;letter-spacing:-0.02em}
              .hero p{margin:0;font-size:12.5px;color:#98a2b7}
              .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
              .card{display:flex;flex-direction:column;gap:8px;text-decoration:none;color:#f4f6fa;background:#12151c;border:1px solid #242b3b;border-radius:14px;padding:13px}
              .card.featured{grid-column:1 / -1;flex-direction:row;align-items:center;border-color:rgba(245,196,81,0.52);background:linear-gradient(135deg,rgba(245,196,81,0.14),rgba(18,21,28,0.94))}
              .ico{width:38px;height:38px;border-radius:10px;background:#1e2433;display:flex;align-items:center;justify-content:center;font-size:18px;flex:none}
              .card.featured .ico{background:#f5c451;color:#101319}
              .txt strong{display:block;font-size:13.5px;font-weight:700}
              .txt span{display:block;font-size:11.5px;color:#98a2b7;margin-top:2px}
              .quick{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}
              .qbtn{display:block;text-align:center;text-decoration:none;padding:10px 8px;border-radius:10px;background:#141821;border:1px solid #2a3142;color:#f4f6fa;font-size:12px;font-weight:600}
              .tip{margin:14px 4px 0;font-size:12px;color:#8c96ab;text-align:center;line-height:1.5}
              .tip b{color:#f5c451}
            </style></head><body>
              <div class="head">
                <div class="brand"><span class="mark">▶</span>Watch Party<span class="ver">4.0</span></div>
                <span class="pill">$roomLabel</span>
              </div>
              <div class="hero">
                <h1>What are we watching?</h1>
                <p>No room codes needed — join with the same room name &amp; password.</p>
              </div>
              <div class="grid">
                <a class="card featured" href="$localUrl">
                  <div class="ico">🎬</div>
                  <div class="txt"><strong>Both Have the File</strong><span>Best 4K quality · Zero buffering + voice studio</span></div>
                </a>
                <a class="card" href="$streamUrl">
                  <div class="ico">📡</div>
                  <div class="txt"><strong>Stream to Friend</strong><span>Only you need the file</span></div>
                </a>
                <a class="card" href="$linkUrl">
                  <div class="ico">▶</div>
                  <div class="txt"><strong>YouTube &amp; Links</strong><span>Paste URL · Auto ad-pause</span></div>
                </a>
                <a class="card" href="$safeSite">
                  <div class="ico">📺</div>
                  <div class="txt"><strong>Streaming Sites</strong><span>$safeSiteSub</span></div>
                </a>
                <a class="card" href="${TextUtils.htmlEncode(baseWeb)}">
                  <div class="ico">✨</div>
                  <div class="txt"><strong>Full Web App</strong><span>Trivia, Wheel, Diary &amp; EQ</span></div>
                </a>
              </div>
              <div class="quick">
                <a class="qbtn" href="$feedbackUrl">★ Send Feedback</a>
                <a class="qbtn" href="$privacyUrl">🔒 Privacy &amp; Safety</a>
              </div>
              <p class="tip">Tap <b>Room</b> below for your Room Name &amp; Password.<br>Tap the status bar → <b>Menu</b> for <b>Stone·Paper·Scissors</b>, <b>Trivia Blitz</b>, <b>Movie Wheel</b>, <b>Rate Movie</b>, &amp; <b>Sleep Timer</b>.</p>
            </body></html>
        """.trimIndent()
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    private fun open(text: String) {
        val raw = text.trim()
        if (raw.isEmpty()) return

        val url = when {
            raw.startsWith("http://", ignoreCase = true) || raw.startsWith("https://", ignoreCase = true) -> raw
            // Looks like a domain/path (no spaces and has a dot, e.g. cinejoy.lol/movie/123)
            !raw.contains(' ') && raw.contains('.') && !raw.startsWith(".") -> "https://$raw"
            // Otherwise treat it as a Google search query!
            else -> "https://www.google.com/search?q=${Uri.encode(raw)}"
        }
        web.loadUrl(url)
    }

    private fun askRoom() {
        val prefs = getPreferences(MODE_PRIVATE)
        var pendingInviteId = room

        val inviteInput = EditText(this).apply {
            hint = "Optional: paste friend's invite link"
            setSingleLine()
        }
        val nameInput = EditText(this).apply {
            hint = "Your name"
            setSingleLine()
            setText(displayName)
        }
        val roomNameInput = EditText(this).apply {
            hint = "Room name (e.g. Friday Movie Night)"
            setSingleLine()
            setText(roomName)
        }
        val pwdInput = EditText(this).apply {
            hint = "Password (optional)"
            setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(roomPassword)
        }
        val serverInput = EditText(this).apply {
            hint = "Server URL (https://...)"
            setSingleLine()
            setText(server)
        }

        // Auto-parse invite link if user pastes one into the top box
        inviteInput.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) {
                val raw = s?.toString()?.trim() ?: return
                runCatching {
                    val u = Uri.parse(raw)
                    if (u.scheme == "http" || u.scheme == "https") {
                        val origin = "${u.scheme}://${u.authority}"
                        serverInput.setText(origin)
                        u.getQueryParameter("room")?.let { if (it.isNotEmpty()) pendingInviteId = it }
                    }
                }
            }
        })

        // Typing a new room name clears stale invite ID so routing uses Room Name + Password
        roomNameInput.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) {
                if (inviteInput.text.isNullOrBlank()) pendingInviteId = ""
            }
        })

        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(4))
            addView(inviteInput)
            addView(nameInput)
            addView(roomNameInput)
            addView(pwdInput)
            addView(serverInput)
        }

        val submit = { action: String ->
            server = serverInput.text.toString().trim().removeSuffix("/")
            roomName = roomNameInput.text.toString().trim().ifEmpty { "Movie Night" }
            room = if (action == "create") "" else pendingInviteId
            roomPassword = pwdInput.text.toString()
            displayName = nameInput.text.toString().trim().ifEmpty { "Android" }

            prefs.edit()
                .putString("server", server)
                .putString("room", room)
                .putString("roomName", roomName)
                .putString("name", displayName)
                .apply()

            cancelRetry()
            lastState = null
            connected = false
            socket?.cancel()
            socket = null
            updateStatusBar()
            connect(action)
            if (web.url?.startsWith("data:") == true) showHome()
        }

        AlertDialog.Builder(this)
            .setTitle("Watch Party Room")
            .setView(box)
            .setPositiveButton("Join") { _, _ -> submit("auto") }
            .setNeutralButton("Create New") { _, _ -> submit("create") }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showChatDialog() {
        unreadChat = 0
        updateStatusBar()

        val logText = buildString {
            if (pinnedNote.isNotBlank()) append("📌 Pinned: $pinnedNote\n\n")
            append(if (chatHistory.isEmpty()) "No messages yet. Try /roll, /flip, /rps, or tap an emoji!" else chatHistory.joinToString("\n"))
        }
        val logView = TextView(this).apply {
            text = logText
            textSize = 14f
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }
        chatLogView = logView

        val scroll = ScrollView(this).apply {
            addView(logView)
        }

        // Quick reaction bursts + RPS + Raise hand row
        val reactRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(4), dp(8), dp(2))
            for (em in listOf("😂", "❤️", "🔥", "👏")) {
                val b = styledButton(em, surface2, textMain) {
                    if (connected) {
                        send(JSONObject().put("t", "reaction-burst").put("emoji", em).toString())
                        toast("Sent $em")
                    } else toast("Join a room first")
                }
                addView(b, LinearLayout.LayoutParams(0, dp(34), 1f).apply { marginEnd = dp(4) })
            }
            val rpsBtn = styledButton("RPS", accent, accentInk) {
                chatDialog?.dismiss()
                startRpsFromNative()
            }
            addView(rpsBtn, LinearLayout.LayoutParams(0, dp(34), 1.2f))
        }

        val input = EditText(this).apply {
            hint = "Message or /rps /trivia /wheel /rate /roll"
            setSingleLine()
        }
        val sendBtn = styledButton("Send", accent, accentInk) {
            val txt = input.text.toString().trim()
            if (txt.isEmpty()) return@styledButton
            input.setText("")
            when {
                txt.equals("/rps", ignoreCase = true) -> {
                    chatDialog?.dismiss()
                    startRpsFromNative()
                }
                txt.equals("/trivia", ignoreCase = true) -> {
                    chatDialog?.dismiss()
                    startTriviaFromNative()
                }
                txt.equals("/wheel", ignoreCase = true) -> {
                    chatDialog?.dismiss()
                    showWheelDialog()
                }
                txt.equals("/rate", ignoreCase = true) -> {
                    chatDialog?.dismiss()
                    showRateDialog()
                }
                txt.equals("/sleep", ignoreCase = true) -> {
                    chatDialog?.dismiss()
                    showSleepTimerDialog()
                }
                txt.equals("/hand", ignoreCase = true) -> {
                    handRaised = !handRaised
                    if (connected) send(JSONObject().put("t", "hand-raise").put("raised", handRaised).toString())
                    toast(if (handRaised) "Hand raised ✋" else "Hand lowered")
                }
                txt.equals("/shrug", ignoreCase = true) -> sendChatOrLocal("¯\\_(ツ)_/¯")
                txt.equals("/flip", ignoreCase = true) -> sendChatOrLocal("flipped a coin → ${if (Math.random() < 0.5) "Heads" else "Tails"}")
                txt.startsWith("/roll", ignoreCase = true) -> {
                    val sides = txt.substringAfter(" ", "6").toIntOrNull()?.coerceIn(2, 1000) ?: 6
                    val n = 1 + (Math.random() * sides).toInt()
                    sendChatOrLocal("rolled a d$sides → $n")
                }
                else -> sendChatOrLocal(txt)
            }
        }
        val inputRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(4), dp(8), dp(4))
            addView(input, LinearLayout.LayoutParams(0, -2, 1f))
            addView(sendBtn, lpWrap(marginStart = 6))
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(scroll, LinearLayout.LayoutParams(-1, dp(220)))
            addView(reactRow)
            addView(inputRow)
        }

        val label = displayRoomLabel()
        chatDialog = AlertDialog.Builder(this)
            .setTitle(if (label.isNotEmpty()) "Chat • $label" else "Chat")
            .setView(container)
            .setPositiveButton("Close") { _, _ ->
                chatDialog = null
                chatLogView = null
            }
            .setOnDismissListener {
                chatDialog = null
                chatLogView = null
            }
            .show()
    }

    private fun sendChatOrLocal(txt: String) {
        if (!connected) {
            appendChat("$displayName: $txt")
            toast("Not connected to a room")
        } else {
            send(JSONObject().put("t", "chat").put("text", txt).toString())
        }
    }

    private fun cancelRetry() {
        pendingRetry?.let { web.removeCallbacks(it) }
        pendingRetry = null
    }

    private fun connect(joinAction: String = "auto") {
        cancelRetry()
        if ((room.isEmpty() && roomName.isEmpty()) || (!server.startsWith("https://") && !server.startsWith("http://") && !server.startsWith("wss://") && !server.startsWith("ws://"))) {
            updateStatusBar()
            return
        }

        val wsServer = server
            .replaceFirst("https://", "wss://")
            .replaceFirst("http://", "ws://")
            .removeSuffix("/")

        val request = runCatching {
            Request.Builder().url(wsServer).build()
        }.getOrNull() ?: run {
            toast("Invalid server URL")
            return
        }

        val label = displayRoomLabel().ifBlank { "room" }
        statusText.text = "Connecting to $label…"

        socket = client.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(ws: WebSocket, response: Response) = ui(ws) {
                    connected = true
                    send(
                        JSONObject()
                            .put("t", "join")
                            .put("room", room)
                            .put("roomName", roomName)
                            .put("action", if (room.isNotEmpty()) "auto" else joinAction)
                            .put("name", displayName)
                            .put("kind", "android")
                            .put("clientId", clientId)
                            .put("password", roomPassword)
                            .put("initialPassword", if (joinAction == "create") roomPassword else "")
                            .toString()
                    )
                    broadcastActiveFrame()
                    activeFrameId?.let { id ->
                        frames[id]?.let { sendToFrame(it.reply, "{\"t\":\"open\"}") }
                    }
                    updateStatusBar()
                    if (web.url?.startsWith("data:") == true) showHome()
                }

                override fun onMessage(ws: WebSocket, text: String) = ui(ws) {
                    receive(text)
                }

                override fun onClosed(ws: WebSocket, code: Int, reason: String) = ui(ws) {
                    connected = false
                    updateStatusBar()
                    retry(ws)
                }

                override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) = ui(ws) {
                    connected = false
                    statusText.text = "Reconnecting… (${t.message ?: "offline"})"
                    retry(ws)
                }
            }
        )
    }

    private fun receive(text: String) {
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return

        when (m.optString("t")) {
            "welcome" -> {
                m.optString("room").takeIf { it.isNotBlank() }?.let {
                    room = it
                    getPreferences(MODE_PRIVATE).edit().putString("room", it).apply()
                }
                m.optJSONObject("settings")?.optString("title")?.takeIf { it.isNotBlank() }?.let {
                    roomName = it
                    getPreferences(MODE_PRIVATE).edit().putString("roomName", it).apply()
                }
                m.optJSONObject("pinnedMsg")?.let { pin ->
                    pinnedNote = "${pin.optString("name")}: ${pin.optString("text")}"
                }
                m.optJSONArray("peers")?.let { peerCount = it.length() }
                m.optJSONObject("state")?.let {
                    val stateJson = it.toString()
                    lastState = stateJson
                    forwardToActive(stateJson)
                }
                m.optJSONObject("rps")?.let { rps ->
                    if (rps.optString("status") == "picking") showRpsPickingDialog(rps)
                }
                updateStatusBar()
                if (web.url?.startsWith("data:") == true) showHome()
            }

            "peers" -> {
                m.optJSONArray("peers")?.let { peerCount = it.length() }
                m.optJSONObject("settings")?.optString("title")?.takeIf { it.isNotBlank() }?.let {
                    roomName = it
                    getPreferences(MODE_PRIVATE).edit().putString("roomName", it).apply()
                }
                updateStatusBar()
            }

            "chat" -> {
                val sender = m.optString("name", "")
                val body = m.optString("text", "")
                val line = if (sender == "•") body else "$sender: $body"
                appendChat(line)
                if (chatDialog?.isShowing != true) {
                    unreadChat++
                    if (sender != "•") toast(line)
                }
                updateStatusBar()
            }

            "msg-pin" -> {
                val pin = m.optJSONObject("pin")
                pinnedNote = if (pin != null) "${pin.optString("name")}: ${pin.optString("text")}" else ""
            }

            "reaction-burst" -> {
                val em = m.optString("emoji", "🔥")
                val who = m.optString("name", "Friend")
                toast("$who $em")
            }

            "intermission" -> {
                val mins = m.optInt("minutes", 0)
                val by = m.optString("byName", "Friend")
                toast(if (mins > 0) "Snack Break ($mins min) by $by" else "Snack Break ended — resume!")
            }

            "sfx" -> {
                val sfx = m.optString("name", "")
                val by = m.optString("byName", "Friend")
                if (sfx.isNotBlank()) toast("$by played $sfx")
            }

            "rps" -> {
                m.optJSONObject("rps")?.let { rps ->
                    if (rps.optString("status") == "picking") {
                        showRpsPickingDialog(rps)
                    }
                }
            }

            "rps-result" -> {
                m.optJSONObject("rps")?.let { rps ->
                    showRpsResultDialog(rps)
                }
            }

            "trivia" -> {
                m.optJSONObject("trivia")?.let { tr ->
                    if (tr.optString("status") == "answering") showTriviaDialog(tr)
                }
            }

            "trivia-result" -> {
                m.optJSONObject("trivia")?.let { tr -> showTriviaResultDialog(tr) }
            }

            "wheel-result" -> {
                m.optJSONObject("wheel")?.let { wh ->
                    val win = wh.optString("winner", "Movie")
                    val by = wh.optString("by", "Friend")
                    hapticTap()
                    appendChat("• Movie Wheel ($by): Winner is \"$win\"!")
                    AlertDialog.Builder(this)
                        .setTitle("Movie Wheel Winner")
                        .setMessage("$by spun the wheel and it landed on:\n\n\"$win\"")
                        .setPositiveButton("Spin Again") { _, _ -> showWheelDialog() }
                        .setNegativeButton("Awesome", null)
                        .show()
                }
            }

            "ratings" -> {
                m.optJSONObject("latest")?.let { r ->
                    val stars = r.optInt("stars", 5)
                    val title = r.optString("movieTitle", "Movie")
                    val by = r.optString("by", "Friend")
                    toast("$by rated \"$title\" ${"★".repeat(stars)}")
                }
            }

            "chat-error" -> {
                toast(m.optString("message", "Slow mode active — please wait."))
            }

            "video" -> {
                lastState = null
                val url = m.optString("url")
                val metaTitle = m.optJSONObject("meta")?.optString("title")?.takeIf { it.isNotBlank() } ?: url
                if (url.isNotEmpty()) {
                    appendChat("• Shared page: $metaTitle")
                    if (url != web.url) {
                        toast("Opening shared page…")
                        open(url)
                    } else {
                        toast("Already on that page")
                    }
                }
            }

            "state" -> {
                lastState = text
                forwardToActive(text)
            }

            "peer-status" -> {
                val by = m.optString("byName", "Friend")
                val st = m.optString("status", "")
                val active = m.optBoolean("active", false)
                if (st == "ad" && active) toast("$by has an ad")
                else if (st == "buffering" && active) toast("$by is buffering…")
            }

            "countdown" -> toast("Starting in 3… 2… 1…")

            "kicked" -> {
                toast("Removed from room by ${m.optString("byName", "host")}")
                room = ""
                roomName = ""
                connected = false
                cancelRetry()
                socket?.cancel()
                socket = null
                updateStatusBar()
            }

            "join-error" -> {
                toast(m.optString("message", "Could not join room"))
            }

            "pong" -> forwardToActive(text)
        }
    }

    private fun startRpsFromNative() {
        if (connected && peerCount >= 2) {
            send(JSONObject().put("t", "rps-start").toString())
        } else {
            // Solo/offline preview against House Bot so anyone can play right away!
            val now = System.currentTimeMillis()
            val fake = JSONObject()
                .put("id", "local-$now")
                .put("status", "picking")
                .put("startedBy", displayName)
                .put("endsAt", now + 10000L)
                .put("isLocal", true)
                .put("pickedNames", org.json.JSONArray().put("House Bot"))
            showRpsPickingDialog(fake)
        }
    }

    private fun rpsEmoji(choice: String): String = when (choice) {
        "stone" -> "✊ Stone"
        "paper" -> "✋ Paper"
        "scissors" -> "✌️ Scissors"
        else -> "—"
    }

    private fun rpsBeats(a: String, b: String): Boolean =
        (a == "stone" && b == "scissors") ||
            (a == "scissors" && b == "paper") ||
            (a == "paper" && b == "stone")

    private fun showRpsPickingDialog(rps: JSONObject) {
        val roundId = rps.optString("id")
        val isLocal = rps.optBoolean("isLocal", false)
        val pickedArr = rps.optJSONArray("pickedNames")
        val pickedLabel = if (pickedArr != null && pickedArr.length() > 0) {
            val names = (0 until pickedArr.length()).map { pickedArr.getString(it) }
            "Picked: ${names.joinToString(", ")}"
        } else {
            "Waiting for picks…"
        }

        // If this round dialog is already open, just update picked status text cleanly.
        if (roundId == rpsRoundId && rpsDialog?.isShowing == true) {
            rpsStatusView?.text = pickedLabel
            return
        }

        rpsRoundId = roundId
        localRpsChoice = ""
        rpsTimer?.cancel()
        rpsDialog?.dismiss()

        val timerView = TextView(this).apply {
            text = "10s left"
            setTextColor(accent)
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(6))
        }
        val statusView = TextView(this).apply {
            text = pickedLabel
            setTextColor(textMuted)
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(10))
        }
        rpsStatusView = statusView

        val resolveLocal = {
            rpsTimer?.cancel()
            val opts = listOf("stone", "paper", "scissors")
            val botChoice = opts[(Math.random() * opts.size).toInt()]
            val picks = org.json.JSONArray()
            if (localRpsChoice.isNotEmpty()) {
                picks.put(JSONObject().put("name", displayName).put("choice", localRpsChoice))
            }
            picks.put(JSONObject().put("name", "House Bot").put("choice", botChoice))
            val headline = when {
                localRpsChoice.isEmpty() -> "House Bot wins — time ran out!"
                localRpsChoice == botChoice -> "It's a draw! Rematch?"
                rpsBeats(localRpsChoice, botChoice) -> "$displayName wins — you get to decide!"
                else -> "House Bot wins — try again!"
            }
            val result = JSONObject()
                .put("headline", headline)
                .put("picks", picks)
            showRpsResultDialog(result)
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(4), dp(4), dp(4), dp(8))
            for ((key, label) in listOf("stone" to "✊ Stone", "paper" to "✋ Paper", "scissors" to "✌️ Scissors")) {
                val b = styledButton(label, surface2, textMain) {
                    localRpsChoice = key
                    toast("Locked in $label!")
                    if (isLocal) {
                        resolveLocal()
                    } else {
                        send(JSONObject().put("t", "rps-pick").put("choice", key).toString())
                        statusView.text = "You picked $label! Waiting for others…"
                    }
                }
                addView(b, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(4) })
            }
        }

        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(8))
            addView(timerView)
            addView(statusView)
            addView(btnRow)
        }

        val dlg = AlertDialog.Builder(this)
            .setTitle("Stone · Paper · Scissors (10s)")
            .setView(body)
            .setNegativeButton("Close") { _, _ -> rpsTimer?.cancel() }
            .setOnDismissListener {
                if (rpsRoundId == roundId) {
                    rpsTimer?.cancel()
                    rpsStatusView = null
                }
            }
            .show()
        rpsDialog = dlg

        val remainingMs = (rps.optLong("endsAt", System.currentTimeMillis() + 10000L) - System.currentTimeMillis()).coerceIn(1000L, 10500L)
        rpsTimer = object : CountDownTimer(remainingMs, 250L) {
            override fun onTick(ms: Long) {
                val sec = ((ms + 999L) / 1000L).toInt()
                timerView.text = "${sec}s left"
                timerView.setTextColor(if (sec <= 3) bad else accent)
            }
            override fun onFinish() {
                timerView.text = "Time's up!"
                if (isLocal) resolveLocal()
            }
        }.start()
    }

    private fun showRpsResultDialog(rps: JSONObject) {
        rpsTimer?.cancel()
        rpsDialog?.dismiss()
        rpsRoundId = ""
        val headline = rps.optString("headline", "Round complete!")
        val picksArr = rps.optJSONArray("picks")
        val details = buildString {
            append(headline)
            if (picksArr != null && picksArr.length() > 0) {
                append("\n\n")
                for (i in 0 until picksArr.length()) {
                    val p = picksArr.optJSONObject(i) ?: continue
                    append("• ${p.optString("name")}: ${rpsEmoji(p.optString("choice"))}\n")
                }
            }
        }
        appendChat("• Stone · Paper · Scissors: $headline")
        rpsDialog = AlertDialog.Builder(this)
            .setTitle("Who Gets to Decide?")
            .setMessage(details.trim())
            .setPositiveButton("Play Again") { _, _ -> startRpsFromNative() }
            .setNegativeButton("Done", null)
            .show()
    }

    private fun hapticTap() {
        runCatching { web.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY) }
    }

    private fun startTriviaFromNative() {
        if (connected && peerCount >= 2) {
            send(JSONObject().put("t", "trivia-start").toString())
        } else {
            val bank = listOf(
                Triple("Awards", "First non-English Best Picture winner?", listOf("Roma", "Parasite", "Crouching Tiger", "Amélie") to 1),
                Triple("Sci-Fi", "What color pill wakes Neo in The Matrix?", listOf("Blue", "Red", "Green", "Gold") to 1),
                Triple("Music", "Who scored Interstellar & Inception?", listOf("John Williams", "Hans Zimmer", "Howard Shore", "Elfman") to 1),
                Triple("Animation", "Pixar movie with a balloon-lifted house?", listOf("Inside Out", "Up", "Soul", "Brave") to 1)
            )
            val pick = bank[(Math.random() * bank.size).toInt()]
            val opts = JSONArray()
            pick.third.first.forEach { opts.put(it) }
            val now = System.currentTimeMillis()
            val fake = JSONObject()
                .put("id", "loc-tr-$now")
                .put("status", "answering")
                .put("cat", pick.first)
                .put("q", pick.second)
                .put("opts", opts)
                .put("ans", pick.third.second)
                .put("endsAt", now + 10000L)
                .put("isLocal", true)
            showTriviaDialog(fake)
        }
    }

    private fun showTriviaDialog(tr: JSONObject) {
        val roundId = tr.optString("id")
        if (roundId == triviaRoundId && triviaDialog?.isShowing == true) return
        val isLocal = tr.optBoolean("isLocal", false)
        val correctAns = tr.optInt("ans", -1)
        val optsArr = tr.optJSONArray("opts") ?: JSONArray()
        val opts = (0 until optsArr.length()).map { optsArr.optString(it) }

        triviaRoundId = roundId
        localTriviaChoice = -1
        triviaTimer?.cancel()
        triviaDialog?.dismiss()

        val timerView = TextView(this).apply {
            text = "10s left"
            setTextColor(accent)
            textSize = 18f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(4))
        }
        val qView = TextView(this).apply {
            text = tr.optString("q")
            setTextColor(textMain)
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(4), 0, dp(8))
        }

        val resolveLocal = {
            triviaTimer?.cancel()
            val won = localTriviaChoice == correctAns
            val rightLabel = opts.getOrElse(correctAns) { "" }
            val headline = if (won) "$displayName nailed it! (+100)" else "Answer: $rightLabel"
            showTriviaResultDialog(JSONObject().put("headline", headline).put("opts", optsArr).put("ans", correctAns))
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(8))
            addView(timerView)
            addView(qView)
            opts.forEachIndexed { idx, label ->
                val b = styledButton(label, surface2, textMain) {
                    hapticTap()
                    localTriviaChoice = idx
                    if (isLocal) {
                        resolveLocal()
                    } else {
                        send(JSONObject().put("t", "trivia-answer").put("idx", idx).toString())
                        toast("Locked in: $label")
                    }
                }
                addView(b, LinearLayout.LayoutParams(-1, dp(44)).apply { bottomMargin = dp(6) })
            }
        }

        triviaDialog = AlertDialog.Builder(this)
            .setTitle("Trivia Blitz · ${tr.optString("cat", "Cinema")}")
            .setView(container)
            .setNegativeButton("Close") { _, _ -> triviaTimer?.cancel() }
            .show()

        val remMs = (tr.optLong("endsAt", System.currentTimeMillis() + 10000L) - System.currentTimeMillis()).coerceIn(1000L, 10500L)
        triviaTimer = object : CountDownTimer(remMs, 250L) {
            override fun onTick(ms: Long) {
                val sec = ((ms + 999L) / 1000L).toInt()
                timerView.text = "${sec}s left"
                timerView.setTextColor(if (sec <= 3) bad else accent)
            }
            override fun onFinish() {
                timerView.text = "Time's up!"
                if (isLocal) resolveLocal()
            }
        }.start()
    }

    private fun showTriviaResultDialog(tr: JSONObject) {
        triviaTimer?.cancel()
        triviaDialog?.dismiss()
        triviaRoundId = ""
        val headline = tr.optString("headline", "Round complete!")
        appendChat("• Trivia: $headline")
        triviaDialog = AlertDialog.Builder(this)
            .setTitle("Trivia Result")
            .setMessage(headline)
            .setPositiveButton("Next Question") { _, _ -> startTriviaFromNative() }
            .setNegativeButton("Done", null)
            .show()
    }

    private fun showWheelDialog() {
        val input = EditText(this).apply {
            hint = "Movies separated by commas"
            setText(wheelOptionsCsv)
            setSingleLine()
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(10), dp(20), dp(4))
            addView(input)
        }
        AlertDialog.Builder(this)
            .setTitle("Spin the Movie Wheel")
            .setMessage("Enter 2–12 movie choices separated by commas:")
            .setView(box)
            .setPositiveButton("Spin!") { _, _ ->
                wheelOptionsCsv = input.text.toString().trim().ifEmpty { wheelOptionsCsv }
                val list = wheelOptionsCsv.split(",").map { it.trim() }.filter { it.isNotEmpty() }.take(12)
                if (list.size < 2) return@setPositiveButton toast("Enter at least 2 movies")
                hapticTap()
                if (connected) {
                    val arr = JSONArray()
                    list.forEach { arr.put(it) }
                    send(JSONObject().put("t", "wheel-spin").put("options", arr).toString())
                } else {
                    val winner = list[(Math.random() * list.size).toInt()]
                    AlertDialog.Builder(this)
                        .setTitle("Movie Wheel Winner")
                        .setMessage("Tonight's pick:\n\n\"$winner\"")
                        .setPositiveButton("Spin Again") { _, _ -> showWheelDialog() }
                        .setNegativeButton("Nice!", null)
                        .show()
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showRateDialog() {
        var chosenStars = 5
        val noteInput = EditText(this).apply {
            hint = "Optional 1-line review…"
            setSingleLine()
        }
        val starsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(8))
        }
        val buttons = mutableListOf<Button>()
        fun repaint() {
            buttons.forEachIndexed { idx, b ->
                b.setTextColor(if (idx < chosenStars) accent else textMuted)
            }
        }
        for (i in 1..5) {
            val b = styledButton("★", surface2, accent) {
                chosenStars = i
                hapticTap()
                repaint()
            }
            buttons.add(b)
            starsRow.addView(b, LinearLayout.LayoutParams(0, dp(44), 1f).apply { marginEnd = dp(4) })
        }
        repaint()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(4))
            addView(starsRow)
            addView(noteInput)
        }
        AlertDialog.Builder(this)
            .setTitle("Rate Tonight's Movie")
            .setView(box)
            .setPositiveButton("Submit") { _, _ ->
                val note = noteInput.text.toString().trim()
                val title = web.title?.take(60)?.ifBlank { displayRoomLabel() } ?: displayRoomLabel().ifBlank { "Movie Night" }
                if (connected) {
                    send(
                        JSONObject()
                            .put("t", "rate-submit")
                            .put("stars", chosenStars)
                            .put("movieTitle", title)
                            .put("note", note)
                            .toString()
                    )
                }
                toast("Rated ${"★".repeat(chosenStars)}!")
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showVibeDialog() {
        val keys = arrayOf("none", "cozy", "laughing", "scared", "mindblown", "sleepy", "hyped")
        val labels = arrayOf("Neutral", "☕ Cozy", "😂 Laughing", "😱 Scared", "🤯 Mind-blown", "😴 Sleepy", "🔥 Hyped")
        AlertDialog.Builder(this)
            .setTitle("Movie Mood")
            .setItems(labels) { _, which ->
                myVibe = keys[which]
                hapticTap()
                if (connected) send(JSONObject().put("t", "profile").put("vibe", myVibe).toString())
                toast("Mood: ${labels[which]}")
            }
            .show()
    }

    private fun showSleepTimerDialog() {
        val opts = arrayOf("15 minutes", "30 minutes", "60 minutes", "Turn off")
        val mins = intArrayOf(15, 30, 60, 0)
        AlertDialog.Builder(this)
            .setTitle("Sleep Timer (Auto-Pause)")
            .setItems(opts) { _, which ->
                sleepTimer?.cancel()
                val m = mins[which]
                if (m <= 0) {
                    sleepMinutesLeft = 0
                    toast("Sleep timer turned off")
                } else {
                    sleepMinutesLeft = m
                    sleepTimer = object : CountDownTimer(m * 60_000L, 60_000L) {
                        override fun onTick(ms: Long) {
                            sleepMinutesLeft = ((ms + 59_999L) / 60_000L).toInt()
                        }
                        override fun onFinish() {
                            sleepMinutesLeft = 0
                            web.evaluateJavascript("document.querySelectorAll('video').forEach(v=>v.pause());", null)
                            toast("Sleep timer finished — paused playback. Goodnight!")
                        }
                    }.start()
                    toast("Sleep timer set for $m minutes")
                }
            }
            .show()
    }

    private fun shareSummary() {
        val label = displayRoomLabel().ifBlank { "Movie Night" }
        val text = buildString {
            append("Watch Party Summary — $label\n")
            if (chatHistory.isNotEmpty()) {
                append("\nRecent highlights:\n")
                chatHistory.takeLast(12).forEach { append("• $it\n") }
            }
        }
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        startActivity(Intent.createChooser(intent, "Share Watch Party summary"))
    }

    private fun showPrivacyDialog() {
        AlertDialog.Builder(this)
            .setTitle("Privacy & Safety")
            .setMessage("• No accounts, emails, or ad trackers.\n• Local files stay on your device; streams & voice use encrypted WebRTC.\n• Optional room passwords are protected with salted scrypt hashing.\n• Use Report in the feedback screen if anything feels unsafe.")
            .setPositiveButton("Open Full Policy") { _, _ -> open("${server.removeSuffix("/")}/privacy") }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun forwardToActive(text: String) {
        val id = activeFrameId ?: return
        val vf = frames[id] ?: return
        if (!sendToFrame(vf.reply, text)) {
            frames.remove(id)
            activeFrameId = null
            chooseBestFrame()
            updateStatusBar()
        }
    }

    private fun isLikelyAdDomain(host: String): Boolean {
        val patterns = listOf(
            "popads", "popcash", "propeller", "adsterra", "doubleclick",
            "onclick", "syndication", "exoclick", "juicyads", "trafficjunky",
            "highperformanceformat", "profitableratecpm", "redirect", "bet365",
            "1xbet", "betway", "casino", "admaven", "hilltopads", "monetag"
        )
        return patterns.any { host.contains(it) }
    }

    private fun fmtDur(sec: Int): String {
        if (sec <= 0) return "live/loading"
        val h = sec / 3600
        val m = (sec % 3600) / 60
        val s = sec % 60
        return if (h > 0) String.format("%d:%02d:%02d", h, m, s)
        else String.format("%d:%02d", m, s)
    }

    private fun ui(ws: WebSocket, block: () -> Unit) {
        runOnUiThread {
            if (ws === socket) block()
        }
    }

    private fun retry(ws: WebSocket) {
        cancelRetry()
        val task = Runnable {
            if (ws === socket) connect()
        }
        pendingRetry = task
        web.postDelayed(task, 3000)
    }

    private fun appendChat(line: String) {
        chatHistory.add(line)
        if (chatHistory.size > 100) chatHistory.removeAt(0)
        if (chatDialog?.isShowing == true) {
            chatLogView?.text = chatHistory.joinToString("\n")
        }
    }

    private fun send(text: String): Boolean {
        return socket?.send(text) == true
    }

    private fun toast(text: String) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
    }

    private fun styledButton(label: String, bg: Int, fg: Int, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(fg)
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            minWidth = 0
            minimumWidth = 0
            minHeight = dp(38)
            minimumHeight = dp(38)
            setPadding(dp(10), 0, dp(10), 0)
            background = pillBg(bg, if (bg == surface2) borderCol else bg, 10)
            setOnClickListener { onClick() }
        }
    }

    private fun pillBg(fill: Int, stroke: Int, radiusDp: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(fill)
            setStroke(dp(1), stroke)
        }
    }

    private fun lpWrap(marginStart: Int = 0, marginEnd: Int = 0): LinearLayout.LayoutParams {
        return LinearLayout.LayoutParams(-2, dp(38)).apply {
            this.marginStart = dp(marginStart)
            this.marginEnd = dp(marginEnd)
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILE_CHOOSER) {
            val callback = filePathCallback ?: return
            filePathCallback = null
            val uris = if (resultCode == RESULT_OK && data != null) {
                val single = data.data
                val clip = data.clipData
                when {
                    single != null -> arrayOf(single)
                    clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                    else -> null
                }
            } else null
            callback.onReceiveValue(uris)
        } else if (requestCode == REQ_LAN_FILE && resultCode == RESULT_OK && data?.data != null) {
            val uri = data.data!!
            val res = lanServer.start(uri)
            if (res == null) {
                toast("Connect to Wi-Fi and pick a readable video file")
            } else {
                val (url, name) = res
                lanSharingUrl = url
                if (connected) {
                    send(
                        JSONObject()
                            .put("t", "video")
                            .put("url", url)
                            .put("meta", JSONObject().put("title", "$name (Wi-Fi LAN)").put("source", "lan"))
                            .toString()
                    )
                    toast("Sharing on Wi-Fi! Sent to room: $name")
                } else {
                    toast("LAN URL ready (join a room to send): $url")
                }
            }
        }
    }

    private fun checkForApkUpdate(silent: Boolean) {
        val currentVersion = runCatching {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "0.0"
        }.getOrDefault("0.0")
        val req = Request.Builder()
            .url("https://api.github.com/repos/thetechwhizx-wq/Watch-Party-/releases/latest")
            .build()
        client.newCall(req).enqueue(object : Callback {
            override fun onFailure(call: Call, e: java.io.IOException) {
                if (!silent) runOnUiThread { toast("Could not check for updates") }
            }
            override fun onResponse(call: Call, response: Response) {
                response.use { r ->
                    if (!r.isSuccessful) {
                        if (!silent) runOnUiThread { toast("You're on v$currentVersion (no releases published yet)") }
                        return
                    }
                    val body = r.body?.string() ?: return
                    val json = runCatching { JSONObject(body) }.getOrNull() ?: return
                    val tag = json.optString("tag_name", "").removePrefix("v")
                    val pageUrl = json.optString("html_url", "https://github.com/thetechwhizx-wq/Watch-Party-/actions")
                    runOnUiThread {
                        if (tag.isNotEmpty() && tag != currentVersion) {
                            AlertDialog.Builder(this@MainActivity)
                                .setTitle("Update available: v$tag")
                                .setMessage("You're running v$currentVersion. Open GitHub to download the latest APK?")
                                .setPositiveButton("Open") { _, _ -> open(pageUrl) }
                                .setNegativeButton("Later", null)
                                .show()
                        } else if (!silent) {
                            toast("You're up to date (v$currentVersion)")
                        }
                    }
                }
            }
        })
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_MIC_PERMISSION) {
            val req = pendingMicRequest
            pendingMicRequest = null
            if (req != null) {
                if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                    val allowed = req.resources.filter {
                        it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID
                    }.toTypedArray()
                    req.grant(allowed)
                    toast("Mic enabled for voice chat!")
                } else {
                    req.deny()
                    toast("Microphone permission denied")
                }
            }
        }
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
        cancelRetry()
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        pendingMicRequest?.deny()
        pendingMicRequest = null
        lanServer.stop()
        rpsTimer?.cancel()
        rpsDialog?.dismiss()
        triviaTimer?.cancel()
        triviaDialog?.dismiss()
        sleepTimer?.cancel()
        chatDialog?.dismiss()
        val ws = socket
        socket = null
        ws?.cancel()
        web.destroy()
        super.onDestroy()
    }
}
