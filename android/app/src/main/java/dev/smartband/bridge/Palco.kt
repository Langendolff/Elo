package dev.smartband.bridge

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import android.util.Log
import org.json.JSONObject
import java.util.UUID

/**
 * Slide remote ("Palco" band app). The phone shows up to the computer as a
 * Bluetooth LE keyboard (HID over GATT), which Windows, macOS and Linux take
 * without installing anything: pair the computer with "Elo Palco" once, like
 * a keyboard. The band's taps become arrow keys, b (black screen), F5 and Esc.
 *
 * BLE rather than the classic HID device profile, which many phones (the
 * Moto g84 among them) ship disabled.
 *
 * The phone advertises only while the band app or the settings screen is in
 * use (and a few minutes after), and not while a computer is connected.
 */
@SuppressLint("MissingPermission") // every entry point checks [permitted] first
object Palco {
    private const val TAG = "BandBridge"
    private const val PREF_HOSTS = "palco_hosts" // computers that subscribed to key reports: "address|name"
    private const val REPORT_ID: Byte = 1
    private const val ADVERTISE_FOR_MS = 5 * 60_000L

    /** Band key -> HID keyboard usage. */
    private val USAGES = mapOf(
        "next" to 0x4F,  // Right arrow
        "prev" to 0x50,  // Left arrow
        "black" to 0x05, // b: black screen in PowerPoint, Impress, Google Slides, Keynote
        "start" to 0x3E, // F5
        "stop" to 0x29,  // Esc
    )

    /** A plain keyboard: report 1 = modifiers, reserved, six keys. No LEDs. */
    private val REPORT_MAP = byteArrayOf(
        0x05, 0x01, 0x09, 0x06, 0xA1.toByte(), 0x01, 0x85.toByte(), REPORT_ID,
        0x05, 0x07, 0x19, 0xE0.toByte(), 0x29, 0xE7.toByte(), 0x15, 0x00, 0x25, 0x01,
        0x75, 0x01, 0x95.toByte(), 0x08, 0x81.toByte(), 0x02,
        0x95.toByte(), 0x01, 0x75, 0x08, 0x81.toByte(), 0x01,
        0x95.toByte(), 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
        0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81.toByte(), 0x00,
        0xC0.toByte(),
    )

    private fun uuid16(v: Int) = UUID.fromString("%08x-0000-1000-8000-00805f9b34fb".format(v))
    private val HID_SERVICE = uuid16(0x1812)
    private val HID_INFO = uuid16(0x2A4A)
    private val HID_REPORT_MAP = uuid16(0x2A4B)
    private val HID_CONTROL = uuid16(0x2A4C)
    private val HID_REPORT = uuid16(0x2A4D)
    private val HID_PROTOCOL = uuid16(0x2A4E)
    private val DIS_SERVICE = uuid16(0x180A)
    private val DIS_MANUFACTURER = uuid16(0x2A29)
    private val DIS_PNP = uuid16(0x2A50)
    private val BAT_SERVICE = uuid16(0x180F)
    private val BAT_LEVEL = uuid16(0x2A19)
    private val CCCD = uuid16(0x2902)
    private val REPORT_REF = uuid16(0x2908)

    private var appContext: Context? = null
    private var server: BluetoothGattServer? = null
    private var report: BluetoothGattCharacteristic? = null
    private val connected = HashMap<String, BluetoothDevice>()
    @Volatile private var host: BluetoothDevice? = null
    private var advertiseUntil = 0L
    @Volatile var lastError: String? = null
        private set

    private fun prefs() = appContext?.getSharedPreferences("pulso", Context.MODE_PRIVATE)

    fun permitted(context: Context) =
        context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED &&
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED

    private fun manager(context: Context): BluetoothManager? = context.getSystemService(BluetoothManager::class.java)
    private fun adapter(context: Context): BluetoothAdapter? = manager(context)?.adapter

    // ------------------------------------------------------------ known computers

    /** Computers that used the keyboard before: (address, name), most recent first. */
    fun hosts(): List<Pair<String, String>> =
        (prefs()?.getString(PREF_HOSTS, "") ?: "").split("\n").filter { it.contains('|') }
            .map { it.substringBefore('|') to it.substringAfter('|') }

