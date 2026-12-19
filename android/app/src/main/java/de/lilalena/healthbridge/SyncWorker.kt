package de.lilalena.healthbridge

import android.content.Context
import androidx.work.*
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

class SyncWorker(c: Context, p: WorkerParameters) : CoroutineWorker(c, p) {
    override suspend fun doWork(): Result = try {
        val msg = runSync(applicationContext)
        if (msg == "ok") Result.success() else Result.retry()
    } catch (e: Exception) {
        Supa.setLast(applicationContext, "Fehler: ${e.message}"); Result.retry()
    }

    companion object {
        suspend fun runSync(c: Context): String {
            if (!Supa.loggedIn(c)) return "Nicht angemeldet"
            val days = Health.read(c, 3)
            val msg = Supa.push(c, days)
            runCatching { Health.writeBack(c, 3) }.onFailure { Supa.setLast(c, "Zurückschreiben: ${it.message}") }
            val t = LocalDateTime.now().format(DateTimeFormatter.ofPattern("dd.MM. HH:mm"))
            Supa.setLast(c, if (msg == "ok") "$t Uhr" else "$t Uhr: $msg")
            return msg
        }
        /** Alle 30 Minuten im Hintergrund, nur mit Internet. */
        fun schedule(c: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(30, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork("health-sync", ExistingPeriodicWorkPolicy.UPDATE, req)
        }
    }
}
