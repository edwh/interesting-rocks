package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The words of an alert (alerts.md 6.3). Same cases as the TypeScript texts tests. */
class TextsTest {
    private fun place(
        placeId: String = "wells-a",
        name: String = "St Anne's Well",
        kind: String? = "Holy well",
        distanceM: Int = 80,
        bearingDeg: Int = 0,
        wanted: Boolean = false,
        approx: Boolean = false,
    ) = AlertPlace(placeId, name, "wells", "Holy wells", kind, distanceM, bearingDeg, 5120000, -180000, wanted, approx)

    private val photo = AlertPhoto("https://upload.wikimedia.org/x.jpg", "https://commons.wikimedia.org/wiki/File:X.jpg", "CC BY-SA 4.0", "A. Person")

    private fun build(places: List<AlertPlace>, units: Units = Units.MI, ph: AlertPhoto? = null, pictures: Boolean = true) =
        Texts.buildAlertModel(places, units, ph, pictures)

    @Test
    fun `JV-TEXTS-01 under 15 metres is right here with no compass word REQ-12`() {
        assertEquals("right here", Texts.distancePhrase(0, Units.MI))
        assertEquals("right here", Texts.distancePhrase(14, Units.KM))
        assertEquals("right here", Texts.placePhrase(14, 200, Units.MI))
    }

    @Test
    fun `JV-TEXTS-02 miles show yards rounded to ten REQ-12`() {
        assertEquals("about 20 yards", Texts.distancePhrase(15, Units.MI))
        assertEquals("about 90 yards", Texts.distancePhrase(80, Units.MI))
        assertEquals("about 110 yards", Texts.distancePhrase(100, Units.MI))
        assertEquals("about 150 yards", Texts.distancePhrase(135, Units.MI))
    }

    @Test
    fun `JV-TEXTS-03 the rounding to ten goes up at five REQ-12`() {
        assertEquals("about 40 yards", Texts.distancePhrase(41, Units.MI))
        assertEquals("about 50 yards", Texts.distancePhrase(42, Units.MI))
    }

    @Test
    fun `JV-TEXTS-04 kilometres show metres rounded to ten half up REQ-12`() {
        assertEquals("about 20 m", Texts.distancePhrase(15, Units.KM))
        assertEquals("about 80 m", Texts.distancePhrase(84, Units.KM))
        assertEquals("about 90 m", Texts.distancePhrase(85, Units.KM))
        assertEquals("about 330 m", Texts.distancePhrase(325, Units.KM))
    }

    @Test
    fun `JV-TEXTS-05 a place phrase adds the compass word REQ-12`() {
        assertEquals("about 90 yards north-east", Texts.placePhrase(80, 45, Units.MI))
        assertEquals("about 80 m north-west", Texts.placePhrase(80, 300, Units.KM))
    }

    @Test
    fun `JV-TEXTS-06 a distance next to a point where the shown distance changes reports how far it is otherwise infinity REQ-12`() {
        assertEquals(0.1, Texts.textMargin(41.4, Units.MI), 1e-6)
        assertEquals(0.1, Texts.textMargin(41.6, Units.MI), 1e-6)
        assertEquals(0.3, Texts.textMargin(14.2, Units.MI), 1e-6)
        assertEquals(Double.POSITIVE_INFINITY, Texts.textMargin(61.0, Units.MI), 0.0)
    }

    @Test
    fun `JV-TEXTS-07 text over the limit is cut to the limit with an ellipsis as the last character REQ-12`() {
        assertEquals("abc", Texts.cut("abc", 3))
        assertEquals("ab…", Texts.cut("abcd", 3))
        assertEquals("x".repeat(59) + "…", Texts.cut("x".repeat(80), 60))
        assertEquals("x".repeat(80), Texts.cut("x".repeat(80), 80))
    }

