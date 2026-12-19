package de.lilalena.healthbridge

import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.widget.*
import androidx.activity.result.contract.ActivityResultContract
import androidx.appcompat.app.AppCompatActivity
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {
    private val PINK = Color.parseColor("#F4B6C6")
    private lateinit var box: LinearLayout
    private val permLauncher = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { draw() }

    override fun onCreate(s: Bundle?) {
        super.onCreate(s)
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.parseColor("#1C1D20")) }
        box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(56, 120, 56, 56) }
        scroll.addView(box); setContentView(scroll)
    }
    override fun onResume() { super.onResume(); draw() }

    private fun txt(t: String, size: Float = 16f, col: Int = Color.parseColor("#F5F5F7")) =
        TextView(this).apply { text = t; textSize = size; setTextColor(col); setPadding(0, 12, 0, 12) }
    private fun btn(t: String, on: () -> Unit) = Button(this).apply {
        text = t; isAllCaps = false; setBackgroundColor(PINK); setTextColor(Color.parseColor("#1C1D20"))
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = 24 }; setOnClickListener { on() } }
    private fun field(hint: String, pw: Boolean) = EditText(this).apply {
        this.hint = hint; setTextColor(Color.WHITE); setHintTextColor(Color.GRAY)
        inputType = if (pw) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS }

    private fun draw() {
        box.removeAllViews()
        box.addView(txt("Health Brücke", 28f))
        box.addView(txt("Gleicht Health Connect mit deinen Apps ab: Schritte, Schlaf, Puls, Training, Zyklus und Waage kommen in den Planer. Essen, Wasser und Gewicht von Hand gehen zurück an Samsung Health.", 14f, Color.parseColor("#A9ACB3")))
        if (!Health.available(this)) { box.addView(txt("Health Connect ist auf diesem Gerät nicht verfügbar.")); return }
        if (!Supa.loggedIn(this)) {
            val em = field("E-Mail", false); val pw = field("Passwort", true)
            box.addView(txt("Mit deinem Login vom Food-/Weight-Tracker anmelden:", 14f)); box.addView(em); box.addView(pw)
            val err = txt("", 14f, Color.parseColor("#FF9C9C"))
            box.addView(btn("Anmelden") {
                lifecycleScope.launch {
                    val ok = withContext(Dispatchers.IO) { runCatching { Supa.login(this@MainActivity, em.text.toString().trim(), pw.text.toString()) }.getOrDefault(false) }
                    if (ok) draw() else err.text = "Anmeldung hat nicht geklappt."
                }
            }); box.addView(err); return
        }
        box.addView(txt("Angemeldet als ${Supa.email(this)}", 14f, Color.parseColor("#A9ACB3")))
        lifecycleScope.launch {
            val hc = Health.client(this@MainActivity)
            val granted = hc.permissionController.getGrantedPermissions()
            val bgSupported = hc.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
            val want = if (bgSupported) Health.PERMS + Health.BG else Health.PERMS
            if (!granted.containsAll(want)) {
                box.addView(txt("Damit es läuft, braucht die App Lesezugriff auf deine Gesundheitsdaten${if (bgSupported) " (auch im Hintergrund)" else ""}.", 14f))
                box.addView(btn("Zugriff erlauben") { permLauncher.launch(want) })
            } else {
                SyncWorker.schedule(this@MainActivity)
                box.addView(txt("Läuft automatisch alle 30 Minuten.", 15f, PINK))
            }
            val last = txt("Letzter Abgleich: ${Supa.last(this@MainActivity)}", 14f)
            box.addView(last)
            box.addView(btn("Jetzt abgleichen") {
                last.text = "Gleiche ab…"
                lifecycleScope.launch {
                    val m = withContext(Dispatchers.IO) { runCatching { SyncWorker.runSync(this@MainActivity) }.getOrElse { "Fehler: ${it.message}" } }
                    last.text = if (m == "ok") "Letzter Abgleich: ${Supa.last(this@MainActivity)}" else m
                }
            })
            box.addView(TextView(this@MainActivity).apply { text = "Abmelden"; setTextColor(Color.GRAY); gravity = Gravity.CENTER; setPadding(0, 48, 0, 0)
                setOnClickListener { Supa.logout(this@MainActivity); draw() } })
            if (granted.isNotEmpty()) SyncWorker.schedule(this@MainActivity)
        }
    }
}
