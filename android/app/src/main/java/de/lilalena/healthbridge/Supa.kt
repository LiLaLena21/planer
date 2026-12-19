package de.lilalena.healthbridge

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Minimaler Supabase-Zugriff auf das Projekt "Weight" (gleicher Login wie Food/Weight/Haushalt). */
object Supa {
    const val URL_BASE = "https://kpxsnjrdrawjmsdcefxz.supabase.co"
    const val KEY = "sb_publishable_0GkNPLFsZ3rN3UeBEC2lRA_2zS5UYgx"

    private fun prefs(c: Context) = c.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    private fun post(path: String, body: String, token: String? = null): Pair<Int, String> {
        val con = URL(URL_BASE + path).openConnection() as HttpURLConnection
        con.requestMethod = "POST"; con.doOutput = true
        con.connectTimeout = 20000; con.readTimeout = 30000
        con.setRequestProperty("apikey", KEY)
        con.setRequestProperty("Content-Type", "application/json")
        if (token != null) con.setRequestProperty("Authorization", "Bearer $token")
        con.outputStream.use { it.write(body.toByteArray()) }
        val code = con.responseCode
        val txt = (if (code < 400) con.inputStream else con.errorStream)?.bufferedReader()?.readText() ?: ""
        return code to txt
    }

    fun loggedIn(c: Context) = prefs(c).getString("refresh", null) != null
    fun email(c: Context) = prefs(c).getString("email", "") ?: ""

    /** Meldet an und speichert nur das Refresh-Token, nie das Passwort. */
    fun login(c: Context, email: String, pw: String): Boolean {
        val (code, txt) = post("/auth/v1/token?grant_type=password", JSONObject().put("email", email).put("password", pw).toString())
        if (code != 200) return false
        val j = JSONObject(txt)
        prefs(c).edit().putString("refresh", j.getString("refresh_token")).putString("email", email).apply()
        return true
    }

    fun logout(c: Context) = prefs(c).edit().clear().apply()

    private fun accessToken(c: Context): String? {
        val rt = prefs(c).getString("refresh", null) ?: return null
        val (code, txt) = post("/auth/v1/token?grant_type=refresh_token", JSONObject().put("refresh_token", rt).toString())
        if (code != 200) return null
        val j = JSONObject(txt)
        prefs(c).edit().putString("refresh", j.getString("refresh_token")).apply()
        return j.getString("access_token")
    }

    /** Liest Zeilen per REST (RLS sorgt dafür, dass nur eigene Daten kommen). */
    fun get(c: Context, path: String): JSONArray? {
        val tok = accessToken(c) ?: return null
        val con = URL(URL_BASE + "/rest/v1/" + path).openConnection() as HttpURLConnection
        con.connectTimeout = 20000; con.readTimeout = 30000
        con.setRequestProperty("apikey", KEY); con.setRequestProperty("Authorization", "Bearer $tok")
        if (con.responseCode != 200) return null
        return JSONArray(con.inputStream.bufferedReader().readText())
    }

    fun push(c: Context, days: JSONArray): String {
        val tok = accessToken(c) ?: return "Login abgelaufen, bitte neu anmelden."
        val (code, txt) = post("/rest/v1/rpc/health_sync", JSONObject().put("days", days).toString(), tok)
        return if (code in 200..299) "ok" else "Fehler $code: ${txt.take(200)}"
    }

    fun setLast(c: Context, s: String) = prefs(c).edit().putString("last", s).apply()
    fun last(c: Context) = prefs(c).getString("last", "noch nie") ?: ""
}
