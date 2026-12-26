package dev.smartband.bridge

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import java.io.ByteArrayOutputStream

/**
 * Launcher icons of the apps the band apps show (Recado's chats, Pedido's
 * orders), as PNGs. tools/make_app_icons.py turns them into the band's badges.
 */
object AppIcons {
    /** Package names of an app id from [Messages] or [Orders]. */
    private fun packagesOf(appId: String): Set<String>? =
        Messages.APPS.firstOrNull { it.id == appId }?.packages
            ?: Orders.APPS.firstOrNull { it.id == appId }?.packages

    /** The icon as a [size] px PNG, or null when the app is unknown or not installed. */
    fun png(context: Context, appId: String, size: Int): ByteArray? {
        val pm = context.packageManager
        for (pkg in packagesOf(appId) ?: return null) {
            val icon = try { pm.getApplicationIcon(pkg) } catch (_: Exception) { continue }
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            icon.setBounds(0, 0, size, size)
            icon.draw(Canvas(bmp))
            val out = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
            return out.toByteArray()
        }
        return null
    }
}
