package dev.smartband.bridge

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {

    private lateinit var info: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (16 * resources.displayMetrics.density).toInt()
        info = TextView(this).apply { textSize = 16f }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(pad, pad * 3, pad, pad)
            addView(info)
            addView(Button(context).apply {
                text = "Iniciar ponte"
                setOnClickListener { startBridge() }
            })
            addView(Button(context).apply {
                text = "Parar ponte"
                setOnClickListener { stopService(Intent(context, BridgeService::class.java)); refresh() }
            })
            addView(Button(context).apply {
                text = "Acesso a notificações (opcional)"
                setOnClickListener { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
            })
        }
        setContentView(layout)

        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        startBridge()
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun startBridge() {
        startForegroundService(Intent(this, BridgeService::class.java))
        info.postDelayed(::refresh, 500)
    }

    private fun refresh() {
        val listener = ComponentName(this, MediaNotificationListener::class.java).flattenToString()
        val granted = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
            ?.contains(listener) == true
        info.text = buildString {
            appendLine("Ponte: ${if (BridgeService.running) "ativa em 127.0.0.1:${BridgeService.PORT}" else "parada"}")
            appendLine("Acesso a notificações: ${if (granted) "sim" else "não"}")
            appendLine()
            appendLine("Teste no PC:")
            appendLine("adb forward tcp:${BridgeService.PORT} tcp:${BridgeService.PORT}")
            appendLine("curl localhost:${BridgeService.PORT}/health")
        }
    }
}
