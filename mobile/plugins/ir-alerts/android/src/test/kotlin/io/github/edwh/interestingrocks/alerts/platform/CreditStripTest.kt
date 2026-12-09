package io.github.edwh.interestingrocks.alerts.platform

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import java.io.ByteArrayOutputStream
import java.util.zip.CRC32
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The picture made for a notification: centre-cropped to 2:1, 1024 by 512, with the credit drawn on a strip (alerts.md 6.5). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CreditStripTest {
    private val composer = BitmapPictureComposer()
    private val credit = "Photo: Oliver Dixon, CC BY-SA 2.0, via Geograph"

    /** A PNG of the given size whose pixel colour is chosen by `paint(x, y)` regions drawn on a canvas. */
    private fun png(w: Int, h: Int, draw: (Canvas) -> Unit): ByteArray {
        val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        draw(Canvas(b))
        val out = ByteArrayOutputStream()
        assertTrue(b.compress(Bitmap.CompressFormat.PNG, 100, out))
        return out.toByteArray()
    }

    private fun solid(w: Int, h: Int, colour: Int) = png(w, h) { it.drawColor(colour) }

    private fun fill(c: Canvas, colour: Int, l: Int, t: Int, r: Int, b: Int) {
        c.drawRect(l.toFloat(), t.toFloat(), r.toFloat(), b.toFloat(), Paint().apply { color = colour })
    }

    @Test
    fun `RB-STRIP-01 a 2 to 1 picture becomes 1024 by 512 REQ-12`() {
        val out = composer.compose(solid(2048, 1024, Color.WHITE), credit)!!
        assertEquals(1024, out.width)
        assertEquals(512, out.height)
    }

    @Test
    fun `RB-STRIP-02 a wide picture is cropped at the sides around its centre REQ-12`() {
        val src = png(3000, 1000) { c ->
            c.drawColor(Color.RED)
            fill(c, Color.GREEN, 500, 0, 2500, 1000)
        }
        val out = composer.compose(src, credit)!!
        assertEquals(1024, out.width)
        assertEquals(Color.GREEN, out.getPixel(3, 3))
        assertEquals(Color.GREEN, out.getPixel(1020, 3))
        assertEquals(Color.GREEN, out.getPixel(512, 200))
    }

    @Test
    fun `RB-STRIP-03 a tall picture is cropped top and bottom around its centre REQ-12`() {
        val src = png(1000, 3000) { c ->
            c.drawColor(Color.RED)
            fill(c, Color.BLUE, 0, 1250, 1000, 1750)
        }
        val out = composer.compose(src, credit)!!
        assertEquals(Color.BLUE, out.getPixel(10, 10))
        assertEquals(Color.BLUE, out.getPixel(1000, 400))
    }

    @Test
    fun `RB-STRIP-04 the bottom 36 rows are a strip of black at 60 percent and nothing above it is touched REQ-12`() {
        val out = composer.compose(solid(2048, 1024, Color.WHITE), credit)!!
        val above = out.getPixel(1000, 512 - 36 - 1)
        assertEquals(Color.WHITE, above)
        val strip = out.getPixel(1010, 512 - 5)
        // white under 60 percent black is 40 percent white
        assertTrue("strip pixel ${Integer.toHexString(strip)}", Color.red(strip) in 98..106 && Color.green(strip) in 98..106 && Color.blue(strip) in 98..106)
        assertEquals(Color.WHITE, out.getPixel(1010, 512 - 36 - 1))
        assertTrue(Color.red(out.getPixel(1010, 512 - 36)) in 98..106)
    }

    @Test
    fun `RB-STRIP-05 the credit text is drawn in white inside the strip REQ-12`() {
        val out = composer.compose(solid(2048, 1024, Color.BLACK), credit)!!
        var lit = 0
        for (y in 512 - 36 until 512) for (x in 0 until 600) if (Color.red(out.getPixel(x, y)) > 200) lit++
        assertTrue("white pixels in the strip: $lit", lit > 100)
        var above = 0
        for (y in 0 until 512 - 36) for (x in 0 until 1024 step 8) if (out.getPixel(x, y) != Color.BLACK) above++
        assertEquals(0, above)
    }

    @Test
    fun `RB-STRIP-06 a longer credit still fits inside the picture width REQ-12`() {
        val long = "Photo: " + "W".repeat(40) + ", CC BY-SA 4.0, via Wikimedia Commons"
        val out = composer.compose(solid(2048, 1024, Color.BLACK), long)!!
        var lit = 0
        for (y in 512 - 36 until 512) for (x in 1000 until 1024) if (Color.red(out.getPixel(x, y)) > 200) lit++
        assertEquals("text must not run to the right edge", 0, lit)
    }

    @Test
    fun `RB-STRIP-07 with no credit line there is no picture REQ-12`() {
        assertNull(composer.compose(solid(2048, 1024, Color.WHITE), ""))
        assertNull(composer.compose(solid(2048, 1024, Color.WHITE), "   "))
    }

    @Test
    fun `RB-STRIP-08 bytes that are not an image give no picture REQ-12`() {
        assertNull(composer.compose(ByteArray(500) { 9 }, credit))
        assertNull(composer.compose(ByteArray(0), credit))
    }

    /** A PNG header that claims a size, with no pixels: enough for the bounds read. */
    private fun pngClaiming(w: Int, h: Int): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
        val ihdr = ByteArrayOutputStream()
        fun int(v: Int) = ihdr.write(byteArrayOf((v ushr 24).toByte(), (v ushr 16).toByte(), (v ushr 8).toByte(), v.toByte()))
        ihdr.write("IHDR".toByteArray())
        int(w)
        int(h)
        ihdr.write(byteArrayOf(8, 2, 0, 0, 0))
        val body = ihdr.toByteArray()
        val len = body.size - 4
        out.write(byteArrayOf((len ushr 24).toByte(), (len ushr 16).toByte(), (len ushr 8).toByte(), len.toByte()))
        out.write(body)
        val crc = CRC32().apply { update(body) }.value.toInt()
        out.write(byteArrayOf((crc ushr 24).toByte(), (crc ushr 16).toByte(), (crc ushr 8).toByte(), crc.toByte()))
        return out.toByteArray()
    }

    @Test
    fun `RB-STRIP-09 a picture of more than 40 million pixels is refused before it is decoded REQ-12`() {
        assertNull(composer.compose(pngClaiming(10_000, 4_001), credit))
        assertNull(composer.compose(pngClaiming(40_000, 40_000), credit))
    }

    @Test
    fun `RB-STRIP-10 the subsample keeps the width at or under 2048 with the smallest power of two REQ-12`() {
        assertEquals(1, BitmapPictureComposer.sampleSizeFor(800))
        assertEquals(1, BitmapPictureComposer.sampleSizeFor(2048))
        assertEquals(2, BitmapPictureComposer.sampleSizeFor(2049))
        assertEquals(2, BitmapPictureComposer.sampleSizeFor(4096))
        assertEquals(4, BitmapPictureComposer.sampleSizeFor(4097))
        assertEquals(4, BitmapPictureComposer.sampleSizeFor(6000))
        assertEquals(8, BitmapPictureComposer.sampleSizeFor(12000))
    }

    @Test
    fun `RB-STRIP-11 a small picture is scaled up to 1024 by 512 and still gets its strip REQ-12`() {
        val out = composer.compose(solid(200, 100, Color.WHITE), credit)
        assertNotNull(out)
        assertEquals(1024, out!!.width)
        assertEquals(512, out.height)
        assertTrue(Color.red(out.getPixel(1010, 500)) < 120)
    }
}
