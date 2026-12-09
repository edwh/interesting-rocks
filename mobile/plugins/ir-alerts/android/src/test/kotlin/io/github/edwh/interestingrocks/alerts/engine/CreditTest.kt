package io.github.edwh.interestingrocks.alerts.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The credit line of a picture (alerts.md 6.3 and 6.5). Same cases as the TypeScript credit tests. */
class CreditTest {
    @Test
    fun `JV-CREDIT-01 clean strips tags collapses white space and trims REQ-13`() {
        assertEquals("A. Person and Co", Credit.clean("  <a href=\"https://x.example/u\">A.  Person</a>\n\t<b>and</b>   Co "))
        assertEquals("plain", Credit.clean("plain"))
        assertEquals("", Credit.clean("<br/>"))
        assertEquals("", Credit.clean("   "))
    }

    @Test
    fun `JV-CREDIT-02 clean treats the white space that JavaScript does REQ-13`() {
        assertEquals("a b", Credit.clean(" a 　b﻿"))
        assertEquals("a b", Credit.clean("a b"))
    }

    @Test
    fun `JV-CREDIT-03 clean cuts at 80 characters REQ-13`() {
        assertEquals("x".repeat(80), Credit.clean("x".repeat(100)))
        assertEquals("y".repeat(80), Credit.clean("y".repeat(80)))
    }

    @Test
    fun `JV-CREDIT-04 the source is Geograph for a geograph-org-uk page and Wikimedia Commons otherwise REQ-13`() {
        assertEquals("Geograph", Credit.sourceOf("https://www.geograph.org.uk/photo/123"))
        assertEquals("Geograph", Credit.sourceOf("https://geograph.org.uk/photo/123"))
        assertEquals("Wikimedia Commons", Credit.sourceOf("https://commons.wikimedia.org/wiki/File:X.jpg"))
        assertEquals("Wikimedia Commons", Credit.sourceOf("https://notgeograph.org.uk.example.com/x"))
        assertEquals("Wikimedia Commons", Credit.sourceOf(""))
        assertEquals("Geograph", Credit.sourceOf("HTTPS://WWW.GEOGRAPH.ORG.UK/p"))
    }

    @Test
    fun `JV-CREDIT-05 the credit names the artist the licence and the source REQ-13`() {
        val c = Credit.creditFor(AlertPhoto("s", "https://commons.wikimedia.org/wiki/File:X.jpg", "CC BY-SA 4.0", "A. Person"))
        assertEquals(CreditText("A. Person", "CC BY-SA 4.0", "Wikimedia Commons", "Photo: A. Person, CC BY-SA 4.0, via Wikimedia Commons"), c)
    }

    @Test
    fun `JV-CREDIT-06 an empty artist or licence after cleaning gives no credit so no picture REQ-13`() {
        val base = AlertPhoto("s", "p", "CC0", "A")
        assertNull(Credit.creditFor(base.copy(artist = " <i></i> ")))
        assertNull(Credit.creditFor(base.copy(licence = "")))
        assertNull(Credit.creditFor(base.copy(licence = "<b> </b>")))
    }

    @Test
    fun `JV-CREDIT-07 fit leaves a credit of 60 characters or fewer alone REQ-13`() {
        val c = Credit.creditFor(AlertPhoto("s", "https://www.geograph.org.uk/p", "CC BY-SA 2.0", "Jane Q Public"))
        assertNotNull(c)
        assertEquals("Photo: Jane Q Public, CC BY-SA 2.0, via Geograph", c!!.text)
        assertEquals(c.text, Credit.fit(c))
    }

    @Test
    fun `JV-CREDIT-08 fit cuts the artist adds an ellipsis and never cuts the licence REQ-13`() {
        val c = Credit.creditFor(AlertPhoto("s", "https://commons.wikimedia.org/wiki/File:X.jpg", "CC BY-SA 4.0", "A very long artist name that goes on and on and on"))!!
        val fitted = Credit.fit(c)
        assertTrue(fitted.length <= 60)
        assertTrue(fitted.endsWith(", CC BY-SA 4.0, via Wikimedia Commons"))
        assertEquals("Photo: A very long art…, CC BY-SA 4.0, via Wikimedia Commons", fitted)
        assertEquals(60, fitted.length)
    }

    @Test
    fun `JV-CREDIT-09 fit with a licence so long that no artist fits keeps the licence whole REQ-13`() {
        val c = Credit.creditFor(AlertPhoto("s", "p", "L".repeat(70), "Someone"))!!
        val fitted = Credit.fit(c)
        assertTrue(fitted.contains("L".repeat(70)))
        assertTrue(fitted.contains("Photo: …, "))
    }
}
