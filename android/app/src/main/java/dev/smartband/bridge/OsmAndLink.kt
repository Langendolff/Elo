package dev.smartband.bridge

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.location.Location
import android.os.IBinder
import android.util.Log
import net.osmand.aidlapi.IOsmAndAidlCallback
import net.osmand.aidlapi.IOsmAndAidlInterface
import net.osmand.aidlapi.navigation.ADirectionInfo
import net.osmand.aidlapi.navigation.ANavigationUpdateParams
import net.osmand.aidlapi.navigation.NavigateParams
import net.osmand.aidlapi.navigation.StopNavigationParams
import net.osmand.aidlapi.search.SearchParams
import net.osmand.aidlapi.search.SearchResult
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Rumo: walking, cycling or driving navigation on the band, computed by
 * OsmAnd on the phone (offline maps). Talks to OsmAnd through its official AIDL API: search,
 * start/stop navigation and next-turn updates.
 */
class OsmAndLink(private val context: Context) {

    @Volatile private var api: IOsmAndAidlInterface? = null
    @Volatile private var pkg: String? = null
    @Volatile private var binding = false
    @Volatile private var navCallbackId = -1L

    private val prefs = context.getSharedPreferences("pulso", Context.MODE_PRIVATE)
    @Volatile private var turn: ADirectionInfo? = null
    @Volatile private var turnAt = 0L
    private var destName: String?
        get() = prefs.getString("rumo_dest", null)
        set(v) { prefs.edit().putString("rumo_dest", v).apply() }

    /** Profile for new routes: pedestrian, bicycle or car. */
    var mode: String
        get() = prefs.getString("rumo_mode", null)?.takeIf { it in MODES } ?: MODES[0]
        set(v) { if (v in MODES) prefs.edit().putString("rumo_mode", v).apply() }

    /** Profile of the route under way (the band's warning distances follow it). */
    private var routeMode: String
        get() = prefs.getString("rumo_route_mode", null)?.takeIf { it in MODES } ?: mode
        set(v) { prefs.edit().putString("rumo_route_mode", v).apply() }

    /** Vibration: "simple" (one buzz per turn) or "direction" (count says which way). */
    var vibe: String
        get() = prefs.getString("rumo_vibe", null)?.takeIf { it in VIBES } ?: VIBES[0]
        set(v) { if (v in VIBES) prefs.edit().putString("rumo_vibe", v).apply() }

    fun prefsJson(): JSONObject = JSONObject().put("mode", mode).put("vibe", vibe)

    fun setPrefs(mode: String?, vibe: String?): JSONObject {
        mode?.let { this.mode = it }
        vibe?.let { this.vibe = it }
        return prefsJson()
    }


    private val callback = object : IOsmAndAidlCallback.Stub() {
        override fun onSearchComplete(resultSet: MutableList<SearchResult>?) {
            pendingSearch?.offer(resultSet ?: mutableListOf())
        }
        override fun onUpdate() {}
        override fun onAppInitialized() {}
        override fun onGpxBitmapCreated(bitmap: net.osmand.aidlapi.gpx.AGpxBitmap?) {}
        override fun updateNavigationInfo(directionInfo: ADirectionInfo?) {
            turn = directionInfo
            turnAt = System.currentTimeMillis()
        }
        override fun onContextMenuButtonClicked(buttonId: Int, pointId: String?, layerId: String?) {}
        override fun onVoiceRouterNotify(params: net.osmand.aidlapi.navigation.OnVoiceNavigationParams?) {}
        override fun onKeyEvent(params: android.view.KeyEvent?) {}
        override fun onLogcatMessage(params: net.osmand.aidlapi.logcat.OnLogcatMessageParams?) {}
    }

