package app.bramble.mobile

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.os.SystemClock
import android.util.Log

// Copies of secrets: marked sensitive, so the system's copy preview and keyboards' clipboard
// history hide them (#295), and cleared after the clipboard auto-clear time.
object SensitiveClipboard {
    // ClipDescription.EXTRA_IS_SENSITIVE is new in 33, but keyboards read the same key below it.
    private const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"
    private const val DEFAULT_CLEAR_SECONDS = 30
    private val handler = Handler(Looper.getMainLooper())
    // The pending clear's token: a newer copy cancels it, or it would clear that copy early.
    private val CLEAR = Any()

    /** The clear is best effort: it runs in this process, which Android may end first. */
    fun copy(context: Context, label: String, text: String): Boolean {
        val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return false
        val clip = ClipData.newPlainText(label, text)
        clip.description.extras = PersistableBundle().apply { putBoolean(EXTRA_IS_SENSITIVE, true) }
        try {
            clipboard.setPrimaryClip(clip)
        } catch (e: Exception) {
            Log.w(BrambleAutofill.LOG_TAG, "Clipboard write failed", e)
            return false
        }
        handler.removeCallbacksAndMessages(CLEAR)
        // postAtTime takes the token on every API level; postDelayed only from 28.
        handler.postAtTime({
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    clipboard.clearPrimaryClip()
                } else {
                    clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
                }
            } catch (_: Exception) {}
        }, CLEAR, SystemClock.uptimeMillis() + clearSeconds(context) * 1000L)
        return true
    }

    private fun clearSeconds(context: Context): Int =
        BrambleAutofill.appPrefs(context, BrambleAutofill.CAPACITOR_PREFS)
            .getString(BrambleAutofill.PREF_CLIPBOARD_SECONDS, null)?.trim()?.toIntOrNull()
            ?.takeIf { it > 0 } ?: DEFAULT_CLEAR_SECONDS
}
