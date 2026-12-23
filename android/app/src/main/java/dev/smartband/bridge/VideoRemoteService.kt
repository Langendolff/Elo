package dev.smartband.bridge

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.media.AudioManager
import android.os.PowerManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject

/**
 * Rolê: the band's remote for short videos. Performs swipes and taps on the
 * phone screen; the accessibility config limits it to the short-video apps.
 */
class VideoRemoteService : AccessibilityService() {

    override fun onServiceConnected() { instance = this }
    override fun onDestroy() { if (instance === this) instance = null; super.onDestroy() }
    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    private val w get() = resources.displayMetrics.widthPixels.toFloat()
    private val h get() = resources.displayMetrics.heightPixels.toFloat()

    private fun stroke(path: Path, start: Long, dur: Long) = GestureDescription.StrokeDescription(path, start, dur)

    private fun swipe(fromY: Float, toY: Float): Boolean {
        val p = Path().apply { moveTo(w / 2, fromY); lineTo(w / 2, toY) }
        return dispatchGesture(GestureDescription.Builder().addStroke(stroke(p, 0, 220)).build(), null, null)
    }

    private fun taps(n: Int): Boolean {
        val b = GestureDescription.Builder()
        // Slightly left of center: away from the like/comment column on the right.
        val x = w * 0.42f
        val y = h * 0.45f
        for (i in 0 until n) b.addStroke(stroke(Path().apply { moveTo(x, y) }, i * 110L, 40))
        return dispatchGesture(b.build(), null, null)
    }

    /** The short-video app on screen, or null (other apps aren't visible to this service). */
    private fun currentApp(): String? = rootInActiveWindow?.packageName?.toString()?.takeIf { it in APPS }

    /** Best effort: the "@creator" shown on the current video. */
    private fun creator(): String? {
        val root = rootInActiveWindow ?: return null
        val queue = ArrayDeque<AccessibilityNodeInfo>().apply { add(root) }
        var seen = 0
        while (queue.isNotEmpty() && seen < 400) {
            val n = queue.removeFirst(); seen++
            val t = (n.text ?: n.contentDescription)?.toString()?.trim()
            if (t != null && t.startsWith("@") && t.length in 2..40 && n.isVisibleToUser) return t
            for (i in 0 until n.childCount) n.getChild(i)?.let(queue::add)
        }
        return null
    }

    fun act(action: String, q: Map<String, String>): JSONObject {
        val screenOn = getSystemService(PowerManager::class.java).isInteractive
        val app = currentApp()
        if (action == "status") return status(screenOn, app)
        if (action == "vol") {
            val am = getSystemService(AudioManager::class.java)
            am.adjustStreamVolume(AudioManager.STREAM_MUSIC,
                if (q["dir"] == "down") AudioManager.ADJUST_LOWER else AudioManager.ADJUST_RAISE, 0)
            return status(screenOn, app)
        }
        if (!screenOn) return JSONObject().put("error", "A tela do celular está desligada")
        if (app == null) return JSONObject().put("error", "Abra Shorts, Reels ou TikTok no celular")
        val ok = when (action) {
            "next" -> swipe(h * 0.75f, h * 0.25f)
            "prev" -> swipe(h * 0.25f, h * 0.75f)
            "pause" -> taps(1)
            "like" -> taps(2)
            else -> return JSONObject().put("error", "ação desconhecida")
        }
        return if (ok) JSONObject().put("ok", true).put("app", label(app))
        else JSONObject().put("error", "O celular recusou o gesto")
    }

    private fun status(screenOn: Boolean, app: String?): JSONObject {
        val am = getSystemService(AudioManager::class.java)
        return JSONObject()
            .put("enabled", true)
            .put("screenOn", screenOn)
            .put("app", app?.let(::label) ?: JSONObject.NULL)
            .put("creator", (if (app != null) creator() else null) ?: JSONObject.NULL)
            .put("volume", am.getStreamVolume(AudioManager.STREAM_MUSIC))
            .put("maxVolume", am.getStreamMaxVolume(AudioManager.STREAM_MUSIC))
    }

    companion object {
        @Volatile var instance: VideoRemoteService? = null
        val APPS = mapOf(
            "com.google.android.youtube" to "YouTube Shorts",
            "app.morphe.android.youtube" to "YouTube Shorts",
            "com.instagram.android" to "Instagram Reels",
            "com.zhiliaoapp.musically" to "TikTok",
            "com.ss.android.ugc.trill" to "TikTok",
            "com.kwai.video" to "Kwai",
        )
        fun label(pkg: String) = APPS[pkg] ?: pkg

        /** Entry point for the bridge: runs [action] on the main thread. */
        fun handle(action: String, q: Map<String, String>): JSONObject {
            val s = instance ?: return JSONObject().put("enabled", false)
                .put("error", "Ative o controle de vídeos no Elo (tela do Rolê)")
            val box = java.util.concurrent.LinkedBlockingQueue<JSONObject>(1)
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                box.offer(try { s.act(action, q) } catch (e: Exception) { JSONObject().put("error", e.toString()) })
            }
            return box.poll(3, java.util.concurrent.TimeUnit.SECONDS) ?: JSONObject().put("error", "sem resposta")
        }
    }
}
