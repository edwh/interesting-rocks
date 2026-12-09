package io.github.edwh.interestingrocks.alerts.platform

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import io.github.edwh.interestingrocks.alerts.engine.Policy

/**
 * Makes the picture of a notification (alerts.md 6.5): reads the bounds first and refuses over 40 million pixels,
 * subsamples to at most 2048 pixels wide, centre-crops to 2:1, scales to 1024 by 512 and draws the credit on a 36 pixel
 * strip (black at 60 percent, white text) along the bottom. Nothing is written to disk. A picture with no credit line
 * is never made, whatever the bytes.
 */
class BitmapPictureComposer : PictureComposer<Bitmap> {
    override fun compose(bytes: ByteArray, creditLine: String): Bitmap? {
        if (creditLine.isBlank() || bytes.isEmpty()) return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        val w = bounds.outWidth
        val h = bounds.outHeight
        if (w <= 0 || h <= 0 || w.toLong() * h > MAX_PIXELS) return null

        val decode = BitmapFactory.Options().apply {
            inSampleSize = sampleSizeFor(w)
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val src = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decode) ?: return null
        var cropped: Bitmap? = null
        var scaled: Bitmap? = null
        try {
            val cw: Int
            val ch: Int
            if (src.width > 2 * src.height) {
                cw = 2 * src.height
                ch = src.height
            } else {
                cw = src.width
                ch = src.width / 2
            }
            if (cw <= 0 || ch <= 0) return null
            cropped = Bitmap.createBitmap(src, (src.width - cw) / 2, (src.height - ch) / 2, cw, ch)
            scaled = Bitmap.createScaledBitmap(cropped, Policy.Picture.outputWidth, Policy.Picture.outputHeight, true)
            val out = if (scaled.isMutable && scaled.config == Bitmap.Config.ARGB_8888) scaled else scaled.copy(Bitmap.Config.ARGB_8888, true)
            drawStrip(out, creditLine)
            return out
        } finally {
            // the decoded and cropped intermediates are not kept; the result is the caller's
            val result = scaled
            if (cropped != null && cropped !== src && cropped !== result) cropped.recycle()
            if (src !== result) src.recycle()
        }
    }

    private fun drawStrip(bmp: Bitmap, text: String) {
        val canvas = Canvas(bmp)
        val top = (bmp.height - Policy.Picture.stripPx).toFloat()
        canvas.drawRect(0f, top, bmp.width.toFloat(), bmp.height.toFloat(), Paint().apply { color = STRIP_COLOUR })
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFFFFFFF.toInt()
            typeface = Typeface.DEFAULT
            textSize = TEXT_PX
        }
        val room = bmp.width - 2 * MARGIN_PX
        while (paint.measureText(text) > room && paint.textSize > MIN_TEXT_PX) paint.textSize -= 1f
        val fm = paint.fontMetrics
        val baseline = top + (Policy.Picture.stripPx - (fm.descent - fm.ascent)) / 2f - fm.ascent
        canvas.drawText(text, MARGIN_PX.toFloat(), baseline, paint)
    }

    companion object {
        const val MAX_PIXELS = 40_000_000L
        const val MAX_DECODED_WIDTH = 2048
        private const val STRIP_COLOUR = 0x99000000.toInt()
        private const val TEXT_PX = 22f
        private const val MIN_TEXT_PX = 12f
        private const val MARGIN_PX = 12

        /** The smallest power of two that brings a width to 2048 or under. */
        fun sampleSizeFor(width: Int): Int {
            var s = 1
            while (width > MAX_DECODED_WIDTH * s) s *= 2
            return s
        }
    }
}