    private fun remember(device: BluetoothDevice) {
        val name = device.name ?: device.address
        val list = listOf(device.address to name) + hosts().filter { it.first != device.address }
        prefs()?.edit()?.putString(PREF_HOSTS, list.take(10).joinToString("\n") { "${it.first}|${it.second}" })?.apply()
    }

    @Synchronized
    fun forget(context: Context, address: String) {
        prefs()?.edit()?.putString(PREF_HOSTS,
            hosts().filter { it.first != address }.joinToString("\n") { "${it.first}|${it.second}" })?.apply()
        if (host?.address == address) host = null
        if (permitted(context)) try {
            adapter(context)?.getRemoteDevice(address)?.let { d ->
                // Unpair too, so the computer does not reconnect to a keyboard it no longer knows.
                d.javaClass.getMethod("removeBond").invoke(d)
            }
        } catch (_: Exception) {
        }
    }

    fun connectedName(): String? = host?.let { it.name ?: it.address }

    // ------------------------------------------------------------ GATT server

    private val pendingServices = ArrayList<BluetoothGattService>()

    private val gattCallback = object : BluetoothGattServerCallback() {
        override fun onServiceAdded(status: Int, service: BluetoothGattService) {
            val next = synchronized(this@Palco) { if (pendingServices.isEmpty()) null else pendingServices.removeAt(0) }
            if (next != null) server?.addService(next)
        }

        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            synchronized(this@Palco) {
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    connected[device.address] = device
                    // A computer that used the keyboard before keeps its subscription across connections.
                    if (hosts().any { it.first == device.address }) useHost(device)
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    connected.remove(device.address)
                    if (host?.address == device.address) host = null
                }
                // A connection ends connectable advertising on its own: start over from the real state.
                appContext?.let { restartAdvertising(it) }
            }
        }

        override fun onCharacteristicReadRequest(device: BluetoothDevice, requestId: Int, offset: Int,
                                                 c: BluetoothGattCharacteristic) {
            val value = when (c.uuid) {
                HID_INFO -> byteArrayOf(0x11, 0x01, 0x00, 0x02) // HID 1.11, no country, normally connectable
                HID_REPORT_MAP -> REPORT_MAP
                HID_REPORT -> ByteArray(8)
                HID_PROTOCOL -> byteArrayOf(0x01) // report protocol
                DIS_MANUFACTURER -> "Elo".toByteArray()
                DIS_PNP -> byteArrayOf(0x02, 0x6B, 0x1D, 0x46, 0x02, 0x00, 0x01) // USB vendor 0x1D6B (Linux Foundation)
                BAT_LEVEL -> byteArrayOf(100)
                else -> ByteArray(0)
            }
            respond(device, requestId, offset, value)
        }

        override fun onDescriptorReadRequest(device: BluetoothDevice, requestId: Int, offset: Int,
                                             d: BluetoothGattDescriptor) {
            val value = when (d.uuid) {
                REPORT_REF -> byteArrayOf(REPORT_ID, 0x01) // input report
                CCCD -> if (d.characteristic.uuid == HID_REPORT && host?.address == device.address)
                    BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
                else -> ByteArray(0)
            }
            respond(device, requestId, offset, value)
        }

        override fun onDescriptorWriteRequest(device: BluetoothDevice, requestId: Int, d: BluetoothGattDescriptor,
                                              preparedWrite: Boolean, responseNeeded: Boolean, offset: Int,
                                              value: ByteArray?) {
            if (d.uuid == CCCD && d.characteristic.uuid == HID_REPORT && value != null && value.isNotEmpty()) {
                synchronized(this@Palco) {
                    if (value[0].toInt() and 1 != 0) useHost(device)
                    else if (host?.address == device.address) host = null
                }
            }
            if (responseNeeded) server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
        }

        override fun onCharacteristicWriteRequest(device: BluetoothDevice, requestId: Int,
                                                  c: BluetoothGattCharacteristic, preparedWrite: Boolean,
                                                  responseNeeded: Boolean, offset: Int, value: ByteArray?) {
            // Control point and protocol mode: nothing to do.
            if (responseNeeded) server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
        }
    }

    private fun respond(device: BluetoothDevice, requestId: Int, offset: Int, value: ByteArray) {
        val part = if (offset in 0..value.size) value.copyOfRange(offset, value.size) else ByteArray(0)
        server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, part)
    }

    private fun useHost(device: BluetoothDevice) {
        host = device
        remember(device)
        Log.i(TAG, "palco: keyboard in use by ${device.name ?: device.address}")
        appContext?.let { updateAdvertising(it) }
    }

    private fun buildServer(context: Context): BluetoothGattServer? {
        val s = manager(context)?.openGattServer(context.applicationContext, gattCallback) ?: return null
        val enc = BluetoothGattCharacteristic.PERMISSION_READ_ENCRYPTED
        val encWrite = BluetoothGattCharacteristic.PERMISSION_WRITE_ENCRYPTED
        val read = BluetoothGattCharacteristic.PROPERTY_READ

        val hid = BluetoothGattService(HID_SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        hid.addCharacteristic(BluetoothGattCharacteristic(HID_INFO, read, enc))
        hid.addCharacteristic(BluetoothGattCharacteristic(HID_REPORT_MAP, read, enc))
        hid.addCharacteristic(BluetoothGattCharacteristic(HID_CONTROL,
            BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE, encWrite))
        hid.addCharacteristic(BluetoothGattCharacteristic(HID_PROTOCOL,
            read or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE, enc or encWrite))
        val rep = BluetoothGattCharacteristic(HID_REPORT,
            read or BluetoothGattCharacteristic.PROPERTY_NOTIFY, enc)
        rep.addDescriptor(BluetoothGattDescriptor(CCCD,
            BluetoothGattDescriptor.PERMISSION_READ_ENCRYPTED or BluetoothGattDescriptor.PERMISSION_WRITE_ENCRYPTED))
        rep.addDescriptor(BluetoothGattDescriptor(REPORT_REF, BluetoothGattDescriptor.PERMISSION_READ_ENCRYPTED))
        hid.addCharacteristic(rep)
        report = rep

        val dis = BluetoothGattService(DIS_SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        dis.addCharacteristic(BluetoothGattCharacteristic(DIS_MANUFACTURER, read,
            BluetoothGattCharacteristic.PERMISSION_READ))
        dis.addCharacteristic(BluetoothGattCharacteristic(DIS_PNP, read, BluetoothGattCharacteristic.PERMISSION_READ))

        val bat = BluetoothGattService(BAT_SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        val level = BluetoothGattCharacteristic(BAT_LEVEL, read or BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ)
        level.addDescriptor(BluetoothGattDescriptor(CCCD,
            BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE))
        bat.addCharacteristic(level)

        // addService is asynchronous: one at a time, the next once the previous is in.
        pendingServices.clear()
        pendingServices += listOf(dis, bat)
        s.addService(hid)
        return s
    }

    // ------------------------------------------------------------ advertising

    /** The advertising set Elo wants alive; null = not advertising. One callback object per set. */
    private var current: AdvertiseCallback? = null
    private val advertising get() = current != null

    private class SetCallback : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings) {
            synchronized(this@Palco) {
                // Stopped (or replaced) before it finished starting: take it down now, or it
                // would advertise for as long as Elo runs.
                if (current !== this) {
                    stopSet(this)
                    return
                }
            }
            lastError = null
            Log.i(TAG, "palco: advertising")
        }

        override fun onStartFailure(errorCode: Int) {
            synchronized(this@Palco) { if (current === this) current = null }
            lastError = "O celular não conseguiu anunciar o teclado (erro $errorCode)"
            Log.w(TAG, "palco: advertise failed $errorCode")
        }
    }

    private fun stopSet(cb: AdvertiseCallback) {
        val ctx = appContext ?: return
        try { adapter(ctx)?.bluetoothLeAdvertiser?.stopAdvertising(cb) } catch (_: Exception) {}
    }

    /** Advertise while someone is using Palco and no computer is connected. */
    @Synchronized
    private fun updateAdvertising(context: Context) {
        val adv = adapter(context)?.bluetoothLeAdvertiser
        if (adv == null) {
            lastError = "Este celular não anuncia em Bluetooth LE"
            return
        }
        val want = host == null && System.currentTimeMillis() < advertiseUntil
        if (want && !advertising) {
            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
                .setConnectable(true)
                .setTimeout(0)
                .build()
            val data = AdvertiseData.Builder()
                .addServiceUuid(ParcelUuid(HID_SERVICE))
                .setIncludeDeviceName(false)
                .build()
            val scan = AdvertiseData.Builder().setIncludeDeviceName(true).build()
            val cb = SetCallback()
            current = cb
            adv.startAdvertising(settings, data, scan, cb)
        } else if (!want && advertising) {
            current?.let(::stopSet)
            current = null
            Log.i(TAG, "palco: advertising stopped")
        }
    }

    @Synchronized
    private fun restartAdvertising(context: Context) {
        current?.let(::stopSet)
        current = null
        updateAdvertising(context)
    }

    /**
     * Opens the keyboard and advertises for a few minutes. Called by the band
     * app on every status poll and by the settings screen, so the phone stops
     * advertising on its own once Palco is not in use.
     */
    @Synchronized
    fun wake(context: Context) {
        appContext = context.applicationContext
        if (!permitted(context)) return
        val bt = adapter(context) ?: return
        if (!bt.isEnabled) return
        if (server == null) server = buildServer(context)
        advertiseUntil = System.currentTimeMillis() + ADVERTISE_FOR_MS
        updateAdvertising(context)
        ui.removeCallbacks(idle)
        ui.postDelayed(idle, ADVERTISE_FOR_MS + 1000)
    }

    private val ui = android.os.Handler(android.os.Looper.getMainLooper())
    /** Stops advertising once nobody used Palco for [ADVERTISE_FOR_MS]. */
    private val idle = Runnable {
        val ctx = appContext ?: return@Runnable
        if (server != null && permitted(ctx)) updateAdvertising(ctx)
    }

    @Synchronized
    fun stop(context: Context) {
        if (!permitted(context)) return
        current?.let(::stopSet)
        current = null
        try {
            server?.close()
        } catch (_: Exception) {
        }
        server = null
        host = null
        connected.clear()
    }

    // ------------------------------------------------------------ to the band

    fun status(context: Context): JSONObject {
        wake(context)
        val bt = adapter(context)
        val h = host
        val (state, text) = when {
            !permitted(context) -> "off" to "Libere o Bluetooth no Elo"
            bt == null || !bt.isEnabled -> "off" to "Ligue o Bluetooth do celular"
            h != null -> "on" to (h.name ?: "PC")
            lastError != null -> "off" to lastError!!
            hosts().isEmpty() -> "off" to "Pareie o PC no Elo"
            else -> "wait" to "Esperando o PC..."
        }
        return JSONObject().put("state", state).put("name", text)
    }

    fun press(context: Context, key: String): JSONObject {
        val usage = USAGES[key] ?: return JSONObject().put("ok", false).put("error", "tecla desconhecida")
        val s = server
        val c = report
        val dev = host
        if (s == null || c == null || dev == null) {
            return JSONObject().put("ok", false).put("error", status(context).optString("name"))
        }
        return try {
            val down = ByteArray(8).also { it[2] = usage.toByte() }
            val ok = notify(s, dev, c, down)
            Thread.sleep(30)
            notify(s, dev, c, ByteArray(8))
            if (ok) JSONObject().put("ok", true) else JSONObject().put("ok", false).put("error", "PC não recebeu")
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.toString().take(80))
        }
    }

    @Suppress("DEPRECATION")
    private fun notify(s: BluetoothGattServer, dev: BluetoothDevice, c: BluetoothGattCharacteristic, v: ByteArray) =
        if (Build.VERSION.SDK_INT >= 33) {
            s.notifyCharacteristicChanged(dev, c, false, v) == BluetoothGatt.GATT_SUCCESS
        } else {
            c.value = v
            s.notifyCharacteristicChanged(dev, c, false)
        }
}
