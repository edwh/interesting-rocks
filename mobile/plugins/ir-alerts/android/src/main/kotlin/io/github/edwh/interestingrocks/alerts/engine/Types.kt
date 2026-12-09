package io.github.edwh.interestingrocks.alerts.engine

// The wire types of nearby alerts (alerts.md 2.2) and the engine's own types (section 4), as plain Kotlin. The names
// and the meaning of every field are those of core/src/alerts/types.ts and core/src/ports/alerts.ts.

enum class Nearness(val wire: String) {
    CLOSE("close"),
    NORMAL("normal"),
    WIDE("wide");

    companion object {
        fun ofWire(s: String): Nearness = values().firstOrNull { it.wire == s } ?: throw IllegalArgumentException("nearness $s")
    }
}

enum class Units(val wire: String) {
    MI("mi"),
    KM("km");

    companion object {
        fun ofWire(s: String): Units = values().firstOrNull { it.wire == s } ?: throw IllegalArgumentException("units $s")
    }
}

enum class BuzzStyle(val wire: String) {
    VIBRATE("vibrate"),
    SOUND("sound"),
    QUIET("quiet");

    companion object {
        fun ofWire(s: String): BuzzStyle = values().firstOrNull { it.wire == s } ?: throw IllegalArgumentException("buzz $s")
    }
}

data class QuietHours(val enabled: Boolean, val startMin: Int, val endMin: Int)

/** The person's alert settings, resolved (alerts.md 2.2). The defaults are those of core/src/alerts/defaults.ts. */
data class AlertSettings(
    val layerKeys: List<String> = DEFAULT_LAYER_KEYS,
    val highlightsOnly: Boolean = true,
    val onlyUnvisited: Boolean = true,
    val nearness: Nearness = Nearness.NORMAL,
    val buzz: BuzzStyle = BuzzStyle.VIBRATE,
    val quietHours: QuietHours = QuietHours(true, Policy.quietDefaultStartMin, Policy.quietDefaultEndMin),
    val includeVehicles: Boolean = false,
    val units: Units = Units.MI,
    val showNamesOnLockScreen: Boolean = true,
    val pictures: Boolean = true,
    val autoStopHours: Int = 0,
) {
    companion object {
        val DEFAULT_LAYER_KEYS: List<String> = listOf(
            "goldsworthy", "gormley", "landart", "artwork", "prehistoric", "wells", "greenman",
            "follies", "trees", "caves", "rocks", "writers", "ghostsigns",
        )
    }
}

/** What the engine is given: one position reading (alerts.md 2.2). */
data class Fix(
    /** Epoch ms; may jump if the clock is changed. */
    val wallMs: Long,
    /** Monotonic ms (Android elapsedRealtime). */
    val elapsedMs: Long,
    val lat: Double,
    val lon: Double,
    /** 68% radius in metres; null means unknown, which the engine treats as unusable. */
    val accuracyM: Double?,
    /** Metres per second; null means unknown. */
    val speedMps: Double?,
    /** Local offset at wallMs in minutes east of UTC, for quiet hours. */
    val utcOffsetMin: Int,
)

// ---- the places database as the engine sees it (alerts.md 3.2) ----

data class LayerInfo(val idx: Int, val key: String, val name: String, val curated: Boolean)

data class PlaceInfo(val n: Int, val id: String, val name: String, val kind: String?, val layerIdx: Int, val lat5: Int, val lon5: Int)

data class PhotoInfo(val src: String, val page: String, val licence: String, val artist: String)

interface PlaceDirectory {
    fun layers(): List<LayerInfo>

    fun place(n: Int): PlaceInfo?

    /** The row numbers of the ids that exist; unknown ids are left out. */
    fun nOfIds(ids: Collection<String>): Map<String, Int>

    fun photo(n: Int): PhotoInfo?
}

enum class MarkKind { VISITED, WANTED, HIDDEN }

/** The person's marks, keyed by row number. Marks are inputs to the engine, not engine state. */
interface MarksView {
    fun has(kind: MarkKind, n: Int): Boolean
}

// ---- the wire model of an alert (alerts.md 2.2) ----

