package app.bramble.mobile

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Metadata scrubbing on the device, through the real uniffi binding and the arm64 `.so`, against
 * app-private storage. The Rust tests prove each format; this proves the phone runs that code.
 * See docs/attachment-metadata-scrubbing.md.
 */
@RunWith(AndroidJUnit4::class)
class ScrubInstrumentedTest {

    private lateinit var dir: File

    @Before
    fun setUp() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        dir = File(context.cacheDir, "scrub-test").apply {
            deleteRecursively()
            mkdirs()
        }
    }

    @After
    fun tearDown() {
        dir.deleteRecursively()
    }

    private fun segment(marker: Int, payload: ByteArray): ByteArray {
        val len = payload.size + 2
        return byteArrayOf(0xFF.toByte(), marker.toByte(), (len shr 8).toByte(), len.toByte()) + payload
    }

    /** A JPEG whose EXIF names the camera, in front of a minimal scan. Nothing here is decoded. */
    private fun photoWithExif(): ByteArray {
        val tiff = byteArrayOf(0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0) +
            "Fixture Phone".toByteArray()
        return byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
            segment(0xE1, "Exif".toByteArray() + byteArrayOf(0, 0) + tiff) +
            segment(0xDB, ByteArray(65)) +
            segment(0xC0, byteArrayOf(8, 0, 8, 0, 8, 1, 1, 0x11, 0)) +
            segment(0xDA, byteArrayOf(1, 1, 0, 0, 0x3F, 0)) +
            byteArrayOf(0x12, 0x34, 0xFF.toByte(), 0xD9.toByte())
    }

    @Test
    fun scrubsAPhotoAndWritesOnlyWhenSomethingWentAway() {
        val src = File(dir, "photo.jpg").apply { writeBytes(photoWithExif()) }
        val dst = File(dir, "photo.jpg.clean")
        assertEquals("scrubbed", uniffi.vault_crypto.scrubFile(src.path, dst.path))
        val out = String(dst.readBytes(), Charsets.ISO_8859_1)
        assertFalse(out.contains("Exif"))
        assertFalse(out.contains("Fixture Phone"))

        val text = File(dir, "notes.txt").apply { writeText("nothing to remove") }
        val none = File(dir, "notes.txt.clean")
        assertEquals("not-applicable", uniffi.vault_crypto.scrubFile(text.path, none.path))
        assertFalse(none.exists())
    }
}
