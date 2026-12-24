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

    override fun onListenerConnected() {
        Messages.init(this)
        Inbox.init(this)
        // Pick up conversations and orders that are already in the shade.
        try {
            val active = activeNotifications ?: emptyArray()
            active.forEach { Messages.onPosted(this, it, quiet = true) }
            Orders.onListenerConnected(this, active)
        } catch (_: Exception) {
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        Messages.onPosted(this, sbn)
        Orders.onPosted(this, sbn)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        Orders.onRemoved(this, sbn)
    }
}
