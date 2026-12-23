package dev.smartband.bridge

import android.graphics.Bitmap
import java.io.ByteArrayOutputStream

/**
 * Encodes bitmaps in the image format Zepp OS 1.0 devices draw natively — the
 * same thing `zeus build` turns PNG assets into: an uncompressed, colour-mapped
 * TGA (type 1) with a 256-entry 32-bit BGRA palette, 8 bits per pixel,
 * top-left origin, and a 46-byte image-ID field starting with "SOMH" + width.
 */
object ZeppTga {

    /** Center-crops [src] to a square, scales it to [size]×[size] and encodes it. */
    fun encodeSquare(src: Bitmap, size: Int): ByteArray {
        val side = minOf(src.width, src.height)
        val cropped = Bitmap.createBitmap(src, (src.width - side) / 2, (src.height - side) / 2, side, side)
        val scaled = Bitmap.createScaledBitmap(cropped, size, size, true)
        val px = IntArray(size * size)
        scaled.getPixels(px, 0, size, 0, 0, size, size)
        return encode(px, size, size)
    }

    fun encode(argb: IntArray, w: Int, h: Int): ByteArray {
        val (palette, indices) = quantize(argb, 256)
        val out = ByteArrayOutputStream(18 + 46 + 1024 + w * h)
        fun u8(v: Int) = out.write(v and 0xFF)
        fun u16(v: Int) { u8(v); u8(v shr 8) }

        // TGA header
        u8(46)          // ID length
        u8(1)           // colour map present
        u8(1)           // uncompressed, colour-mapped
        u16(0); u16(256); u8(32) // colour map: first entry, length, entry size
        u16(0); u16(0)  // origin
        u16(w); u16(h)
        u8(8)           // bits per pixel
        u8(0x20)        // top-left origin

        // Image ID: "SOMH", width (LE 32-bit), zero padding to 46 bytes
        out.write("SOMH".toByteArray(Charsets.US_ASCII))
        u16(w); u16(0)
        repeat(46 - 8) { u8(0) }

        // Palette, BGRA
        for (i in 0 until 256) {
            val c = palette.getOrElse(i) { 0 }
            u8(c); u8(c shr 8); u8(c shr 16); u8(c ushr 24)
        }
        out.write(indices)
        return out.toByteArray()
    }

    /** Median-cut quantization. Returns (ARGB palette, one index byte per pixel). */
    private fun quantize(argb: IntArray, maxColors: Int): Pair<IntArray, ByteArray> {
        val boxes = mutableListOf((argb.indices).toList().toIntArray())
        while (boxes.size < maxColors) {
            // Split the box with the widest single-channel range.
            var bestBox = -1; var bestRange = 0; var bestShift = 0
            for ((bi, box) in boxes.withIndex()) {
                if (box.size < 2) continue
                for (shift in intArrayOf(16, 8, 0)) {
                    var lo = 255; var hi = 0
                    for (p in box) { val v = (argb[p] shr shift) and 0xFF; if (v < lo) lo = v; if (v > hi) hi = v }
                    if (hi - lo > bestRange) { bestRange = hi - lo; bestBox = bi; bestShift = shift }
                }
            }
            if (bestBox < 0) break // every box is a single colour
            val box = boxes.removeAt(bestBox)
            val sorted = box.sortedBy { (argb[it] shr bestShift) and 0xFF }.toIntArray()
            val mid = sorted.size / 2
            boxes += sorted.copyOfRange(0, mid)
            boxes += sorted.copyOfRange(mid, sorted.size)
        }

        val palette = IntArray(boxes.size)
        val indices = ByteArray(argb.size)
        for ((bi, box) in boxes.withIndex()) {
            var a = 0L; var r = 0L; var g = 0L; var b = 0L
            for (p in box) {
                val c = argb[p]
                a += c ushr 24; r += (c shr 16) and 0xFF; g += (c shr 8) and 0xFF; b += c and 0xFF
                indices[p] = bi.toByte()
            }
            val n = box.size.coerceAtLeast(1)
            palette[bi] = ((a / n).toInt() shl 24) or ((r / n).toInt() shl 16) or ((g / n).toInt() shl 8) or (b / n).toInt()
        }
        return palette to indices
    }
}
