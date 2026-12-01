package app.bramble.mobile

import android.content.Context

// "Copy 2FA codes when filling" (#99): filling a login that has an authenticator key puts its
// current code on the clipboard, ready to paste on the page that asks for it next.
object TotpCopy {
    private const val LABEL = "Bramble 2FA code"

    /** Off unless the user turned it on: it puts a secret on the clipboard. */
    fun enabled(context: Context): Boolean =
        BrambleAutofill.appPrefs(context, BrambleAutofill.CAPACITOR_PREFS)
            .getString(BrambleAutofill.PREF_COPY_TOTP_ON_FILL, null)?.trim() == "true"

    fun copy(context: Context, code: String) {
        SensitiveClipboard.copy(context, LABEL, code)
    }
}
