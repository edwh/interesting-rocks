package io.github.edwh.interestingrocks.alerts.engine

import java.nio.ByteBuffer

/** A place for the engine tests: written into a real points file by the test encoder and read back by [PointsFile]. */
data class TestPlace(
    val n: Int,
    val id: String,
    val layer: Int,
    val lat: Double,
    val lon: Double,
    val name: String? = null,
    val kind: String? = null,
    val tier: Int = 1,
    val access: Int = 0,
    val approx: Boolean? = null,
    val photo: PhotoInfo? = null,
)

class TestWorld(val index: PointIndex, val directory: PlaceDirectory)

object TestWorlds {
    val LAYERS = listOf(
        LayerInfo(0, "wells", "Holy wells", false),
        LayerInfo(1, "prehistoric", "Prehistoric sites", false),
        LayerInfo(2, "goldsworthy", "Andy Goldsworthy", true),
        LayerInfo(3, "plaques", "Plaques", false),
    )

    fun build(places: List<TestPlace>, layers: List<LayerInfo> = LAYERS): TestWorld {
        val recs = places.map {
            TestRecord(it.n, Geo.toLat5(it.lat), Geo.toLat5(it.lon), it.layer, it.access, it.tier, it.photo != null, it.approx?.let { a -> if (a) 1 else 0 })
        }
        val file = PointsFile(ByteBuffer.wrap(TestPointsEncoder.encode(recs, layers.size)), dataVersion = "test")
        val byN = places.associateBy { it.n }
        val byId = places.associate { it.id to it.n }
        val directory = object : PlaceDirectory {
            override fun layers(): List<LayerInfo> = layers

            override fun place(n: Int): PlaceInfo? =
                byN[n]?.let { PlaceInfo(it.n, it.id, it.name ?: it.id, it.kind, it.layer, Geo.toLat5(it.lat), Geo.toLat5(it.lon)) }

            override fun nOfIds(ids: Collection<String>): Map<String, Int> {
                val out = LinkedHashMap<String, Int>()
                for (id in ids) byId[id]?.let { out[id] = it }
                return out
            }

            override fun photo(n: Int): PhotoInfo? = byN[n]?.photo
        }
        return TestWorld(file, directory)
    }

    /** Metres in one degree of latitude on the engine's sphere. */
    const val METRES_PER_DEG = 111194.9266

    /** The latitude `metres` north (or south, when negative) of `lat`, to 1e-7 degree. */
    fun northBy(lat: Double, metres: Double): Double = Math.floor((lat + metres / METRES_PER_DEG) * 1e7 + 0.5) / 1e7
}
