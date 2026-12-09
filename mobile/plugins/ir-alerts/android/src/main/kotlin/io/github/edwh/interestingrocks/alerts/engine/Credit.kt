package io.github.edwh.interestingrocks.alerts.engine

/** A credit that is complete: both the artist and the licence survived cleaning. */
data class CreditText(
    val artist: String,
    val licence: String,
    /** "Geograph" or "Wikimedia Commons". */
    val source: String,
    /** The whole credit: "Photo: {artist}, {licence}, via {source}". */
    val text: String,
)

/**
 * The credit line of a picture (alerts.md 6.3, 6.5). A picture is never shown without the photographer and the
 * licence, so a photo whose artist or licence is empty after cleaning gives no credit and no picture.
 */
object Credit {
    private const val MAX_CLEAN = 80
    private val TAG = Regex("<[^>]*>")
    private val SOURCE_HOST = Regex("^[a-z][a-z0-9+.-]*://([^/?#:@]*)", RegexOption.IGNORE_CASE)

    /** The white space JavaScript's `\s` and `trim` know: Java's own `\s` is ASCII only. */
    private fun isSpace(c: Char): Boolean =
        c == ' ' || c in '\t'..'\r' || c == ' ' || c == ' ' || c in ' '..' ' ||
            c == ' ' || c == ' ' || c == ' ' || c == ' ' || c == '　' || c == '﻿'

    /** Strips tags, collapses white space, trims, and cuts at 80 characters. */
    fun clean(raw: String): String {
        val stripped = TAG.replace(raw, " ")
        val b = StringBuilder()
        var gap = false
        for (c in stripped) {
            if (isSpace(c)) {
                gap = true
            } else {
                if (gap && b.isNotEmpty()) b.append(' ')
                gap = false
                b.append(c)
            }
        }
        return if (b.length > MAX_CLEAN) b.substring(0, MAX_CLEAN) else b.toString()
    }

    /** "Geograph" when the page's host is geograph.org.uk or a subdomain of it, else "Wikimedia Commons". */
    fun sourceOf(page: String): String {
        val host = SOURCE_HOST.find(page)?.groupValues?.get(1)?.lowercase() ?: ""
        return if (host == "geograph.org.uk" || host.endsWith(".geograph.org.uk")) "Geograph" else "Wikimedia Commons"
    }

    fun creditFor(photo: AlertPhoto): CreditText? {
        val artist = clean(photo.artist)
        val licence = clean(photo.licence)
        if (artist.isEmpty() || licence.isEmpty()) return null
        val source = sourceOf(photo.page)
        return CreditText(artist, licence, source, "Photo: $artist, $licence, via $source")
    }

    /** The credit drawn on the picture: at most 60 characters by cutting the artist and adding an ellipsis. The licence is never cut. */
    fun fit(c: CreditText): String {
        val max = Policy.Picture.creditMaxChars
        if (c.text.length <= max) return c.text
        val rest = ", ${c.licence}, via ${c.source}"
        val room = max - "Photo: ".length - rest.length
        val artist = if (room <= 1) "…" else c.artist.substring(0, minOf(room - 1, c.artist.length)) + "…"
        return "Photo: $artist$rest"
    }
}
