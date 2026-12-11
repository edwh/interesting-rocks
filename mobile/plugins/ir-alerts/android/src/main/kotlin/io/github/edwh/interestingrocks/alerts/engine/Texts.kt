package io.github.edwh.interestingrocks.alerts.engine

/** What the ongoing notice says (alerts.md 6.3). */
sealed class StatusSituation {
    object Waiting : StatusSituation()

    data class Watching(val places: Int, val units: Units) : StatusSituation()

    object LocationOff : StatusSituation()

    object BatterySaver : StatusSituation()
}

/**
 * The words of an alert (alerts.md 6.3). British English, no emoji, no exclamation marks. The TypeScript side builds
 * the same strings in core/src/alerts/texts.ts; both are tested against the same traces.
 */
object Texts {
    private const val TITLE_MAX = 60
    private const val LINE_MAX = 80
    private const val RIGHT_HERE_UNDER_M = 15
    private const val YARDS_PER_METRE = 1.09361

    /** What a lock screen shows when the person has chosen not to show names on it. */
    const val LOCK_SCREEN_PUBLIC_TITLE = "A place is near you"
    const val LOCK_SCREEN_PUBLIC_TEXT = "Unlock your phone to see which."

    /** Cuts text longer than `max` to `max` characters, the last being an ellipsis. */
    fun cut(text: String, max: Int): String = if (text.length <= max) text else text.substring(0, max - 1) + "…"

    /** The distance phrase for a distance in whole metres. */
    fun distancePhrase(m: Int, units: Units): String {
        if (m < RIGHT_HERE_UNDER_M) return "right here"
        return if (units == Units.MI) {
            "about ${Geo.roundHalfUp((m * YARDS_PER_METRE) / 10) * 10} yards"
        } else {
            "about ${Geo.roundHalfUp(m / 10.0) * 10} m"
        }
    }

    /** The distance phrase and the compass word, or "right here" alone. */
    fun placePhrase(m: Int, bearingDeg: Int, units: Units): String {
        val d = distancePhrase(m, units)
        return if (m < RIGHT_HERE_UNDER_M) d else "$d ${Geo.compassWord(bearingDeg.toDouble())}"
    }

    /**
     * How far a distance in metres is from the nearest point at which the shown distance would change (a text
     * boundary lies halfway between two whole metres). Infinity when no boundary is next to it.
     */
    fun textMargin(d: Double, units: Units): Double {
        val m0 = Geo.roundHalfUp(d).toInt()
        val here = distancePhrase(m0, units)
        var best = Double.POSITIVE_INFINITY
        if (distancePhrase(m0 - 1, units) != here) best = minOf(best, Math.abs(d - (m0 - 0.5)))
        if (distancePhrase(m0 + 1, units) != here) best = minOf(best, Math.abs(d - (m0 + 0.5)))
        return best
    }

    /** The model for a ranked list of places (lead first); `places` holds at most 12, `total` all of them. */
    fun buildAlertModel(ranked: List<AlertPlace>, units: Units, photo: AlertPhoto?, pictures: Boolean): AlertModel {
        require(ranked.isNotEmpty()) { "an alert needs at least one place" }
        val lead = ranked[0]
        val total = ranked.size
        val places = ranked.take(Policy.maxPlacesInModel)

        if (total == 1) {
            val where = placePhrase(lead.distanceM, lead.bearingDeg, units)
            val text = "${lead.layerName}, $where"
            val big = arrayListOf(text)
            if (!lead.kind.isNullOrEmpty() && lead.kind != lead.layerName) big.add(lead.kind)
            if (lead.approx) big.add("The position is approximate, so look around.")
            if (lead.wanted) big.add("On your wish list.")
            val credit = if (pictures && photo != null) Credit.creditFor(photo) else null
            return AlertModel(
                kind = AlertKind.SINGLE,
                places = places,
                total = total,
                title = cut(lead.name, TITLE_MAX),
                text = text,
                bigText = big.joinToString("\n"),
                lines = emptyList(),
                more = null,
                photo = if (credit != null && photo != null) AlertPhoto(photo.src, photo.page, credit.licence, credit.artist) else null,
                credit = credit?.text,
            )
        }

        val second = ranked[1]
        val text = if (total == 2) "${lead.name} and ${second.name}" else "${lead.name} and ${total - 1} more"
        val lines = ranked.take(Policy.maxLines).map { p -> cut("${p.name}, ${p.layerName}, ${placePhrase(p.distanceM, p.bearingDeg, units)}", LINE_MAX) }
        return AlertModel(
            kind = AlertKind.CLUSTER,
            places = places,
            total = total,
            title = "$total places near you",
            text = text,
            bigText = null,
            lines = lines,
            more = if (total > Policy.maxLines) "+${total - Policy.maxLines} more" else null,
            photo = null,
            credit = null,
        )
    }

    /** The text of the ongoing notice (alerts.md 6.3). */
    fun statusText(s: StatusSituation): String = when (s) {
        StatusSituation.Waiting -> "Waiting for a GPS fix"
        StatusSituation.LocationOff -> "Location is off. Tap to turn it on"
        StatusSituation.BatterySaver -> "Battery Saver is limiting location while the screen is off"
        is StatusSituation.Watching -> {
            val within = if (s.units == Units.MI) "1 mile" else "2 km"
            if (s.places == 0) "No places to watch within $within" else "Watching ${s.places} ${if (s.places == 1) "place" else "places"} within $within"
        }
    }
}
