package dev.smartband.bridge

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Notification access: reads WhatsApp, Telegram, Instagram and Discord notifications for the "Recado"
 * band app (see [Messages]) and unlocks MediaSessionManager.getActiveSessions() as a
 * fallback controller source. (Class name kept so the existing grant stays.)
 */
class MediaNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        Messages.init(this)
        // Pick up conversations that are already in the shade.
        try {
            activeNotifications?.forEach { Messages.onPosted(this, it) }
        } catch (_: Exception) {
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        Messages.onPosted(this, sbn)
    }
}
