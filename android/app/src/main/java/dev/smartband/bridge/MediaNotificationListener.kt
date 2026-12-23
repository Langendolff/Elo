package dev.smartband.bridge

import android.service.notification.NotificationListenerService

/** Exists only so the app can be granted notification access, which unlocks
 *  MediaSessionManager.getActiveSessions() as a fallback controller source. */
class MediaNotificationListener : NotificationListenerService()