    @Test
    fun `JV-TEXTS-08 the title is the name and the text is the layer the distance and the compass word REQ-12`() {
        val m = build(listOf(place(bearingDeg = 45)))
        assertEquals(AlertKind.SINGLE, m.kind)
        assertEquals("St Anne's Well", m.title)
        assertEquals("Holy wells, about 90 yards north-east", m.text)
        assertEquals(1, m.total)
        assertEquals(emptyList<String>(), m.lines)
        assertNull(m.more)
        assertNull(m.photo)
        assertNull(m.credit)
    }

    @Test
    fun `JV-TEXTS-09 right here has no compass word in the text REQ-12`() {
        assertEquals("Holy wells, right here", build(listOf(place(distanceM = 9))).text)
    }

    @Test
    fun `JV-TEXTS-10 the expanded text has the kind when it differs from the layer the approximate note and the wish list note REQ-12`() {
        val m = build(listOf(place(approx = true, wanted = true)))
        assertEquals(
            listOf("Holy wells, about 90 yards north", "Holy well", "The position is approximate, so look around.", "On your list.").joinToString("\n"),
            m.bigText,
        )
        assertEquals("Holy wells, about 90 yards north", build(listOf(place(kind = "Holy wells"))).bigText)
        assertEquals("Holy wells, about 90 yards north", build(listOf(place(kind = ""))).bigText)
        assertEquals("Holy wells, about 90 yards north", build(listOf(place(kind = null))).bigText)
    }

    @Test
    fun `JV-TEXTS-11 a name of 80 characters is cut to 60 in the title REQ-12`() {
        assertEquals("N".repeat(59) + "…", build(listOf(place(name = "N".repeat(80)))).title)
    }

    @Test
    fun `JV-TEXTS-12 a picture and its credit when pictures are on and the credit is complete REQ-13`() {
        val m = build(listOf(place()), ph = photo)
        assertEquals(photo, m.photo)
        assertEquals("Photo: A. Person, CC BY-SA 4.0, via Wikimedia Commons", m.credit)
    }

    @Test
    fun `JV-TEXTS-13 no picture when the setting is off or the artist or licence is empty REQ-13`() {
        assertNull(build(listOf(place()), ph = photo, pictures = false).photo)
        assertNull(build(listOf(place()), ph = photo.copy(artist = "<br>")).photo)
        assertNull(build(listOf(place()), ph = photo.copy(licence = " ")).credit)
    }

    @Test
    fun `JV-TEXTS-14 the photo carries the cleaned artist and licence never the raw markup REQ-13`() {
        val m = build(listOf(place()), ph = photo.copy(artist = "<a href=\"x\">A.   Person</a>"))
        assertEquals("A. Person", m.photo?.artist)
    }

    private val names = listOf("Ash", "Beech", "Cedar", "Dogwood", "Elm", "Fir", "Gorse", "Holly")

    private fun many(n: Int): List<AlertPlace> =
        (0 until n).map { i -> place(placeId = "p$i", name = names[i % 8] + (if (i >= 8) i.toString() else ""), distanceM = 20 + i * 10, bearingDeg = i * 45) }

    @Test
    fun `JV-TEXTS-15 two places the title counts them the text names both a line each no picture REQ-12`() {
        val m = build(many(2), ph = photo)
        assertEquals(AlertKind.CLUSTER, m.kind)
        assertEquals("2 places near you", m.title)
        assertEquals("Ash and Beech", m.text)
        assertEquals(listOf("Ash, Holy wells, about 20 yards north", "Beech, Holy wells, about 30 yards north-east"), m.lines)
        assertNull(m.more)
        assertNull(m.bigText)
        assertNull(m.photo)
        assertNull(m.credit)
    }

    @Test
    fun `JV-TEXTS-16 three or more the text names the lead and counts the rest REQ-12`() {
        assertEquals("Ash and 2 more", build(many(3)).text)
        assertNull(build(many(5)).more)
    }

