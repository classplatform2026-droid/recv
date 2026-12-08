package com.screenbridge.app

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat

class MainActivity : ComponentActivity() {
    private var selectedResolution by mutableStateOf(ResolutionOption.AUTO)
    private var selectedFps by mutableIntStateOf(30)
    private var audioEnabled by mutableStateOf(true)
    private var urlInput by mutableStateOf("")

    private val qrLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val scanned = result.data?.getStringExtra(QrScannerActivity.EXTRA_QR_URL).orEmpty()
            applyPairingUrl(scanned)
        }
    }

    private val runtimePermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        launchScreenCapturePrompt()
    }

    private val mediaProjectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        val pairing = StreamSessionState.state.value.pairing
        if (result.resultCode == Activity.RESULT_OK && data != null && pairing != null) {
            val serviceIntent = Intent(this, ScreenCaptureService::class.java).apply {
                action = ScreenCaptureService.ACTION_START
                putExtra(ScreenCaptureService.EXTRA_SERVER_ORIGIN, pairing.serverOrigin)
                putExtra(ScreenCaptureService.EXTRA_SESSION_ID, pairing.sessionId)
                putExtra(ScreenCaptureService.EXTRA_TOKEN, pairing.token)
                putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, data)
                putExtra(ScreenCaptureService.EXTRA_RESOLUTION, selectedResolution.presetKey)
                putExtra(ScreenCaptureService.EXTRA_FPS, selectedFps)
                putExtra(ScreenCaptureService.EXTRA_AUDIO_ENABLED, audioEnabled)
            }
            ContextCompat.startForegroundService(this, serviceIntent)
        } else {
            StreamSessionState.update {
                it.copy(
                    status = "idle",
                    errorMessage = "Screen capture permission was declined."
                )
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContent {
            MaterialTheme {
                val uiState by StreamSessionState.state.collectAsState()
                ScreenBridgeHome(
                    uiState = uiState,
                    urlInput = urlInput,
                    onUrlInputChange = { urlInput = it },
                    onApplyUrl = { applyPairingUrl(urlInput) },
                    onScanQr = {
                        qrLauncher.launch(Intent(this, QrScannerActivity::class.java))
                    },
                    selectedResolution = selectedResolution,
                    onSelectResolution = { selectedResolution = it },
                    selectedFps = selectedFps,
                    onSelectFps = { selectedFps = it },
                    audioEnabled = audioEnabled,
                    onToggleAudio = { audioEnabled = it },
                    onStartLive = { requestPermissionsAndStartCapture() },
                    onStopLive = { stopCaptureService() }
                )
            }
        }
    }

    private fun applyPairingUrl(rawUrl: String) {
        urlInput = rawUrl
        val parsed = StreamSessionState.parsePairingUrl(rawUrl)
        if (parsed == null) {
            StreamSessionState.update {
                it.copy(
                    pairing = null,
                    errorMessage = "Invalid QR pairing link. Scan the QR code on the PC Dashboard."
                )
            }
        } else {
            StreamSessionState.update {
                it.copy(
                    pairing = parsed,
                    status = "paired",
                    statusMessage = "Ready to stream to ${parsed.serverOrigin} (Session ${parsed.sessionId})",
                    errorMessage = null
                )
            }
        }
    }

    private fun requestPermissionsAndStartCapture() {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        if (audioEnabled && ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }

        if (needed.isNotEmpty()) {
            runtimePermissionsLauncher.launch(needed.toTypedArray())
        } else {
            launchScreenCapturePrompt()
        }
    }

    private fun launchScreenCapturePrompt() {
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        mediaProjectionLauncher.launch(manager.createScreenCaptureIntent())
    }

    private fun stopCaptureService() {
        val intent = Intent(this, ScreenCaptureService::class.java).apply {
            action = ScreenCaptureService.ACTION_STOP
        }
        startService(intent)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ScreenBridgeHome(
    uiState: LiveUiState,
    urlInput: String,
    onUrlInputChange: (String) -> Unit,
    onApplyUrl: () -> Unit,
    onScanQr: () -> Unit,
    selectedResolution: ResolutionOption,
    onSelectResolution: (ResolutionOption) -> Unit,
    selectedFps: Int,
    onSelectFps: (Int) -> Unit,
    audioEnabled: Boolean,
    onToggleAudio: (Boolean) -> Unit,
    onStartLive: () -> Unit,
    onStopLive: () -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = "ScreenBridge Android",
                        fontWeight = FontWeight.Bold
                    )
                }
            )
        }
    ) { paddingValues ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingValues)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = "1. Pair with PC Receiver",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = uiState.errorMessage ?: uiState.statusMessage,
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (uiState.errorMessage != null) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        }
                    )
                    Button(
                        onClick = onScanQr,
                        enabled = !uiState.isStreaming,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                    ) {
                        Text("Scan QR Code")
                    }

                    OutlinedTextField(
                        value = urlInput,
                        onValueChange = onUrlInputChange,
                        label = { Text("Or paste Pair URL") },
                        singleLine = true,
                        enabled = !uiState.isStreaming,
                        modifier = Modifier.fillMaxWidth()
                    )

                    OutlinedButton(
                        onClick = onApplyUrl,
                        enabled = !uiState.isStreaming && urlInput.isNotBlank(),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Use Pairing Link")
                    }
                }
            }

            Card(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(
                        text = "2. Stream Settings",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Include Audio", fontWeight = FontWeight.Medium)
                            Text(
                                "Share microphone audio with stream",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(
                            checked = audioEnabled,
                            onCheckedChange = onToggleAudio,
                            enabled = !uiState.isStreaming
                        )
                    }

                    Text("Resolution", fontWeight = FontWeight.Medium)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        ResolutionOption.entries.forEach { option ->
                            FilterChip(
                                selected = selectedResolution == option,
                                onClick = { onSelectResolution(option) },
                                enabled = !uiState.isStreaming,
                                label = { Text(option.label) }
                            )
                        }
                    }

                    Text("Frame Rate", fontWeight = FontWeight.Medium)
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        listOf(30, 60).forEach { fps ->
                            FilterChip(
                                selected = selectedFps == fps,
                                onClick = { onSelectFps(fps) },
                                enabled = !uiState.isStreaming,
                                label = { Text("$fps fps") }
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(4.dp))

            if (!uiState.isStreaming) {
                Button(
                    onClick = onStartLive,
                    enabled = uiState.pairing != null,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp)
                ) {
                    Text("Start Live Screen", fontWeight = FontWeight.SemiBold)
                }
            } else {
                Button(
                    onClick = onStopLive,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.error
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp)
                ) {
                    Text("Stop Live", fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
