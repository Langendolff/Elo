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
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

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
                text = "Iniciar Elo"
                setOnClickListener { startBridge() }
            })
            addView(Button(context).apply {
                text = "Parar Elo"
                setOnClickListener { stopService(Intent(context, BridgeService::class.java)); refresh() }
            })
            addView(Button(context).apply {
                text = "Acesso a todos os arquivos (letras .lrc)"
                setOnClickListener {
                    startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        android.net.Uri.parse("package:$packageName")))
                }
            })
            addView(Button(context).apply {
                text = "Acesso a notificações (WhatsApp)"
                setOnClickListener { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
            })
            addView(TextView(context).apply {
                textSize = 16f
                setPadding(0, pad, 0, 0)
                text = "Respostas prontas do Recado (uma por linha):"
            })
            val replies = EditText(context).apply {
                minLines = 6
                gravity = Gravity.TOP or Gravity.START
                setText(currentReplies().joinToString("\n"))
            }
            addView(replies, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            addView(Button(context).apply {
                text = "Salvar respostas"
                setOnClickListener {
                    val lines = replies.text.toString().split("\n").map { it.trim() }.filter { it.isNotEmpty() }
                    getSharedPreferences("pulso", MODE_PRIVATE).edit()
                        .putString("wa_replies", lines.joinToString("\n")).apply()
                    Toast.makeText(context, "${lines.size} respostas salvas", Toast.LENGTH_SHORT).show()
                }
            })
            addView(Button(context).apply {
                text = "Restaurar respostas padrão"
                setOnClickListener {
                    getSharedPreferences("pulso", MODE_PRIVATE).edit().remove("wa_replies").apply()
                    replies.setText(WhatsApp.DEFAULT_REPLIES.joinToString("\n"))
                }
            })
        }
        setContentView(ScrollView(this).apply { addView(layout) })

        val wanted = arrayOf(Manifest.permission.POST_NOTIFICATIONS, Manifest.permission.READ_MEDIA_AUDIO)
            .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isNotEmpty()) requestPermissions(wanted.toTypedArray(), 1)
        startBridge()
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun currentReplies(): List<String> =
        getSharedPreferences("pulso", MODE_PRIVATE).getString("wa_replies", null)
            ?.split("\n")?.filter { it.isNotBlank() } ?: WhatsApp.DEFAULT_REPLIES

    private fun startBridge() {
        startForegroundService(Intent(this, BridgeService::class.java))
        info.postDelayed(::refresh, 500)
    }

    private fun refresh() {
        val listener = ComponentName(this, MediaNotificationListener::class.java).flattenToString()
        val granted = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
            ?.contains(listener) == true
        info.text = buildString {
            appendLine("Elo: ${if (BridgeService.running) "ativa em 127.0.0.1:${BridgeService.PORT}" else "parada"}")
            appendLine("Acesso a notificações: ${if (granted) "sim" else "não"}")
            appendLine("Biblioteca de músicas: ${if (checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED) "sim" else "não"}")
            appendLine("Todos os arquivos (.lrc): ${if (android.os.Environment.isExternalStorageManager()) "sim" else "não"}")
            appendLine()
            appendLine("Claude Code (rede local):")
            appendLine("porta ${ClaudeFeed.LAN_PORT}, token: ${BridgeService.feed?.token ?: "(inicie o Elo)"}")
            appendLine()
            appendLine("Teste no PC:")
            appendLine("adb forward tcp:${BridgeService.PORT} tcp:${BridgeService.PORT}")
            appendLine("curl localhost:${BridgeService.PORT}/health")
        }
    }
}