data class AlertPlace(
    val placeId: String,
    val name: String,
    val layerKey: String,
    val layerName: String,
    val kind: String?,
    val distanceM: Int,
    val bearingDeg: Int,
    val lat5: Int,
    val lon5: Int,
    val wanted: Boolean,
    val approx: Boolean,
)

/** The photo of an alert has the fields of the directory's photo (the model carries them cleaned). */
typealias AlertPhoto = PhotoInfo

enum class AlertKind(val wire: String) { SINGLE("single"), CLUSTER("cluster") }

data class AlertModel(
    val kind: AlertKind,
    /** At most [Policy.maxPlacesInModel]. */
    val places: List<AlertPlace>,
    /** Every place told, which may be more than `places` holds. */
    val total: Int,
    val title: String,
    val text: String,
    val bigText: String?,
    val lines: List<String>,
    val more: String?,
    val photo: AlertPhoto?,
    val credit: String?,
)

// ---- state operations (alerts.md 4.3) ----

sealed class StateOp {
    /** The wire name of the operation, as the trace fixtures write it. */
    abstract val op: String

    /** The place the operation is about; null for the two log operations. */
    abstract val placeId: String?

    data class Fire(
        override val placeId: String,
        val firedMs: Long,
        val rearmMs: Long,
        val lat5: Int,
        val lon5: Int,
        val radiusM: Int,
    ) : StateOp() {
        override val op: String get() = "fire"
    }

    data class Left(override val placeId: String) : StateOp() {
        override val op: String get() = "left"
    }

    data class Rearm(override val placeId: String, val rearmMs: Long) : StateOp() {
        override val op: String get() = "rearm"
    }

    data class Forget(override val placeId: String) : StateOp() {
        override val op: String get() = "forget"
    }

    data class Log(val atMs: Long) : StateOp() {
        override val op: String get() = "log"
        override val placeId: String? get() = null
    }

    data class PruneLog(val beforeMs: Long) : StateOp() {
        override val op: String get() = "pruneLog"
        override val placeId: String? get() = null
    }
}

/** A told place (alerts.md 4.3). `left` and `rearmMs` change in place when operations are applied. */
data class FiredEntry(
    val placeId: String,
    val firedMs: Long,
    var rearmMs: Long,
    var left: Boolean,
    val lat5: Int,
    val lon5: Int,
    val radiusM: Int,
)

/** The stored shape of the engine's state: entries sorted by place id so two copies compare equal. */
data class PersistedEngineState(val fired: List<FiredEntry> = emptyList(), val alertLog: List<Long> = emptyList())

/** The engine's state, held in memory. */
class EngineState {
    val fired: MutableMap<String, FiredEntry> = LinkedHashMap()

    /** Wall times of alerts shown in the last hour, ascending. */
    var alertLog: MutableList<Long> = ArrayList()
}

// ---- the engine's answer (alerts.md 4.1) ----

enum class NoneReason(val wire: String) {
    INVALID("invalid"),
    ACCURACY("accuracy"),
    STALE("stale"),
    JUMP("jump"),
    SPEED("speed"),
    QUIET("quiet"),
    RATE_GAP("rate_gap"),
    RATE_HOUR("rate_hour"),
    PENDING("pending"),
    IDLE("idle"),
}

enum class Priority(val wire: String) { HIGH("high"), BALANCED("balanced") }

data class RequestPlan(
    val priority: Priority,
    val intervalMs: Long,
    val minDistM: Int,
    /** 0 means none. */
    val maxDelayMs: Long,
    /** 0 to 3 as the table of section 4.7, and 4 for the stationary row "S". */
    val level: Int,
)

enum class Status(val wire: String) { ALERT("alert"), NONE("none") }

data class Decision(
    val status: Status,
    /** null when status is [Status.ALERT]. */
    val reason: NoneReason?,
    val alert: AlertModel?,
    /** State operations to persist, in order. The engine has already applied them to its own copy. */
    val ops: List<StateOp>,
    val request: RequestPlan,
    /** The nearest cheap-eligible place within the wide box, for tests and status; null when none. */
    val nearestM: Double?,
)
