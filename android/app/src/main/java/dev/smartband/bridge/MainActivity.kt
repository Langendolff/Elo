package dev.smartband.bridge

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/** Elo's home screen: status of the bridge, the band apps, permissions and settings. */
class MainActivity : Activity() {

    // Palette (matches the teal of the Elo icon).
    private val bg = Color.parseColor("#0E1114")
    private val card = Color.parseColor("#181C21")
    private val line = Color.parseColor("#262B32")
    private val ink = Color.parseColor("#F2F4F5")
    private val muted = Color.parseColor("#8B949E")
    private val teal = Color.parseColor("#26C4AA")
    private val green = Color.parseColor("#3DDC84")
    private val amber = Color.parseColor("#FFB020")
    private val red = Color.parseColor("#FF5A5F")

    private val ui = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() { refresh(); ui.postDelayed(this, 3000) }
    }
    private var tokenShown = false

    // Views updated by refresh()
    private lateinit var statusPill: TextView
    private lateinit var toggle: Button
    private lateinit var pulsoState: TextView
    private lateinit var claudeState: TextView
    private lateinit var recadoState: TextView
    private lateinit var tokenText: TextView
    private val permissionRows = ArrayList<Pair<() -> Boolean, TextView>>()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.decorView.setBackgroundColor(bg)

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(12), dp(18), dp(28))
        }
        content.addView(header())
        content.addView(sectionTitle("Apps na pulseira"))
        content.addView(appsCard())
        content.addView(sectionTitle("Permissões"))
        content.addView(permissionsCard())
        content.addView(sectionTitle("Claude Code no PC"))
        content.addView(claudeCard())
        content.addView(sectionTitle("Respostas prontas do Recado"))
        content.addView(repliesCard())
        content.addView(footer())

        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(content)
            // Android 15 draws behind the system bars: keep content clear of them.
            setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
        setContentView(scroll)

        val wanted = arrayOf(Manifest.permission.POST_NOTIFICATIONS, Manifest.permission.READ_MEDIA_AUDIO)
            .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isNotEmpty()) requestPermissions(wanted.toTypedArray(), 1)
        startBridge()
    }

    override fun onResume() {
        super.onResume()
        ui.post(ticker)
    }

    override fun onPause() {
        ui.removeCallbacks(ticker)
        super.onPause()
    }

    // ------------------------------------------------------------ sections

    private fun header() = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(8), 0, dp(8))
        addView(ImageView(context).apply {
            setImageResource(R.mipmap.ic_launcher)
        }, LinearLayout.LayoutParams(dp(56), dp(56)))
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), 0, 0, 0)
            addView(label("Elo", 28f, ink, bold = true))
            addView(label("Liga a pulseira ao celular e ao PC", 14f, muted))
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.END
            statusPill = label("", 13f, Color.BLACK, bold = true).apply {
                setPadding(dp(12), dp(5), dp(12), dp(5))
            }
            addView(statusPill)
            toggle = flatButton("") {
                if (BridgeService.running) stopService(Intent(context, BridgeService::class.java))
                else startBridge()
                ui.postDelayed(::refresh, 400)
            }
            addView(toggle)
        })
    }

    private fun appsCard() = cardOf(
        appRow("♪", "Pulso", "Controle do Symfonium, capas e letras").also { pulsoState = it.second }.first,
        divider(),
        appRow(">_", "Claude", "Avisos, uso do plano e respostas").also { claudeState = it.second }.first,
        divider(),
        appRow("✉", "Recado", "Conversas do WhatsApp").also { recadoState = it.second }.first,
    )

    private fun permissionsCard(): View {
        val listener = ComponentName(this, MediaNotificationListener::class.java).flattenToString()
        val rows = listOf(
            permissionRow("Notificações do WhatsApp", "Para o Recado ler e responder", {
                Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
                    ?.contains(listener) == true
            }) { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) },
            permissionRow("Biblioteca de músicas", "Para achar as letras nos arquivos", {
                checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED
            }) { requestPermissions(arrayOf(Manifest.permission.READ_MEDIA_AUDIO), 2) },
            permissionRow("Todos os arquivos", "Para letras em arquivos .lrc", {
                Environment.isExternalStorageManager()
            }) {
                startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:$packageName")))
            },
            permissionRow("Avisos do Elo", "Para a pulseira vibrar com o Claude", {
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            }) { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 3) },
            permissionRow("Bateria sem restrição", "Para o Elo não ser fechado em segundo plano", {
                getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
            }) { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) },
        )
        val views = ArrayList<View>()
        rows.forEachIndexed { i, v -> if (i > 0) views += divider(); views += v }
        return cardOf(*views.toTypedArray())
    }

    private fun claudeCard(): View {
        tokenText = label("", 15f, ink).apply { typeface = Typeface.MONOSPACE }
        return cardOf(
            label("O PC manda avisos e perguntas para a porta ${ClaudeFeed.LAN_PORT} " +
                "(Wi-Fi de casa ou Tailscale), sempre com este token:", 14f, muted),
            space(10),
            tokenText,
            space(10),
            LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(flatButton("Mostrar") {
                    tokenShown = !tokenShown
                    (it as Button).text = if (tokenShown) "Ocultar" else "Mostrar"
                    refresh()
                })
                addView(flatButton("Copiar") {
                    val t = BridgeService.feed?.token ?: return@flatButton
                    getSystemService(ClipboardManager::class.java)
                        .setPrimaryClip(ClipData.newPlainText("Token do Elo", t))
                    toast("Token copiado")
                })
            },
        )
    }

    private fun repliesCard(): View {
        val box = EditText(this).apply {
            setText(currentReplies().joinToString("\n"))
            setTextColor(ink)
            setHintTextColor(muted)
            hint = "Uma resposta por linha"
            textSize = 16f
            minLines = 5
            gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            background = rounded(bg, dp(12), line)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        return cardOf(
            label("Aparecem no Recado em \"Respostas prontas\". Uma por linha.", 14f, muted),
            space(10),
            box,
            space(10),
            LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(primaryButton("Salvar") {
                    val lines = box.text.toString().split("\n").map { it.trim() }.filter { it.isNotEmpty() }
                    prefs().edit().putString("wa_replies", lines.joinToString("\n")).apply()
                    toast("${lines.size} respostas salvas")
                })
                addView(flatButton("Restaurar padrão") {
                    prefs().edit().remove("wa_replies").apply()
                    box.setText(WhatsApp.DEFAULT_REPLIES.joinToString("\n"))
                    toast("Respostas padrão restauradas")
                })
            },
        )
    }

    private fun footer() = label(
        "Teste no PC: adb forward tcp:${BridgeService.PORT} tcp:${BridgeService.PORT} · " +
            "curl localhost:${BridgeService.PORT}/health", 12f, Color.parseColor("#5C6670"),
    ).apply { setPadding(dp(4), dp(20), dp(4), 0) }

    // ------------------------------------------------------------ state

    private fun refresh() {
        val on = BridgeService.running
        statusPill.text = if (on) "● Ativo" else "● Parado"
        statusPill.background = rounded(if (on) green else red, dp(20))
        toggle.text = if (on) "Parar" else "Iniciar"

        val music = BridgeService.link?.browseState
        pulsoState.setState(
            when {
                !on -> "Elo parado" to muted
                music == "connected" -> "Symfonium conectado" to green
                music == "connecting" -> "Conectando ao Symfonium..." to amber
                else -> "Abra o Symfonium" to amber
            }
        )

        val feed = BridgeService.feed
        claudeState.setState(
            if (!on || feed == null) "Elo parado" to muted
            else {
                val (events, five, week) = feed.summary()
                val usage = if (five != null && !five.isNaN()) "5h ${five.toInt()}% · semana ${week?.toInt() ?: 0}%"
                else "sem dados do plano"
                val remote = if (feed.remote) " · responde pela pulseira" else ""
                "$events avisos · $usage$remote" to (if (feed.remote) teal else green)
            }
        )

        val (chats, answerable) = WhatsApp.counts()
        recadoState.setState(
            when {
                permissionRows.firstOrNull()?.first?.invoke() == false -> "Falta liberar as notificações" to amber
                chats == 0 -> "Nenhuma conversa ainda" to muted
                else -> "$chats conversas · $answerable podem ser respondidas" to green
            }
        )

        val token = feed?.token
        tokenText.text = when {
            token == null -> "(inicie o Elo)"
            tokenShown -> token
            else -> "•".repeat(12) + token.takeLast(4)
        }

        for ((check, view) in permissionRows) {
            val ok = check()
            view.text = if (ok) "✓" else "Liberar"
            view.setTextColor(if (ok) green else Color.BLACK)
            view.background = if (ok) null else rounded(amber, dp(16))
        }
    }

    private fun startBridge() {
        startForegroundService(Intent(this, BridgeService::class.java))
        ui.postDelayed(::refresh, 500)
    }

    private fun prefs() = getSharedPreferences("pulso", MODE_PRIVATE)

    private fun currentReplies(): List<String> =
        prefs().getString("wa_replies", null)?.split("\n")?.filter { it.isNotBlank() }
            ?: WhatsApp.DEFAULT_REPLIES

    // ------------------------------------------------------------ building blocks

    private fun TextView.setState(s: Pair<String, Int>) {
        text = s.first
        setTextColor(s.second)
    }

    private fun label(s: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = s
        textSize = size
        setTextColor(color)
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    private fun sectionTitle(s: String) = label(s.uppercase(), 12f, muted, bold = true).apply {
        letterSpacing = 0.08f
        setPadding(dp(4), dp(22), 0, dp(8))
    }

    private fun space(h: Int) = View(this).apply { layoutParams = LinearLayout.LayoutParams(1, dp(h)) }

    private fun divider() = View(this).apply {
        setBackgroundColor(line)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 1).apply {
            topMargin = dp(12); bottomMargin = dp(12)
        }
    }

    private fun rounded(color: Int, radius: Int, stroke: Int? = null) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius.toFloat()
        if (stroke != null) setStroke(dp(1), stroke)
    }

    private fun cardOf(vararg children: View) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(card, dp(18))
        setPadding(dp(16), dp(16), dp(16), dp(16))
        children.forEach { addView(it) }
    }

    /** Returns the row and its status line. */
    private fun appRow(glyph: String, name: String, about: String): Pair<View, TextView> {
        val state = label("", 13f, muted)
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(label(glyph, 17f, teal, bold = true).apply {
                gravity = Gravity.CENTER
                background = rounded(Color.parseColor("#123A35"), dp(12))
            }, LinearLayout.LayoutParams(dp(44), dp(44)))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(14), 0, 0, 0)
                addView(label(name, 17f, ink, bold = true))
                addView(label(about, 13f, muted))
                addView(state)
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        return row to state
    }

    private fun permissionRow(name: String, why: String, check: () -> Boolean, fix: () -> Unit): View {
        val badge = label("", 13f, Color.BLACK, bold = true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(6), dp(12), dp(6))
            setOnClickListener { if (!check()) fix() }
        }
        permissionRows += check to badge
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setOnClickListener { if (!check()) fix() }
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(label(name, 16f, ink))
                addView(label(why, 13f, muted))
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            addView(badge)
        }
    }

    private fun primaryButton(s: String, onClick: (View) -> Unit) = Button(this).apply {
        text = s
        isAllCaps = false
        textSize = 15f
        setTextColor(Color.BLACK)
        background = rounded(teal, dp(22))
        stateListAnimator = null
        setPadding(dp(20), 0, dp(20), 0)
        setOnClickListener(onClick)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(40)).apply {
            topMargin = dp(6); marginEnd = dp(10)
        }
    }

    private fun flatButton(s: String, onClick: (View) -> Unit) = Button(this).apply {
        text = s
        isAllCaps = false
        textSize = 15f
        setTextColor(teal)
        background = rounded(Color.TRANSPARENT, dp(22), line)
        stateListAnimator = null
        setPadding(dp(18), 0, dp(18), 0)
        setOnClickListener(onClick)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(40)).apply {
            topMargin = dp(6); marginEnd = dp(10)
        }
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
}