    @Test
    fun `JV-TEXTS-17 eight places total 8 five lines plus 3 more REQ-12`() {
        val m = build(many(8))
        assertEquals(8, m.total)
        assertEquals(8, m.places.size)
        assertEquals(5, m.lines.size)
        assertEquals("+3 more", m.more)
        assertEquals("8 places near you", m.title)
    }

    @Test
    fun `JV-TEXTS-18 twenty places the model holds twelve and the total says twenty REQ-12`() {
        val m = build(many(20))
        assertEquals(12, m.places.size)
        assertEquals(20, m.total)
        assertEquals("+15 more", m.more)
        assertEquals("20 places near you", m.title)
    }

    @Test
    fun `JV-TEXTS-19 a cluster line is cut at 80 characters REQ-12`() {
        val m = build(listOf(place(name = "L".repeat(70)), place(placeId = "q")))
        assertEquals(80, m.lines[0].length)
        assertTrue(m.lines[0].endsWith("…"))
    }

    @Test
    fun `JV-TEXTS-20 the public version of a lock-screen notice REQ-14`() {
        assertEquals("A place is near you", Texts.LOCK_SCREEN_PUBLIC_TITLE)
        assertEquals("Unlock your phone to see which.", Texts.LOCK_SCREEN_PUBLIC_TEXT)
    }

    @Test
    fun `JV-TEXTS-21 the ongoing notice text for each situation REQ-12`() {
        assertEquals("Finding your position…", Texts.statusText(StatusSituation.Waiting))
        assertEquals("Watching 12 places within 1 mile", Texts.statusText(StatusSituation.Watching(12, Units.MI)))
        assertEquals("Watching 1 place within 2 km", Texts.statusText(StatusSituation.Watching(1, Units.KM)))
        assertEquals("No places to watch within 1 mile", Texts.statusText(StatusSituation.Watching(0, Units.MI)))
        assertEquals("Location is off. Tap to turn it on", Texts.statusText(StatusSituation.LocationOff))
        assertEquals("Battery Saver is limiting location while the screen is off", Texts.statusText(StatusSituation.BatterySaver))
    }

    @Test
    fun `JV-TEXTS-23 the ongoing notice names the nearest place in its one line, with how many are watched under it REQ-12`() {
        val near = Nearest("a", "Milestone, A56", 630, 315)
        assertEquals("Milestone, A56, 690 yards north-west\nThe only place within 1 mile", Texts.statusText(StatusSituation.Watching(1, Units.MI, near)))
        assertEquals("Milestone, A56, 630 m north-west\nThe nearest of 12 places within 2 km", Texts.statusText(StatusSituation.Watching(12, Units.KM, near)))
        val long = near.copy(name = "x".repeat(80), distanceM = 3)
        assertEquals("x".repeat(59) + "…, right here", Texts.statusText(StatusSituation.Watching(1, Units.MI, long)).substringBefore('\n'))
    }

    @Test
    fun `JV-TEXTS-24 far off, yards give way to tenths of a mile at half a mile and metres to tenths of a kilometre at one REQ-12`() {
        val mi = listOf(14 to "right here", 15 to "20 yards north", 790 to "860 yards north", 800 to "870 yards north", 805 to "0.5 miles north", 1530 to "1 mile north", 1609 to "1 mile north", 1700 to "1.1 miles north")
        for ((m, words) in mi) assertEquals("$m m", words, Texts.farPhrase(m, 0, Units.MI))
        val km = listOf(14 to "right here", 15 to "20 m south", 994 to "990 m south", 995 to "1 km south", 1240 to "1.2 km south", 2000 to "2 km south")
        for ((m, words) in km) assertEquals("$m m", words, Texts.farPhrase(m, 180, Units.KM))
    }

    @Test
    fun `JV-TEXTS-22 an alert needs at least one place REQ-12`() {
        try {
            build(emptyList())
            org.junit.Assert.fail("an empty list must be refused")
        } catch (e: IllegalArgumentException) {
            assertTrue(e.message!!.contains("at least one place"))
        }
    }
}
