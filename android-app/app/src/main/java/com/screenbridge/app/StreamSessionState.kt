package com.screenbridge.app

import android.net.Uri
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class ResolutionOption(
    val label: String,
    val presetKey: String,
    val maxWidth: Int,
    val maxHeight: Int,
    val maxBitrateBps: Int
) {
    AUTO("Auto", "auto", 1280, 720, 4_000_000),
    P1080("1080p", "1080p", 1920, 1080, 5_000_000),
    P720("720p", "720p", 1280, 720, 2_500_000),
    P480("480p", "480p", 854, 480, 1_200_000);

    companion object {
        fun fromPreset(preset: String?): ResolutionOption {
            return entries.firstOrNull { it.presetKey == preset } ?: AUTO
        }
    }
}

data class PairingParams(
    val serverOrigin: String,
    val sessionId: String,
    val token: String
)

data class LiveUiState(
    val status: String = "idle",
    val statusMessage: String = "Scan the QR code on your PC Dashboard to begin.",
    val isStreaming: Boolean = false,
    val pairing: PairingParams? = null,
    val errorMessage: String? = null
)

object StreamSessionState {
    private val _state = MutableStateFlow(LiveUiState())
    val state: StateFlow<LiveUiState> = _state.asStateFlow()

    fun update(transform: (LiveUiState) -> LiveUiState) {
        _state.value = transform(_state.value)
    }

    fun parsePairingUrl(rawUrl: String): PairingParams? {
        return try {
            val uri = Uri.parse(rawUrl.trim())
            val scheme = uri.scheme?.lowercase()
            if (scheme != "https" && scheme != "http") return null
            val host = uri.host ?: return null
            val port = if (uri.port != -1) ":${uri.port}" else ""
            val sessionId = uri.getQueryParameter("s")?.trim().orEmpty()
            val token = uri.getQueryParameter("t")?.trim().orEmpty()
            if (sessionId.isEmpty() || token.isEmpty()) return null
            PairingParams(
                serverOrigin = "$scheme://$host$port",
                sessionId = sessionId,
                token = token
            )
        } catch (_: Exception) {
            null
        }
    }
}