    @Volatile private var pendingSearch: LinkedBlockingQueue<MutableList<SearchResult>>? = null

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, service: IBinder) {
            binding = false
            api = IOsmAndAidlInterface.Stub.asInterface(service)
            Log.i(TAG, "connected to ${name.packageName}")
            subscribe()
        }
        override fun onServiceDisconnected(name: ComponentName) {
            api = null
            navCallbackId = -1
        }
        override fun onBindingDied(name: ComponentName) {
            api = null
            binding = false
            navCallbackId = -1
            try { context.unbindService(this) } catch (_: Exception) {}
        }
    }

    /** The installed OsmAnd package, if any. */
    fun installed(): String? = PACKAGES.firstOrNull {
        try { context.packageManager.getPackageInfo(it, 0); true } catch (_: Exception) { false }
    }

    private fun connect(): IOsmAndAidlInterface? {
        api?.let { return it }
        if (binding) return null
        val p = installed() ?: return null
        pkg = p
        binding = true
        val ok = try {
            context.bindService(Intent(ACTION).setPackage(p), connection, Context.BIND_AUTO_CREATE)
        } catch (e: Exception) {
            Log.w(TAG, "bind failed: $e"); false
        }
        if (!ok) binding = false
        return null
    }

    /** Waits up to [ms] for the connection (first use opens OsmAnd's service). */
    private fun await(ms: Long = 4000): IOsmAndAidlInterface? {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) {
            connect()?.let { return it }
            Thread.sleep(150)
        }
        return api
    }

    @Volatile private var subscribedAt = 0L

    private fun subscribe() {
        subscribedAt = System.currentTimeMillis()
        val a = api ?: return
        if (navCallbackId >= 0) try {
            a.registerForNavigationUpdates(ANavigationUpdateParams().apply {
                setSubscribeToUpdates(false); setCallbackId(navCallbackId)
            }, callback)
        } catch (_: Exception) {}
        try {
            val p = ANavigationUpdateParams().apply { setSubscribeToUpdates(true) }
            navCallbackId = a.registerForNavigationUpdates(p, callback)
            Log.i(TAG, "nav updates callback id $navCallbackId")
        } catch (e: Exception) {
            Log.w(TAG, "subscribe failed: $e")
        }
    }

    private fun here(a: IOsmAndAidlInterface): Pair<Double, Double>? = try {
        val info = a.appInfo
        (info?.lastKnownLocation ?: info?.mapLocation)?.let { it.latitude to it.longitude }
    } catch (e: Exception) {
        null
    }

    private fun distance(from: Pair<Double, Double>?, lat: Double, lon: Double): Int? {
        from ?: return null
        val out = FloatArray(1)
        Location.distanceBetween(from.first, from.second, lat, lon, out)
        return out[0].toInt()
    }

    // ------------------------------------------------------------ routes

    fun status(): JSONObject {
        val o = JSONObject()
        if (installed() == null) return o.put("error", "Instale o OsmAnd no celular")
        val a = await(2500) ?: return o.put("error", "Abrindo o OsmAnd...")
        val info = try { a.appInfo } catch (e: Exception) { null }
        val dest = info?.destinationLocation
        val navigating = dest != null
        o.put("navigating", navigating)
        o.put("vibe", vibe)
        if (!navigating) { destName = null; return o }
        o.put("mode", routeMode)
        if (System.currentTimeMillis() - turnAt > 8_000 && System.currentTimeMillis() - subscribedAt > 15_000) {
            Log.i(TAG, "no turn updates; subscribing again")
            subscribe()
        }
        o.put("dest", destName ?: "Destino")
        o.put("leftDistance", info.leftDistance)
        o.put("leftTime", info.leftTime)
        val t = turn
        val b = info.turnInfo
        val fromInfo = b?.getString("next_turn_type")?.let(::parseTurn)
        if (fromInfo != null && b.containsKey("next_turn_distance")) {
            // OsmAnd's route info: up to date even while standing still.
            o.put("turn", JSONObject()
                .put("type", fromInfo.first)
                .put("distance", b.getInt("next_turn_distance"))
                .put("exit", fromInfo.second)
                .put("street", b.getString("next_turn_name") ?: "")
                .put("leftSide", false))
        } else if (t != null && System.currentTimeMillis() - turnAt < 60_000) {
            o.put("turn", JSONObject()
                .put("type", t.turnType)
                .put("distance", t.distanceTo)
                .put("exit", t.exitNumber)
                .put("street", t.streetName ?: "")
                .put("leftSide", t.isLeftSide))
            if (t.leftDistance > 0) o.put("leftDistance", t.leftDistance)
            if (t.leftTime > 0) o.put("leftTime", t.leftTime)
        }
        return o
    }

    fun search(query: String): JSONObject {
        val a = await() ?: return err()
        val from = here(a) ?: return JSONObject().put("error", "O OsmAnd ainda não sabe onde você está")
        val box = LinkedBlockingQueue<MutableList<SearchResult>>(1)
        pendingSearch = box
        val started = try {
            a.search(SearchParams(query, SearchParams.SEARCH_TYPE_ALL, from.first, from.second, 3, 20), callback)
        } catch (e: Exception) {
            Log.w(TAG, "search failed: $e"); false
        }
        if (!started) return JSONObject().put("error", "O OsmAnd não fez a busca")
        val res = box.poll(15, TimeUnit.SECONDS) ?: return JSONObject().put("error", "A busca demorou demais")
        val items = res.map {
            JSONObject().put("name", it.localName ?: "?").put("type", it.localTypeName ?: "")
                .put("lat", it.latitude).put("lon", it.longitude)
                .put("distance", distance(from, it.latitude, it.longitude) ?: -1)
        }.sortedBy { it.getInt("distance") }.take(12)
        return JSONObject().put("results", JSONArray(items))
    }

    fun go(lat: Double, lon: Double, name: String, profile: String? = null): JSONObject {
        val m = profile?.takeIf { it in MODES } ?: mode
        val a = await() ?: return err()
        val located = try { a.appInfo?.lastKnownLocation != null } catch (e: Exception) { false }
        if (!located) return JSONObject().put("error",
            "O OsmAnd não sabe onde você está. Libere a localização dele e abra o mapa uma vez.")
        val ok = try {
            a.navigate(NavigateParams(null, 0.0, 0.0, name, lat, lon, m, true, true))
        } catch (e: Exception) {
            Log.w(TAG, "navigate failed: $e"); false
        }
        if (!ok) return JSONObject().put("error", "O OsmAnd não iniciou a rota")
        destName = name
        routeMode = m
        turn = null
        if (navCallbackId < 0) subscribe()
        return JSONObject().put("ok", true)
    }

    fun stop(): JSONObject {
        val a = await() ?: return err()
        try { a.stopNavigation(StopNavigationParams()) } catch (e: Exception) { Log.w(TAG, "stop: $e") }
        destName = null
        turn = null
        return JSONObject().put("ok", true)
    }

    /** "TR" -> 5, "RNDB3" -> (13, 3): OsmAnd's TurnType names. */
    private fun parseTurn(s: String): Pair<Int, Int>? {
        val m = Regex("^([A-Z]+)(\\d*)").find(s) ?: return null
        val id = TURN_IDS[m.groupValues[1]] ?: return null
        return id to (m.groupValues[2].toIntOrNull() ?: 0)
    }

    private fun err() = JSONObject().put("error",
        if (installed() == null) "Instale o OsmAnd no celular" else "O OsmAnd não respondeu")

    // ------------------------------------------------------------ saved places

    fun places(): JSONArray = try {
        JSONArray(prefs.getString("rumo_places", "[]"))
    } catch (e: Exception) {
        JSONArray()
    }

    fun placesJson(): JSONObject {
        val from = api?.let { here(it) }
        val list = places()
        for (i in 0 until list.length()) {
            val p = list.getJSONObject(i)
            p.put("distance", distance(from, p.getDouble("lat"), p.getDouble("lon")) ?: -1)
        }
        return JSONObject().put("places", list)
    }

    fun savePlace(name: String, lat: Double, lon: Double) {
        val list = places().put(JSONObject().put("name", name).put("lat", lat).put("lon", lon))
        prefs.edit().putString("rumo_places", list.toString()).apply()
    }

    fun deletePlace(index: Int) {
        val list = places()
        if (index in 0 until list.length()) list.remove(index)
        prefs.edit().putString("rumo_places", list.toString()).apply()
    }

    companion object {
        private const val TAG = "BandBridge"
        private const val ACTION = "net.osmand.aidl.OsmandAidlServiceV2"
        private val TURN_IDS = mapOf(
            "C" to 1, "TL" to 2, "TSLL" to 3, "TSHL" to 4, "TR" to 5, "TSLR" to 6, "TSHR" to 7,
            "KL" to 8, "KR" to 9, "TU" to 10, "TRU" to 11, "OFFR" to 12, "RNDB" to 13, "RNLB" to 14,
        )
        /** OsmAnd's app mode keys. */
        val MODES = listOf("pedestrian", "bicycle", "car")
        val VIBES = listOf("simple", "direction")
        private val PACKAGES = listOf("net.osmand.plus", "net.osmand", "net.osmand.dev")
    }
}
