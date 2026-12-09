package io.github.edwh.interestingrocks.alerts.engine

/** What eligibility reads: the settings, the layer indexes of the chosen alert layers, and the marks. */
class EligibilityContext(
    val settings: AlertSettings,
    val alertLayers: Set<Int>,
    val marks: MarksView,
)

/** An alert candidate that can be ranked (alerts.md 4.4 step 15). */
interface Rankable {
    val place: AlertPlace
    val n: Int
    val tier: Int
    val curated: Boolean
}

/**
 * The small rules of the engine, each a pure function: eligibility (4.5), radius (4.6), quiet hours (4.8 rule Q) and
 * ranking (4.4 step 15). The same rules as core/src/alerts/rules.ts.
 */
object Rules {
    /** The layer indexes of the chosen alert layers; keys that name no layer are ignored. */
    fun alertLayerIndexes(settings: AlertSettings, layers: List<LayerInfo>): Set<Int> {
        val keys = settings.layerKeys.toSet()
        return layers.filter { it.key in keys }.map { it.idx }.toSet()
    }

    /** Cheap eligibility, from the record and the marks only (no database read; no object per record). */
    fun eligible(n: Int, layer: Int, tier: Int, access: Int, ctx: EligibilityContext): Boolean {
        if (access == 3) return false
        if (ctx.marks.has(MarkKind.HIDDEN, n)) return false
        if (ctx.marks.has(MarkKind.VISITED, n) && ctx.settings.onlyUnvisited) return false
        if (ctx.marks.has(MarkKind.WANTED, n)) return true
        val layerOn = layer in ctx.alertLayers
        val tierOk = tier == 1 || !ctx.settings.highlightsOnly
        return layerOn && tierOk
    }

    /** The radius in metres at which a place is "near", for the person's nearness setting. */
    fun radiusFor(layerKey: String, nearness: Nearness, approx: Boolean): Int {
        val row = Policy.radiusTable.getValue(nearness)
        val base = if (layerKey in Policy.largeLayerKeys) row.large else row.ordinary
        return base + (if (approx) Policy.approxExtraM else 0)
    }

    /** Whether a wall time falls in quiet hours (alerts.md 4.8 rule Q). */
    fun isQuiet(wallMs: Long, utcOffsetMin: Int, quiet: QuietHours): Boolean {
        if (!quiet.enabled || quiet.startMin == quiet.endMin) return false
        val local = (((Math.floorDiv(wallMs, 60000L) + utcOffsetMin) % 1440) + 1440) % 1440
        return if (quiet.startMin > quiet.endMin) local >= quiet.startMin || local < quiet.endMin else quiet.startMin <= local && local < quiet.endMin
    }

    /** Wanted first, curated layer first, tier 1 before 2, nearer first, lower row number first. Returns a new list. */
    fun <T : Rankable> rankPlaces(places: List<T>): List<T> =
        places.sortedWith { a, b ->
            val w = (if (b.place.wanted) 1 else 0) - (if (a.place.wanted) 1 else 0)
            if (w != 0) return@sortedWith w
            val c = (if (b.curated) 1 else 0) - (if (a.curated) 1 else 0)
            if (c != 0) return@sortedWith c
            if (a.tier != b.tier) return@sortedWith a.tier.compareTo(b.tier)
            if (a.place.distanceM != b.place.distanceM) return@sortedWith a.place.distanceM.compareTo(b.place.distanceM)
            a.n.compareTo(b.n)
        }
}
