package dev.smartband.bridge

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Notification access: reads WhatsApp notifications for the "Recado" band app
 * (see [WhatsApp]) and unlocks MediaSessionManager.getActiveSessions() as a
 * fallback controller source. (Class name kept so the existing grant stays.)
 */
class MediaNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        WhatsApp.init(this)
        // Pick up conversations that are already in the shade.
        try {
            activeNotifications?.forEach { WhatsApp.onPosted(this, it) }
        } catch (_: Exception) {
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        WhatsApp.onPosted(this, sbn)
    }
}
