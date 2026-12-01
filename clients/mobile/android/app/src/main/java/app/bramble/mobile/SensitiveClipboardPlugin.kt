package app.bramble.mobile

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

// The app's own copies of secrets (passwords, codes, card numbers); clipboard.ts.
@CapacitorPlugin(name = "SensitiveClipboard")
class SensitiveClipboardPlugin : Plugin() {
    @PluginMethod
    fun copy(call: PluginCall) {
        val text = call.getString("text") ?: return call.reject("text is required")
        if (SensitiveClipboard.copy(context, "Bramble", text)) call.resolve() else call.reject("Not copied")
    }
}
