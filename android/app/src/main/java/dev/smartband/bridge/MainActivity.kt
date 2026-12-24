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
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/**
 * Elo's screens: a home list of the band apps (plus Elo's own status), and one
 * settings screen per app. Back returns to the list.
 */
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

    private enum class Screen { HOME, AVISOS, PULSO, CLAUDE, RECADO, ROLE, RUMO, PEDIDO, PALCO }

    private var screen = Screen.HOME
    private lateinit var scroll: ScrollView
    private val ui = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() { refresh(); ui.postDelayed(this, 3000) }
    }
    /** Live parts of the current screen, re-run every few seconds. */
    private val updaters = ArrayList<() -> Unit>()
    private var tokenShown = false

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Messages.init(this) // the on/off switches read its settings even with the Elo stopped
        Orders.init(this)
        Inbox.init(this)
        window.decorView.setBackgroundColor(bg)
        scroll = ScrollView(this).apply {
            isFillViewport = true
            // Android 15 draws behind the system bars: keep content clear of them.
            setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
        setContentView(scroll)
        show(Screen.HOME)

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

    @Deprecated("Activity back handling; fine for this single-activity app")
    override fun onBackPressed() {
        if (screen != Screen.HOME) show(Screen.HOME) else super.onBackPressed()
    }

    private fun show(s: Screen) {
        screen = s
        updaters.clear()
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(12), dp(18), dp(28))
        }
        when (s) {
            Screen.HOME -> buildHome(content)
            Screen.AVISOS -> buildAvisos(content)
            Screen.PULSO -> buildPulso(content)
            Screen.CLAUDE -> buildClaude(content)
            Screen.RECADO -> buildRecado(content)
            Screen.ROLE -> buildRole(content)
            Screen.RUMO -> buildRumo(content)
            Screen.PEDIDO -> buildPedido(content)
            Screen.PALCO -> buildPalco(content)
        }
        scroll.removeAllViews()
        scroll.addView(content)
        scroll.scrollTo(0, 0)
        refresh()
    }

    private fun refresh() = updaters.forEach { it() }

    // ------------------------------------------------------------ home

    private fun buildHome(c: LinearLayout) {
        c.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(8), 0, dp(8))
            addView(ImageView(context).apply { setImageResource(R.mipmap.ic_launcher) },
                LinearLayout.LayoutParams(dp(56), dp(56)))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(14), 0, 0, 0)
                addView(label("Elo", 28f, ink, bold = true))
                addView(label("Liga a pulseira ao celular e ao PC", 14f, muted))
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.END
                val pill = label("", 13f, Color.BLACK, bold = true).apply {
                    setPadding(dp(12), dp(5), dp(12), dp(5))
                }
                addView(pill)
                val toggle = flatButton("") {
                    if (BridgeService.running) stopService(Intent(context, BridgeService::class.java))
                    else startBridge()
                    ui.postDelayed(::refresh, 400)
                }
                addView(toggle)
                updaters += {
                    val on = BridgeService.running
                    pill.text = if (on) "● Ativo" else "● Parado"
                    pill.background = rounded(if (on) green else red, dp(20))
                    toggle.text = if (on) "Parar" else "Iniciar"
                }
            })
        })

        c.addView(sectionTitle("Apps na pulseira"))
        c.addView(appCard(R.drawable.app_avisos, "Avisos", "Central de notificações que abre o app certo", Screen.AVISOS, ::avisosState))
        c.addView(space(10))
        c.addView(appCard(R.drawable.app_pulso, "Pulso", "Controle de música", Screen.PULSO, ::pulsoState))
        c.addView(space(10))
        c.addView(appCard(R.drawable.app_claude, "Claude", "Avisos e uso do Claude Code", Screen.CLAUDE, ::claudeState))
        c.addView(space(10))
        c.addView(appCard(R.drawable.app_recado, "Recado", "WhatsApp, Telegram e mais", Screen.RECADO, ::recadoState))
        c.addView(space(10))
        c.addView(appCard(R.drawable.app_role, "Rolê", "Controle de vídeos curtos", Screen.ROLE, ::roleState))
        c.addView(space(10))
        c.addView(appCard(R.drawable.app_rumo, "Rumo", "Navegação a pé, de bike ou de carro", Screen.RUMO, ::rumoState))
        c.addView(space(10))
        c.addView(appCard(R.drawable.app_pedido, "Pedido", "Entregas e corridas em andamento", Screen.PEDIDO, ::pedidoState))
        c.addView(space(10))
        c.addView(appCard(R.drawable.app_palco, "Palco", "Passador de slides para qualquer PC", Screen.PALCO, ::palcoState))

        c.addView(sectionTitle("Elo"))
        c.addView(cardOf(
            permissionRow("Bateria sem restrição", "Para o Elo não ser fechado em segundo plano",
                ::batteryOk) {
                // Direct "Permitir" dialog; personal app, not on the Play Store.
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:$packageName")))
            },
            divider(),
            permissionRow("Avisos do Elo", "Para a pulseira vibrar com o Claude", {
                granted(Manifest.permission.POST_NOTIFICATIONS)
            }) { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 3) },
        ))
        c.addView(label(
            "Teste no PC: adb forward tcp:${BridgeService.PORT} tcp:${BridgeService.PORT} · " +
                "curl localhost:${BridgeService.PORT}/health", 12f, Color.parseColor("#5C6670"),
        ).apply { setPadding(dp(4), dp(20), dp(4), 0) })
    }

    private fun appCard(icon: Int, name: String, about: String, target: Screen, state: () -> Pair<String, Int>) =
        LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(card, dp(18))
            setPadding(dp(14), dp(14), dp(16), dp(14))
            isClickable = true
            setOnClickListener { show(target) }
            addView(ImageView(context).apply { setImageResource(icon) },
                LinearLayout.LayoutParams(dp(52), dp(52)))
            val status = label("", 13f, muted)
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(14), 0, dp(8), 0)
                addView(label(name, 18f, ink, bold = true))
                addView(label(about, 13f, muted))
                addView(status)
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            addView(label("›", 26f, muted))
            updaters += { state().let { status.text = it.first; status.setTextColor(it.second) } }
        }

    // ------------------------------------------------------------ per-app screens

    private fun appHeader(c: LinearLayout, icon: Int, name: String, about: String, state: () -> Pair<String, Int>) {
        c.addView(label("‹  Apps", 15f, teal).apply {
            setPadding(0, dp(8), 0, dp(14))
            setOnClickListener { show(Screen.HOME) }
        })
        c.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(ImageView(context).apply { setImageResource(icon) },
                LinearLayout.LayoutParams(dp(64), dp(64)))
            val status = label("", 14f, muted)
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), 0, 0, 0)
                addView(label(name, 26f, ink, bold = true))
                addView(label(about, 14f, muted))
                addView(status)
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            updaters += { state().let { status.text = it.first; status.setTextColor(it.second) } }
        })
    }

    private fun buildPulso(c: LinearLayout) {
        appHeader(c, R.drawable.app_pulso, "Pulso", "Controle de música, capas e letras", ::pulsoState)

        c.addView(sectionTitle("Player"))
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        c.addView(cardOf(
            label("No automático, o Pulso controla o player que estiver tocando. " +
                "Fixe um player para a pulseira sempre falar com ele.", 14f, muted),
            space(8), list,
        ))
        fun fillPlayers() {
            list.removeAllViews()
            val link = BridgeService.link ?: return
            val options = listOf(PlayerLink.AUTO to "Automático (o que estiver tocando)") + link.players()
            options.forEach { (pkg, name) ->
                val selected = link.preferred == pkg
                list.addView(label((if (selected) "●  " else "○  ") + name, 16f, if (selected) teal else ink).apply {
                    setPadding(0, dp(10), 0, dp(10))
                    setOnClickListener {
                        link.preferred = pkg
                        fillPlayers()
                        refresh()
                    }
                })
            }
        }
        fillPlayers()

        c.addView(sectionTitle("Permissões"))
        c.addView(cardOf(
            permissionRow("Controlar players", "Acesso às notificações: deixa o Pulso ver o que está tocando",
                ::listenerOk) { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) },
            divider(),
            permissionRow("Abrir músicas no player", "Para tocar a Biblioteca do celular em players como o Gramophone",
                { Settings.canDrawOverlays(this) }) {
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            },
            divider(),
            permissionRow("Biblioteca de músicas", "Para a Biblioteca do celular e as letras", {
                granted(Manifest.permission.READ_MEDIA_AUDIO)
            }) { requestPermissions(arrayOf(Manifest.permission.READ_MEDIA_AUDIO), 2) },
            divider(),
            permissionRow("Todos os arquivos (opcional)", "Só para letras em arquivos .lrc separados", {
                Environment.isExternalStorageManager()
            }) {
                startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:$packageName")))
            },
        ))
        c.addView(sectionTitle("Dica"))
        c.addView(cardOf(label(
            "Tocar, pausar, pular, volume, capa e letra funcionam com qualquer player. " +
                "A biblioteca na pulseira depende do player permitir navegação (o Symfonium " +
                "permite; alguns serviços de streaming não). As letras vêm das tags dos " +
                "arquivos e, se faltar, do LRCLIB.",
            14f, muted)))
    }

    private fun buildClaude(c: LinearLayout) {
        appHeader(c, R.drawable.app_claude, "Claude", "Avisos, uso do plano e respostas", ::claudeState)

        c.addView(sectionTitle("Responder pela pulseira"))
        val remoteLabel = label("", 15f, ink)
        val remoteBtn = flatButton("") {
            BridgeService.feed?.let { it.setRemote(!it.remote) }
            refresh()
        }
        c.addView(cardOf(
            label("Com isso ligado, pedidos de permissão e perguntas do Claude Code esperam a " +
                "resposta na pulseira. Desligue quando estiver no PC.", 14f, muted),
            space(10), remoteLabel, remoteBtn,
        ))
        updaters += {
            val on = BridgeService.feed?.remote == true
            remoteLabel.text = if (on) "Ligado" else "Desligado"
            remoteLabel.setTextColor(if (on) teal else muted)
            remoteBtn.text = if (on) "Desligar" else "Ligar"
        }

        c.addView(sectionTitle("Conexão com o PC"))
        val token = label("", 15f, ink).apply { typeface = Typeface.MONOSPACE }
        c.addView(cardOf(
            label("O PC manda avisos e perguntas para a porta ${ClaudeFeed.LAN_PORT} " +
                "(Wi-Fi de casa ou Tailscale), sempre com este token:", 14f, muted),
            space(10), token, space(4),
            row(
                flatButton("Mostrar") {
                    tokenShown = !tokenShown
                    (it as Button).text = if (tokenShown) "Ocultar" else "Mostrar"
                    refresh()
                },
                flatButton("Copiar") {
                    val t = BridgeService.feed?.token ?: return@flatButton
                    getSystemService(ClipboardManager::class.java)
                        .setPrimaryClip(ClipData.newPlainText("Token do Elo", t))
                    toast("Token copiado")
                },
            ),
        ))
        updaters += {
            val t = BridgeService.feed?.token
            token.text = when {
                t == null -> "(inicie o Elo)"
                tokenShown -> t
                else -> "•".repeat(12) + t.takeLast(4)
            }
        }

        c.addView(sectionTitle("Histórico"))
        c.addView(cardOf(
            label("Os últimos avisos ficam guardados para aparecer no app Claude da pulseira.", 14f, muted),
            space(4),
            flatButton("Limpar avisos") {
                BridgeService.feed?.clear()
                toast("Avisos apagados")
                refresh()
            },
        ))
    }

    private fun buildRecado(c: LinearLayout) {
        appHeader(c, R.drawable.app_recado, "Recado", "WhatsApp, Telegram e mais", ::recadoState)

        c.addView(sectionTitle("Permissão"))
        c.addView(cardOf(
            permissionRow("Acesso às notificações", "Para o Recado ler e responder as conversas",
                ::listenerOk) { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) },
        ))

        c.addView(sectionTitle("Apps de mensagem"))
        val appRows = Messages.APPS.flatMapIndexed { i, app ->
            listOfNotNull(if (i > 0) divider() else null, appToggleRow(app))
        }
        c.addView(cardOf(*appRows.toTypedArray()))

        c.addView(sectionTitle("Respostas prontas"))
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
        c.addView(cardOf(
            label("Aparecem no Recado em \"Respostas prontas\". Uma por linha.", 14f, muted),
            space(10), box, space(4),
            row(
                primaryButton("Salvar") {
                    val lines = box.text.toString().split("\n").map { it.trim() }.filter { it.isNotEmpty() }
                    prefs().edit().putString("wa_replies", lines.joinToString("\n")).apply()
                    toast("${lines.size} respostas salvas")
                },
                flatButton("Restaurar padrão") {
                    prefs().edit().remove("wa_replies").apply()
                    box.setText(Messages.DEFAULT_REPLIES.joinToString("\n"))
                    toast("Respostas padrão restauradas")
                },
            ),
        ))

        c.addView(sectionTitle("Conversas"))
        c.addView(cardOf(
            label("Só aparecem conversas que mandaram mensagem desde que o acesso foi liberado. " +
                "Dá para responder enquanto a notificação da conversa estiver no celular.", 14f, muted),
            space(4),
            flatButton("Limpar conversas") {
                Messages.clear()
                toast("Conversas apagadas da pulseira")
                refresh()
            },
        ))
    }

    private fun buildRole(c: LinearLayout) {
        appHeader(c, R.drawable.app_role, "Rolê", "Controle de vídeos curtos", ::roleState)

        c.addView(sectionTitle("Permissão"))
        c.addView(cardOf(
            permissionRow("Controle de vídeos", "Para a pulseira passar e curtir vídeos",
                ::remoteOk) { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) },
        ))
        c.addView(cardOf(
            label("Em Acessibilidade, abra \"Apps instalados\" (ou \"Serviços baixados\"), toque em " +
                "\"Elo: controle de vídeos (Rolê)\" e ative. O Android mostra um aviso porque esse tipo de " +
                "permissão pode ver e tocar na tela; o Elo só a usa no YouTube, Instagram, TikTok e Kwai, " +
                "e só quando você usa o Rolê na pulseira.", 14f, muted),
        ))

        c.addView(sectionTitle("Como usar"))
        c.addView(cardOf(
            label("Abra os Shorts, Reels ou TikTok no celular e deixe a tela ligada. Na pulseira: deslize " +
                "para cima para o próximo vídeo e para baixo para o anterior, toque no meio para pausar " +
                "e em ♥ para curtir.", 14f, muted),
        ))
    }

    private fun buildRumo(c: LinearLayout) {
        appHeader(c, R.drawable.app_rumo, "Rumo", "Navegação a pé, de bike ou de carro", ::rumoState)
        val osm = BridgeService.rumo

        c.addView(sectionTitle("Rota"))
        c.addView(cardOf(
            label("Como você vai", 16f, ink),
            space(6),
            choiceRow(listOf("pedestrian" to "A pé", "bicycle" to "Bike", "car" to "Carro"),
                { osm?.mode }) { osm?.mode = it },
            space(14),
            divider(),
            space(10),
            toggleRow("Vibrar a direção", { osm?.vibe == "direction" }) {
                osm?.vibe = if (osm?.vibe == "direction") "simple" else "direction"
            },
            space(6),
            label(VIBE_LEGEND, 14f, muted),
        ))

        c.addView(sectionTitle("Lugares salvos"))
        val places = osm?.places() ?: org.json.JSONArray()
        val list = mutableListOf<View>()
        if (places.length() == 0) list += label("Nenhum lugar salvo ainda. Busque abaixo e toque em Salvar.", 14f, muted)
        for (i in 0 until places.length()) {
            val p = places.getJSONObject(i)
            if (i > 0) list += divider()
            list += row(
                label(p.getString("name"), 16f, ink).apply {
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                },
                flatButton("Apagar") { osm?.deletePlace(i); show(Screen.RUMO) },
            )
        }
        c.addView(cardOf(*list.toTypedArray()))

        c.addView(sectionTitle("Adicionar lugar"))
        fun field(hintText: String) = EditText(this).apply {
            setTextColor(ink)
            setHintTextColor(muted)
            hint = hintText
            textSize = 16f
            isSingleLine = true
            background = rounded(bg, dp(12), line)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        val name = field("Nome na pulseira (ex.: Casa)")
        val query = field("Endereço ou lugar")
        val results = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        c.addView(cardOf(
            label("A busca usa os mapas offline do OsmAnd, perto de onde você está.", 14f, muted),
            space(10), name, space(8), query, space(4),
            primaryButton("Buscar") {
                val q = query.text.toString().trim()
                if (q.isEmpty() || osm == null) return@primaryButton
                results.removeAllViews()
                results.addView(label("Buscando...", 14f, muted))
                Thread {
                    val res = osm.search(q)
                    runOnUiThread {
                        results.removeAllViews()
                        val arr = res.optJSONArray("results")
                        if (arr == null || arr.length() == 0) {
                            results.addView(label(res.optString("error", "Nada encontrado"), 14f, amber))
                            return@runOnUiThread
                        }
                        for (i in 0 until arr.length()) {
                            val r = arr.getJSONObject(i)
                            val d = r.getInt("distance")
                            val dist = if (d < 0) "" else if (d < 1000) " · $d m" else " · %.1f km".format(d / 1000.0)
                            results.addView(divider())
                            results.addView(row(
                                label(r.getString("name") + "\n" + r.optString("type") + dist, 14f, ink).apply {
                                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                                },
                                flatButton("Salvar") {
                                    val n = name.text.toString().trim().ifEmpty { r.getString("name") }
                                    osm.savePlace(n, r.getDouble("lat"), r.getDouble("lon"))
                                    toast("$n salvo")
                                    show(Screen.RUMO)
                                },
                            ))
                        }
                    }
                }.start()
            },
            results,
        ))

        c.addView(sectionTitle("Como usar"))
        c.addView(cardOf(
            label("Na pulseira, abra o Rumo e escolha um lugar salvo ou toque em Buscar e digite no teclado. " +
                "O OsmAnd calcula a rota a pé, de bike ou de carro (funciona offline com o mapa da cidade " +
                "baixado) e a pulseira mostra a próxima curva e vibra antes de cada uma. O modo também " +
                "pode ser trocado na própria pulseira.", 14f, muted),
        ))
    }

    private fun buildPedido(c: LinearLayout) {
        appHeader(c, R.drawable.app_pedido, "Pedido", "Entregas e corridas em andamento", ::pedidoState)

        c.addView(sectionTitle("Permissão"))
        c.addView(cardOf(
            permissionRow("Acesso às notificações", "Para o Pedido acompanhar entregas e corridas",
                ::listenerOk) { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) },
        ))

        c.addView(sectionTitle("Vibrar na pulseira"))
        val alertLabel = label("", 15f, ink)
        val alertBtn = flatButton("") {
            Orders.alert = !Orders.alert
            refresh()
        }
        c.addView(cardOf(
            label("Os apps atualizam a mesma notificação a cada etapa, e o Zepp não repassa essas " +
                "atualizações. Com isso ligado, o Elo manda um aviso curto a cada mudança e a pulseira vibra. " +
                "No app Zepp, deixe os avisos do Elo ligados.", 14f, muted),
            space(10), alertLabel, alertBtn,
        ))
        updaters += {
            val on = Orders.alert
            alertLabel.text = if (on) "Ligado" else "Desligado"
            alertLabel.setTextColor(if (on) teal else muted)
            alertBtn.text = if (on) "Desligar" else "Ligar"
        }

        c.addView(sectionTitle("Apps"))
        val rows = Orders.APPS.flatMapIndexed { i, app ->
            listOfNotNull(if (i > 0) divider() else null,
                toggleRow("${app.label}  ·  ${app.kind}", { Orders.isOn(app.id) }) {
                    Orders.setOn(this, app.id, !Orders.isOn(app.id))
                })
        }
        c.addView(cardOf(*rows.toTypedArray()))

        c.addView(sectionTitle("Pedidos"))
        c.addView(cardOf(
            label("Só entram notificações de acompanhamento (pedido, entrega, corrida, pacote). " +
                "Promoções e cupons ficam de fora. Pedidos encerrados somem da pulseira depois de 6 horas.",
                14f, muted),
            space(4),
            flatButton("Limpar pedidos") {
                Orders.clear()
                toast("Pedidos apagados da pulseira")
                refresh()
            },
        ))
    }

    private fun buildAvisos(c: LinearLayout) {
        appHeader(c, R.drawable.app_avisos, "Avisos", "Central de notificações que abre o app certo", ::avisosState)

        c.addView(sectionTitle("Na pulseira"))
        c.addView(cardOf(
            label("O Avisos junta as mensagens novas do Recado, as mudanças do Pedido e os avisos do Claude. " +
                "Tocar num aviso abre o app certo, direto na conversa, no pedido ou no aviso.", 14f, muted),
        ))

        c.addView(sectionTitle("Avisar pelo Elo"))
        c.addView(cardOf(
            label("Para os apps ligados aqui, o Elo manda o próprio aviso a cada mensagem ou pedido novo, " +
                "e a pulseira vibra. Aí, no app Zepp (Perfil → Band 7 → Notificações), dá para desligar " +
                "esses apps e deixar só o Elo ligado: a pulseira vibra uma vez por aviso, sempre no mesmo formato.",
                14f, muted),
        ))
        c.addView(space(10))
        val msgRows = Messages.APPS.flatMapIndexed { i, app ->
            listOfNotNull(if (i > 0) divider() else null, relayRow(app.id, app.label))
        }
        c.addView(cardOf(*msgRows.toTypedArray()))
        c.addView(space(10))
        val orderRows = Orders.APPS.flatMapIndexed { i, app ->
            listOfNotNull(if (i > 0) divider() else null, relayRow(app.id, "${app.label}  ·  ${app.kind}"))
        }
        c.addView(cardOf(*orderRows.toTypedArray()))
        c.addView(label("Os avisos do Claude já vêm do Elo.", 13f, muted)
            .apply { setPadding(dp(4), dp(8), dp(4), 0) })

        c.addView(sectionTitle("Lista"))
        c.addView(cardOf(
            label("Avisos lidos somem depois de um dia, e os outros depois de três.", 14f, muted),
            space(4),
            flatButton("Limpar avisos") {
                Inbox.clear()
                toast("Avisos apagados da pulseira")
                refresh()
            },
        ))
    }

    private fun relayRow(appId: String, text: String) =
        toggleRow(text, { Inbox.isRelayed(appId) }) { Inbox.setRelayed(this, appId, !Inbox.isRelayed(appId)) }

    private fun avisosState(): Pair<String, Int> {
        val unread = Inbox.unread()
        val relay = Inbox.relayCount()
        val r = if (relay > 0) " · $relay apps pelo Elo" else ""
        return when {
            !listenerOk() -> "Falta liberar as notificações" to amber
            unread == 0 -> "Nenhum aviso novo$r" to muted
            else -> (if (unread == 1) "1 aviso novo" else "$unread avisos novos") + r to green
        }
    }

    private fun buildPalco(c: LinearLayout) {
        Palco.wake(this)
        appHeader(c, R.drawable.app_palco, "Palco", "Passador de slides para qualquer PC", ::palcoState)

        c.addView(sectionTitle("Permissão"))
        c.addView(cardOf(
            permissionRow("Bluetooth", "Para o celular funcionar como teclado do PC", {
                Palco.permitted(this)
            }) {
                requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT,
                    Manifest.permission.BLUETOOTH_ADVERTISE), 4)
            },
        ))

        c.addView(sectionTitle("Parear um PC"))
        c.addView(cardOf(
            label("O celular aparece para o PC como um teclado Bluetooth. Funciona em qualquer PC ou Mac e " +
                "com qualquer programa de apresentação, sem instalar nada.\n\n" +
                "1. Com esta tela aberta (ou o Palco aberto na pulseira), o celular fica visível como teclado.\n" +
                "2. No PC, abra as configurações de Bluetooth e adicione um dispositivo: escolha \"" +
                (deviceName() ?: "o celular") + "\".\n" +
                "3. Aceite o pareamento no celular. Pronto: o PC aparece abaixo como conectado.\n\n" +
                "Depois disso, basta abrir o Palco na pulseira que o PC reconecta sozinho.",
                14f, muted),
        ))

        c.addView(sectionTitle("PCs"))
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        c.addView(cardOf(list))
        var shown = ""
        updaters += {
            Palco.wake(this)
            val hosts = Palco.hosts()
            val current = Palco.connectedName()
            val sig = hosts.joinToString { it.first } + "|" + current + "|" + Palco.permitted(this)
            if (sig != shown) {
                shown = sig
                list.removeAllViews()
                if (!Palco.permitted(this)) list.addView(label("Libere o Bluetooth acima.", 14f, amber))
                else if (hosts.isEmpty()) list.addView(label("Nenhum PC pareado ainda.", 14f, muted))
                hosts.forEachIndexed { i, (addr, name) ->
                    if (i > 0) list.addView(divider())
                    val on = current != null && Palco.connectedName() == name
                    list.addView(row(
                        label(name + if (on) "\nConectado" else "", 15f, if (on) teal else ink).apply {
                            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                        },
                        flatButton("Esquecer") {
                            Palco.forget(this, addr)
                            toast("$name esquecido. Remova o teclado também no PC.")
                            refresh()
                        },
                    ))
                }
            }
        }

        c.addView(sectionTitle("Na pulseira"))
        c.addView(cardOf(
            label("Próximo e Anterior são as setas do teclado (ou deslize para cima e para baixo). " +
                "Tela preta é a tecla B, Iniciar é F5 e Sair é Esc, que servem no PowerPoint, " +
                "LibreOffice Impress, Google Slides e leitores de PDF em tela cheia. " +
                "O cronômetro roda na pulseira e vibra quando faltam 5 min, 1 min e quando o tempo acaba.",
                14f, muted),
        ))
    }

    private fun deviceName(): String? = try {
        if (Palco.permitted(this)) getSystemService(android.bluetooth.BluetoothManager::class.java)?.adapter?.name
        else null
    } catch (_: SecurityException) { null }

    // ------------------------------------------------------------ live state

    private fun palcoState(): Pair<String, Int> {
        if (!Palco.permitted(this)) return "Falta liberar o Bluetooth" to amber
        val name = Palco.connectedName()
        return when {
            name != null -> "Conectado a $name" to green
            Palco.hosts().isEmpty() -> "Nenhum PC pareado" to muted
            else -> "PC desconectado" to ink
        }
    }

    private fun pedidoState(): Pair<String, Int> {
        val (open, done) = Orders.counts()
        return when {
            !listenerOk() -> "Falta liberar as notificações" to amber
            open == 0 && done == 0 -> "Nenhum pedido em andamento" to muted
            open == 0 -> "$done encerrados" to ink
            else -> "$open em andamento" + (if (done > 0) " · $done encerrados" else "") to green
        }
    }

    private fun rumoState(): Pair<String, Int> {
        val osm = BridgeService.rumo ?: return "Elo parado" to muted
        if (osm.installed() == null) return "Instale o OsmAnd" to amber
        val n = osm.places().length()
        return (if (n == 0) "Nenhum lugar salvo" else "$n lugares salvos") to green
    }

    private fun remoteOk() = VideoRemoteService.instance != null

    private fun roleState(): Pair<String, Int> = when {
        !remoteOk() -> "Falta ativar o controle de vídeos" to amber
        else -> "Pronto para usar" to green
    }

    private fun pulsoState(): Pair<String, Int> {
        val link = BridgeService.link ?: return "Elo parado" to muted
        if (!BridgeService.running) return "Elo parado" to muted
        if (!listenerOk()) return "Falta liberar as notificações" to amber
        val (name, state) = link.summary()
        val fixed = if (link.preferred != PlayerLink.AUTO) " (fixo)" else ""
        return when {
            name == null -> "Nenhum player aberto" to muted
            state == "playing" -> "$name tocando$fixed" to green
            else -> "$name pausado$fixed" to ink
        }
    }

    private fun claudeState(): Pair<String, Int> {
        val feed = BridgeService.feed
        if (!BridgeService.running || feed == null) return "Elo parado" to muted
        val (events, five, week) = feed.summary()
        val usage = if (five != null && !five.isNaN()) "5h ${five.toInt()}% · semana ${week?.toInt() ?: 0}%"
        else "sem dados do plano"
        return "$events avisos · $usage" + (if (feed.remote) " · responde pela pulseira" else "") to
            (if (feed.remote) teal else green)
    }

    private fun recadoState(): Pair<String, Int> {
        val (chats, answerable) = Messages.counts()
        return when {
            !listenerOk() -> "Falta liberar as notificações" to amber
            chats == 0 -> "Nenhuma conversa ainda" to muted
            else -> "$chats conversas · $answerable podem ser respondidas" to green
        }
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private fun listenerOk(): Boolean {
        val listener = ComponentName(this, MediaNotificationListener::class.java).flattenToString()
        return Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
            ?.contains(listener) == true
    }

    private fun batteryOk() = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    private fun startBridge() {
        startForegroundService(Intent(this, BridgeService::class.java))
        ui.postDelayed(::refresh, 500)
    }

    private fun prefs() = getSharedPreferences("pulso", MODE_PRIVATE)

    private fun currentReplies(): List<String> =
        prefs().getString("wa_replies", null)?.split("\n")?.filter { it.isNotBlank() }
            ?: Messages.DEFAULT_REPLIES

    // ------------------------------------------------------------ building blocks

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

    private fun row(vararg views: View) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        views.forEach { addView(it) }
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

    private fun permissionRow(name: String, why: String, check: () -> Boolean, fix: () -> Unit): View {
        val badge = label("", 13f, Color.BLACK, bold = true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(6), dp(12), dp(6))
            setOnClickListener { if (!check()) fix() }
        }
        updaters += {
            val ok = check()
            badge.text = if (ok) "✓" else "Liberar"
            badge.setTextColor(if (ok) green else Color.BLACK)
            badge.background = if (ok) null else rounded(amber, dp(16))
        }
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

    /** A messaging app with an on/off pill; off hides its chats on the band. */
    private fun appToggleRow(app: Messages.App): View =
        toggleRow(app.label, { Messages.isOn(app.id) }) { Messages.setOn(this, app.id, !Messages.isOn(app.id)) }

    /** Pills for picking one of [options] (key to label). */
    private fun choiceRow(options: List<Pair<String, String>>, current: () -> String?, pick: (String) -> Unit): View {
        val box = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        options.forEach { (key, text) ->
            val pill = label(text, 14f, muted, bold = true).apply {
                gravity = Gravity.CENTER
                setPadding(dp(14), dp(8), dp(14), dp(8))
                setOnClickListener { pick(key); refresh() }
            }
            updaters += {
                val on = current() == key
                pill.setTextColor(if (on) Color.BLACK else muted)
                pill.background = if (on) rounded(teal, dp(18)) else rounded(Color.TRANSPARENT, dp(18), line)
            }
            box.addView(pill, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(8) })
        }
        return box
    }

    /** A name with an on/off pill; tapping either flips it. */
    private fun toggleRow(text: String, isOn: () -> Boolean, flipIt: () -> Unit): View {
        val name = label(text, 16f, ink)
        val pill = label("", 13f, Color.BLACK, bold = true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(6), dp(12), dp(6))
        }
        val flip = { _: View ->
            flipIt()
            refresh()
        }
        updaters += {
            val on = isOn()
            pill.text = if (on) "Ligado" else "Desligado"
            pill.setTextColor(if (on) Color.BLACK else muted)
            pill.background = if (on) rounded(teal, dp(16)) else rounded(Color.TRANSPARENT, dp(16), line)
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setOnClickListener(flip)
            pill.setOnClickListener(flip)
            addView(name, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            addView(pill)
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

/** What each count means when Rumo vibrates the direction (same table as band/rumo/pages/nav.js). */
private const val VIBE_LEGEND =
    "Ligado, o número de vibrações diz a manobra:\n" +
    "1 · vire à esquerda\n" +
    "2 · vire à direita\n" +
    "3 · retorno\n" +
    "4 · rotatória\n" +
    "Vibração longa · chegou\n" +
    "Vem um aviso antes da curva e outro na hora de virar. Desligado, é uma vibração só por curva."
