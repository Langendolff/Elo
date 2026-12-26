package dev.smartband.bridge

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Notification access: reads WhatsApp, Telegram, Instagram and Discord notifications for the "Recado"
 * band app (see [Messages]), delivery and ride notifications for "Pedido"
 * (see [Orders]), and unlocks MediaSessionManager.getActiveSessions() as a
 * fallback controller source. (Class name kept so the existing grant stays.)
 */
class MediaNotificationListener : NotificationListenerService() {

    companion object {
        @Volatile private var instance: MediaNotificationListener? = null

        /** Takes another app's notification off the phone (Recado's "Dispensar"). */
        fun dismiss(notifKey: String) {
            try {
                instance?.cancelNotification(notifKey)
            } catch (_: Exception) {
            }
        }
    }

    override fun onListenerDisconnected() {
        instance = null
    }

    override fun onListenerConnected() {
        instance = this
        Messages.init(this)
        Inbox.init(this)
        // Pick up conversations and orders that are already in the shade.
        try {
            val active = activeNotifications ?: emptyArray()
            active.forEach { Messages.onPosted(this, it, quiet = true) }
            Messages.onListenerConnected(this, active)
            Orders.onListenerConnected(this, active)
        } catch (_: Exception) {
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        Messages.onPosted(this, sbn)
        Orders.onPosted(this, sbn)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification, rankingMap: RankingMap, reason: Int) {
        Messages.onRemoved(this, sbn, reason)
        Orders.onRemoved(this, sbn)
    }
}
