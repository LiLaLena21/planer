package de.lilalena.healthbridge

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.*
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.LocalDate
import java.time.ZoneId

object Health {
    val PERMS = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(SleepSessionRecord::class),
        HealthPermission.getReadPermission(RestingHeartRateRecord::class),
        HealthPermission.getReadPermission(HydrationRecord::class),
        HealthPermission.getReadPermission(ExerciseSessionRecord::class),
        HealthPermission.getReadPermission(WeightRecord::class),
    )
    const val BG = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND

    fun available(c: Context) = HealthConnectClient.getSdkStatus(c) == HealthConnectClient.SDK_AVAILABLE
    fun client(c: Context) = HealthConnectClient.getOrCreate(c)

    /** Liest die letzten [n] Tage zusammengefasst aus Health Connect. */
    suspend fun read(c: Context, n: Int = 3): JSONArray {
        val hc = client(c)
        val granted = hc.permissionController.getGrantedPermissions()
        val zone = ZoneId.of("Europe/Berlin")
        val out = JSONArray()
        for (i in n - 1 downTo 0) {
            val day = LocalDate.now(zone).minusDays(i.toLong())
            val start = day.atStartOfDay(zone).toInstant()
            val end = day.plusDays(1).atStartOfDay(zone).toInstant()
            val o = JSONObject().put("date", day.toString())

            val metrics = buildSet {
                if (HealthPermission.getReadPermission(StepsRecord::class) in granted) add(StepsRecord.COUNT_TOTAL)
                if (HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class) in granted) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
                if (HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class) in granted) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
                if (HealthPermission.getReadPermission(HydrationRecord::class) in granted) add(HydrationRecord.VOLUME_TOTAL)
                if (HealthPermission.getReadPermission(ExerciseSessionRecord::class) in granted) add(ExerciseSessionRecord.EXERCISE_DURATION_TOTAL)
            }
            if (metrics.isNotEmpty()) {
                val r = hc.aggregate(AggregateRequest(metrics, TimeRangeFilter.between(start, end)))
                r[StepsRecord.COUNT_TOTAL]?.let { o.put("steps", it) }
                r[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { o.put("active_kcal", Math.round(it.inKilocalories)) }
                r[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.let { o.put("total_kcal", Math.round(it.inKilocalories)) }
                r[HydrationRecord.VOLUME_TOTAL]?.let { o.put("water_ml", Math.round(it.inMilliliters)) }
                r[ExerciseSessionRecord.EXERCISE_DURATION_TOTAL]?.let { o.put("exercise_min", it.toMinutes()) }
            }
            // Schlaf: Sessions, die an diesem Tag enden (Nacht davor)
            if (HealthPermission.getReadPermission(SleepSessionRecord::class) in granted) {
                val s = hc.readRecords(ReadRecordsRequest(SleepSessionRecord::class,
                    TimeRangeFilter.between(start.minus(Duration.ofHours(12)), end))).records
                    .filter { it.endTime >= start && it.endTime < end }
                if (s.isNotEmpty()) {
                    val mins = s.sumOf { rec ->
                        val awake = rec.stages.filter { it.stage == SleepSessionRecord.STAGE_TYPE_AWAKE || it.stage == SleepSessionRecord.STAGE_TYPE_OUT_OF_BED }
                            .sumOf { Duration.between(it.startTime, it.endTime).toMinutes() }
                        Duration.between(rec.startTime, rec.endTime).toMinutes() - awake
                    }
                    o.put("sleep_min", mins)
                    o.put("sleep_start", s.minOf { it.startTime }.toString())
                    o.put("sleep_end", s.maxOf { it.endTime }.toString())
                }
            }
            if (HealthPermission.getReadPermission(RestingHeartRateRecord::class) in granted) {
                hc.readRecords(ReadRecordsRequest(RestingHeartRateRecord::class, TimeRangeFilter.between(start, end))).records
                    .maxByOrNull { it.time }?.let { o.put("resting_hr", it.beatsPerMinute) }
            }
            if (HealthPermission.getReadPermission(WeightRecord::class) in granted) {
                hc.readRecords(ReadRecordsRequest(WeightRecord::class, TimeRangeFilter.between(start, end))).records
                    .minByOrNull { it.time }?.let { o.put("kg", it.weight.inKilograms) }
            }
            out.put(o)
        }
        return out
    }
}
