package io.github.edwh.interestingrocks.alerts.engine

/** One record of the points file as the engine needs it. Built only by the convenience visitor, never by the reader. */
data class Record(
    val n: Int,
    val lat5: Int,
    val lon5: Int,
    val layer: Int,
    val tier: Int,
    val access: Int,
    val approx: Boolean,
)

/**
 * What a box search hands each record to. The values are primitives, so a search over a few thousand records builds
 * no object per record (the design's `(Record) -> Unit` would; [PointIndex.forEachRecordInBox] is that form for the
 * tests and for callers that do not care).
 */
fun interface RecordVisitor {
    fun visit(n: Int, lat5: Int, lon5: Int, layer: Int, tier: Int, access: Int, approx: Boolean)
}

/** The points file as the engine sees it (alerts.md 3.2). */
interface PointIndex {
    val dataVersion: String
    val contentHash: String
    val layerCount: Int

    /**
     * Visits every record inside the box, both ends inclusive, and may visit a few outside it: callers re-test the
     * distance.
     */
    fun forEachInBox(minLat5: Int, maxLat5: Int, minLon5: Int, maxLon5: Int, visitor: RecordVisitor)
}

/** The design's object-per-record form of [PointIndex.forEachInBox]. */
fun PointIndex.forEachRecordInBox(minLat5: Int, maxLat5: Int, minLon5: Int, maxLon5: Int, visit: (Record) -> Unit) {
    forEachInBox(minLat5, maxLat5, minLon5, maxLon5) { n, lat5, lon5, layer, tier, access, approx ->
        visit(Record(n, lat5, lon5, layer, tier, access, approx))
    }
}
