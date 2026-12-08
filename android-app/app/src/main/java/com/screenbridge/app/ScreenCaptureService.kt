package com.screenbridge.app

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class ScreenCaptureService : Service() {
    companion object {
        const val ACTION_START = "com.screenbridge.app.ACTION_START"
        const val ACTION_STOP = "com.screenbridge.app.ACTION_STOP"
        const val EXTRA_SERVER_ORIGIN = "extra_server_origin"
        const val EXTRA_SESSION_ID = "extra_session_id"
        const val EXTRA_TOKEN = "extra_token"
        const val EXTRA_RESULT_DATA = "extra_result_data"
        const val EXTRA_RESOLUTION = "extra_resolution"
        const val EXTRA_FPS = "extra_fps"
        const val EXTRA_AUDIO_ENABLED = "extra_audio_enabled"

        private const val CHANNEL_ID = "screenbridge_capture_channel"
        private const val NOTIFICATION_ID = 1001
    }

    private val executor = Executors.newSingleThreadExecutor()
    private var socket: Socket? = null
    private var eglBase: EglBase? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var videoCapturer: VideoCapturer? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private var audioSource: AudioSource? = null
    private var audioTrack: AudioTrack? = null
    private var audioDeviceModule: JavaAudioDeviceModule? = null

    private val pendingIceCandidates = mutableListOf<IceCandidate>()
    private var currentSessionId: String = ""
    private var currentResolution = ResolutionOption.AUTO
    private var currentFps: Int = 30
    private var currentAudioEnabled: Boolean = true
    private var isStopping = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopStreamingAndSelf("Streaming stopped by user.")
            return START_NOT_STICKY
        }

        if (intent?.action == ACTION_START) {
            val serverOrigin = intent.getStringExtra(EXTRA_SERVER_ORIGIN) ?: return START_NOT_STICKY
            val sessionId = intent.getStringExtra(EXTRA_SESSION_ID) ?: return START_NOT_STICKY
            val token = intent.getStringExtra(EXTRA_TOKEN) ?: return START_NOT_STICKY
            val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(EXTRA_RESULT_DATA)
            }

            if (resultData == null) {
                stopStreamingAndSelf("Screen capture permission data missing.")
                return START_NOT_STICKY
            }

            currentSessionId = sessionId
            currentResolution = ResolutionOption.fromPreset(intent.getStringExtra(EXTRA_RESOLUTION))
            currentFps = intent.getIntExtra(EXTRA_FPS, 30)
            currentAudioEnabled = intent.getBooleanExtra(EXTRA_AUDIO_ENABLED, true)

            startAsForeground()

            executor.execute {
                startStreamingPipeline(serverOrigin, sessionId, token, resultData)
            }
        }

        return START_NOT_STICKY
    }

    private fun startAsForeground() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Live Screen Streaming",
                NotificationManager.IMPORTANCE_LOW
            )
            manager.createNotificationChannel(channel)
        }

        val stopIntent = Intent(this, ScreenCaptureService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPendingIntent = PendingIntent.getService(
            this,
            0,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val openIntent = Intent(this, MainActivity::class.java)
        val openPendingIntent = PendingIntent.getActivity(
            this,
            1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("ScreenBridge Live")
            .setContentText("Streaming screen to paired PC receiver")
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setOngoing(true)
            .setContentIntent(openPendingIntent)
            .addAction(android.R.drawable.ic_media_pause, "Stop Live", stopPendingIntent)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun fetchIceServers(serverOrigin: String): List<PeerConnection.IceServer> {
        val fallback = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
        )
        return try {
            val url = URL("$serverOrigin/api/ice-config")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 5000
                requestMethod = "GET"
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()
            val json = JSONObject(body)
            val arr = json.optJSONArray("iceServers") ?: return fallback
            val result = mutableListOf<PeerConnection.IceServer>()
            for (i in 0 until arr.length()) {
                val item = arr.getJSONObject(i)
                val urlsField = item.opt("urls")
                val urls = mutableListOf<String>()
                when (urlsField) {
                    is JSONArray -> {
                        for (j in 0 until urlsField.length()) {
                            urls.add(urlsField.getString(j))
                        }
                    }
                    is String -> urls.add(urlsField)
                }
                if (urls.isNotEmpty()) {
                    val builder = PeerConnection.IceServer.builder(urls)
                    if (item.has("username")) builder.setUsername(item.getString("username"))
                    if (item.has("credential")) builder.setPassword(item.getString("credential"))
                    result.add(builder.createIceServer())
                }
            }
            if (result.isEmpty()) fallback else result
        } catch (_: Exception) {
            fallback
        }
    }

    private fun startStreamingPipeline(
        serverOrigin: String,
        sessionId: String,
        token: String,
        resultData: Intent
    ) {
        StreamSessionState.update {
            it.copy(
                status = "connecting",
                statusMessage = "Connecting to PC signaling server...",
                isStreaming = true,
                errorMessage = null
            )
        }

        val iceServers = fetchIceServers(serverOrigin)

        try {
            PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(applicationContext)
                    .createInitializationOptions()
            )

            val rootEgl = EglBase.create()
            eglBase = rootEgl

            val adm = JavaAudioDeviceModule.builder(applicationContext).createAudioDeviceModule()
            audioDeviceModule = adm

            val factory = PeerConnectionFactory.builder()
                .setAudioDeviceModule(adm)
                .setVideoEncoderFactory(DefaultVideoEncoderFactory(rootEgl.eglBaseContext, true, true))
                .setVideoDecoderFactory(DefaultVideoDecoderFactory(rootEgl.eglBaseContext))
                .createPeerConnectionFactory()
            peerConnectionFactory = factory

            val capturer = ScreenCapturerAndroid(
                resultData,
                object : MediaProjection.Callback() {
                    override fun onStop() {
                        stopStreamingAndSelf("Screen sharing stopped from Android system bar.")
                    }
                }
            )
            videoCapturer = capturer

            val textureHelper = SurfaceTextureHelper.create("ScreenCaptureThread", rootEgl.eglBaseContext)
            surfaceTextureHelper = textureHelper

            val vSource = factory.createVideoSource(capturer.isScreencast)
            videoSource = vSource
            capturer.initialize(textureHelper, applicationContext, vSource.capturerObserver)
            capturer.startCapture(
                currentResolution.maxWidth,
                currentResolution.maxHeight,
                currentFps
            )

            val vTrack = factory.createVideoTrack("SCREEN_VIDEO", vSource).apply {
                setEnabled(true)
            }
            videoTrack = vTrack

            var aTrack: AudioTrack? = null
            if (currentAudioEnabled) {
                val aSource = factory.createAudioSource(MediaConstraints())
                audioSource = aSource
                aTrack = factory.createAudioTrack("SCREEN_AUDIO", aSource).apply {
                    setEnabled(true)
                }
                audioTrack = aTrack
            }

            connectSignalingAndPeer(serverOrigin, sessionId, token, iceServers, factory, vTrack, aTrack)
        } catch (e: Exception) {
            stopStreamingAndSelf("Capture initialization failed: ${e.message}")
        }
    }

    private fun connectSignalingAndPeer(
        serverOrigin: String,
        sessionId: String,
        token: String,
        iceServers: List<PeerConnection.IceServer>,
        factory: PeerConnectionFactory,
        vTrack: VideoTrack,
        aTrack: AudioTrack?
    ) {
        val opts = IO.Options.builder()
            .setPath("/socket.io")
            .setTransports(arrayOf("websocket", "polling"))
            .setReconnection(true)
            .build()

        val sock = IO.socket(serverOrigin, opts)
        socket = sock

        sock.on(Socket.EVENT_CONNECT) {
            val joinPayload = JSONObject().apply {
                put("sessionId", sessionId)
                put("token", token)
                put("deviceName", "${Build.MODEL} · Android App")
            }
            sock.emit("mobile:join", joinPayload, Ack { args ->
                val resp = args.firstOrNull() as? JSONObject
                val ok = resp?.optBoolean("ok") == true
                if (!ok) {
                    val err = resp?.optString("error") ?: "Invalid or expired QR pairing token."
                    stopStreamingAndSelf(err)
                    return@Ack
                }
                executor.execute {
                    createPeerAndOffer(iceServers, factory, vTrack, aTrack)
                }
            })
        }

        sock.on("webrtc:answer") { args ->
            val data = args.firstOrNull() as? JSONObject ?: return@on
            val sdpObj = data.optJSONObject("sdp") ?: return@on
            val sdpStr = sdpObj.optString("sdp")
            if (sdpStr.isEmpty()) return@on
            val answer = SessionDescription(SessionDescription.Type.ANSWER, sdpStr)
            peerConnection?.setRemoteDescription(object : SdpObserver {
                override fun onSetSuccess() {
                    synchronized(pendingIceCandidates) {
                        for (c in pendingIceCandidates) {
                            peerConnection?.addIceCandidate(c)
                        }
                        pendingIceCandidates.clear()
                    }
                }
                override fun onSetFailure(msg: String?) {}
                override fun onCreateSuccess(p0: SessionDescription?) {}
                override fun onCreateFailure(p0: String?) {}
            }, answer)
        }

        sock.on("webrtc:ice-candidate") { args ->
            val data = args.firstOrNull() as? JSONObject ?: return@on
            val candObj = data.optJSONObject("candidate") ?: return@on
            val cand = IceCandidate(
                candObj.optString("sdpMid"),
                candObj.optInt("sdpMLineIndex"),
                candObj.optString("candidate")
            )
            val pc = peerConnection
            if (pc == null || pc.remoteDescription == null) {
                synchronized(pendingIceCandidates) {
                    pendingIceCandidates.add(cand)
                }
            } else {
                pc.addIceCandidate(cand)
            }
        }

        sock.on("webrtc:request-offer") {
            executor.execute {
                sendOffer(iceRestart = true)
            }
        }

        sock.on("host:request-settings") { args ->
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            val preset = ResolutionOption.fromPreset(payload.optString("preset"))
            val fps = payload.optInt("frameRate", currentFps)
            val audioOn = if (payload.has("audioEnabled")) payload.optBoolean("audioEnabled") else currentAudioEnabled
            currentResolution = preset
            currentFps = fps
            currentAudioEnabled = audioOn
            audioTrack?.setEnabled(audioOn)
            try {
                videoCapturer?.changeCaptureFormat(preset.maxWidth, preset.maxHeight, fps)
            } catch (_: Exception) {}
        }

        sock.on("host:stop-stream") {
            stopStreamingAndSelf("Streaming stopped from PC Dashboard.")
        }

        sock.on("session:ended") {
            stopStreamingAndSelf("PC Receiver disconnected the session.")
        }

        sock.connect()
    }

    private fun createPeerAndOffer(
        iceServers: List<PeerConnection.IceServer>,
        factory: PeerConnectionFactory,
        vTrack: VideoTrack,
        aTrack: AudioTrack?
    ) {
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }

        val pc = factory.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
            override fun onIceCandidate(candidate: IceCandidate) {
                val payload = JSONObject().apply {
                    put("candidate", JSONObject().apply {
                        put("candidate", candidate.sdp)
                        put("sdpMid", candidate.sdpMid)
                        put("sdpMLineIndex", candidate.sdpMLineIndex)
                    })
                }
                socket?.emit("webrtc:ice-candidate", payload)
            }

            override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
                when (newState) {
                    PeerConnection.PeerConnectionState.CONNECTED -> {
                        StreamSessionState.update {
                            it.copy(
                                status = "live",
                                statusMessage = "Live screen streaming to PC.",
                                isStreaming = true,
                                errorMessage = null
                            )
                        }
                        val statusPayload = JSONObject().apply {
                            put("sessionId", currentSessionId)
                            put("state", "live")
                            put("meta", JSONObject().apply {
                                put("captureMode", "screen")
                                put("width", currentResolution.maxWidth)
                                put("height", currentResolution.maxHeight)
                                put("frameRate", currentFps)
                                put("hasAudio", audioTrack != null)
                                put("audioMuted", !currentAudioEnabled)
                            })
                        }
                        socket?.emit("stream:status", statusPayload)
                    }
                    PeerConnection.PeerConnectionState.DISCONNECTED,
                    PeerConnection.PeerConnectionState.FAILED -> {
                        StreamSessionState.update {
                            it.copy(
                                status = "reconnecting",
                                statusMessage = "Connection interrupted, attempting ICE restart..."
                            )
                        }
                        executor.execute { sendOffer(iceRestart = true) }
                    }
                    else -> {}
                }
            }

            override fun onSignalingChange(p0: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(p0: PeerConnection.IceConnectionState?) {}
            override fun onIceConnectionReceivingChange(p0: Boolean) {}
            override fun onIceGatheringChange(p0: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidatesRemoved(p0: Array<out IceCandidate>?) {}
            override fun onAddStream(p0: MediaStream?) {}
            override fun onRemoveStream(p0: MediaStream?) {}
            override fun onDataChannel(p0: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(p0: RtpReceiver?, p1: Array<out MediaStream>?) {}
            override fun onTrack(p0: RtpTransceiver?) {}
        }) ?: return

        peerConnection = pc
        pc.addTrack(vTrack, listOf("screenbridge"))
        if (aTrack != null) {
            pc.addTrack(aTrack, listOf("screenbridge"))
        }

        sendOffer(iceRestart = false)
    }

    private fun sendOffer(iceRestart: Boolean) {
        val pc = peerConnection ?: return
        val constraints = MediaConstraints().apply {
            if (iceRestart) {
                mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
            }
        }
        pc.createOffer(object : SdpObserver {
            override fun onCreateSuccess(offer: SessionDescription) {
                pc.setLocalDescription(object : SdpObserver {
                    override fun onSetSuccess() {
                        val payload = JSONObject().apply {
                            put("sdp", JSONObject().apply {
                                put("type", offer.type.canonicalForm())
                                put("sdp", offer.description)
                            })
                        }
                        socket?.emit("webrtc:offer", payload)
                    }
                    override fun onSetFailure(p0: String?) {}
                    override fun onCreateSuccess(p0: SessionDescription?) {}
                    override fun onCreateFailure(p0: String?) {}
                }, offer)
            }
            override fun onSetSuccess() {}
            override fun onCreateFailure(err: String?) {}
            override fun onSetFailure(p0: String?) {}
        }, constraints)
    }

    private fun stopStreamingAndSelf(reason: String) {
        if (isStopping) return
        isStopping = true

        try {
            socket?.emit("stream:status", JSONObject().apply {
                put("sessionId", currentSessionId)
                put("state", "stopped")
                put("meta", JSONObject())
            })
        } catch (_: Exception) {}

        cleanupResources()

        StreamSessionState.update {
            it.copy(
                status = "stopped",
                statusMessage = reason,
                isStreaming = false
            )
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    private fun cleanupResources() {
        try {
            videoCapturer?.stopCapture()
        } catch (_: Exception) {}
        videoCapturer?.dispose()
        videoCapturer = null

        videoTrack?.dispose()
        videoTrack = null
        videoSource?.dispose()
        videoSource = null

        audioTrack?.dispose()
        audioTrack = null
        audioSource?.dispose()
        audioSource = null

        surfaceTextureHelper?.dispose()
        surfaceTextureHelper = null

        peerConnection?.close()
        peerConnection?.dispose()
        peerConnection = null

        peerConnectionFactory?.dispose()
        peerConnectionFactory = null

        audioDeviceModule?.release()
        audioDeviceModule = null

        eglBase?.release()
        eglBase = null

        socket?.disconnect()
        socket?.off()
        socket = null
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!isStopping) {
            cleanupResources()
        }
        executor.shutdown()
    }
}
