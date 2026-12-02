package app.bramble.mobile

import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.util.TypedValue
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

// The Android display settings the app follows: the font size, bold text and (14+) the contrast
// level. Reported when asked and again on every change; MainActivity's configChanges keep a font
// change from restarting the activity, which would reload the page and lock the vault. See
// docs/display-accessibility.md.
@CapacitorPlugin(name = "DisplaySettings")
class DisplaySettingsPlugin : Plugin() {
    private var contrastListener: UiModeManager.ContrastChangeListener? = null

    override fun load() {
        // The WebView scales text by the font size itself, as it stood when the WebView was made,
        // and not evenly. The page applies the size instead, so it must not be applied twice.
        bridge.webView.settings.textZoom = 100
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val listener = UiModeManager.ContrastChangeListener { report() }
            uiModeManager()?.addContrastChangeListener(context.mainExecutor, listener)
            contrastListener = listener
        }
    }

    override fun handleOnDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            contrastListener?.let { uiModeManager()?.removeContrastChangeListener(it) }
        }
    }

    override fun handleOnConfigurationChanged(newConfig: Configuration) = report()

    @PluginMethod
    fun get(call: PluginCall) {
        call.resolve(current())
    }

    @PluginMethod
    fun setTextSize(call: PluginCall) {
        val step = call.data.optDouble("step", 0.0).takeIf { it > 0 }?.toFloat()
        TextSize.set(context, step)
        call.resolve()
    }

    private fun report() = notifyListeners("change", current())

    private fun uiModeManager() = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager

    private fun current(): JSObject {
        val resources = activity.resources
        val metrics = resources.displayMetrics
        // 16sp against 16dp: the font size as it applies to body text, including Android 14's
        // curve that grows large text less than small.
        val sp = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 16f, metrics)
        val dp = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 16f, metrics)
        val settings = JSObject().put("textScale", (sp / dp).toDouble())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            settings.put("boldText", resources.configuration.fontWeightAdjustment > 0)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            settings.put("increaseContrast", (uiModeManager()?.contrast ?: 0f) > 0f)
        }
        return settings
    }
}

/**
 * Settings' Text size when it is a step rather than System, for the screens Bramble draws outside
 * the WebView: the unlock sheet autofill opens, which runs in a process of its own.
 */
object TextSize {
    private const val PREFS = "bramble.display"
    private const val KEY = "textSize"

    fun set(context: Context, step: Float?) {
        val prefs = BrambleAutofill.appPrefs(context, PREFS).edit()
        if (step == null) prefs.remove(KEY) else prefs.putFloat(KEY, step)
        prefs.apply()
    }

    /** `base` drawing text at the chosen step, or `base` itself under System, which the font size
     * setting already covers. */
    fun wrap(base: Context): Context {
        val step = BrambleAutofill.appPrefs(base, PREFS).getFloat(KEY, 0f)
        if (step <= 0f) return base
        val config = Configuration(base.resources.configuration).apply { fontScale = step }
        return base.createConfigurationContext(config)
    }
}
