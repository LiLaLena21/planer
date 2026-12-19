package de.lilalena.healthbridge

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.*
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.*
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
        HealthPermission.getReadPermission(HeartRateRecord::class),
        HealthPermission.getReadPermission(OxygenSaturationRecord::class),
        HealthPermission.getReadPermission(BodyFatRecord::class),
        HealthPermission.getReadPermission(MenstruationFlowRecord::class),
        HealthPermission.getReadPermission(MenstruationPeriodRecord::class),
        HealthPermission.getWritePermission(NutritionRecord::class),
        HealthPermission.getWritePermission(HydrationRecord::class),
        HealthPermission.getWritePermission(WeightRecord::class),
    )
    private const val ME = "de.lilalena.healthbridge"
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
            if (HealthPermission.getReadPermission(HeartRateRecord::class) in granted) {
                val r = hc.aggregate(AggregateRequest(setOf(HeartRateRecord.BPM_MIN, HeartRateRecord.BPM_MAX, HeartRateRecord.BPM_AVG), TimeRangeFilter.between(start, end)))
                r[HeartRateRecord.BPM_MIN]?.let { o.put("hr_min", it) }
                r[HeartRateRecord.BPM_MAX]?.let { o.put("hr_max", it) }
                r[HeartRateRecord.BPM_AVG]?.let { o.put("hr_avg", it) }
            }
            if (HealthPermission.getReadPermission(OxygenSaturationRecord::class) in granted) {
                val l = hc.readRecords(ReadRecordsRequest(OxygenSaturationRecord::class, TimeRangeFilter.between(start, end))).records
                if (l.isNotEmpty()) o.put("spo2", Math.round(l.map { it.percentage.value }.average() * 10) / 10.0)
            }
            if (HealthPermission.getReadPermission(BodyFatRecord::class) in granted) {
                hc.readRecords(ReadRecordsRequest(BodyFatRecord::class, TimeRangeFilter.between(start, end))).records
                    .minByOrNull { it.time }?.let { o.put("body_fat", it.percentage.value) }
            }
            if (HealthPermission.getReadPermission(MenstruationPeriodRecord::class) in granted) {
                val per = hc.readRecords(ReadRecordsRequest(MenstruationPeriodRecord::class, TimeRangeFilter.between(start.minus(Duration.ofDays(10)), end))).records
                o.put("period", per.any { it.startTime < end && it.endTime > start })
            }
            if (HealthPermission.getReadPermission(MenstruationFlowRecord::class) in granted) {
                hc.readRecords(ReadRecordsRequest(MenstruationFlowRecord::class, TimeRangeFilter.between(start, end))).records
                    .maxByOrNull { it.flow }?.let { f -> o.put("period_flow", mapOf(1 to "leicht", 2 to "mittel", 3 to "stark")[f.flow] ?: "unbekannt"); o.put("period", true) }
            }
            if (HealthPermission.getReadPermission(ExerciseSessionRecord::class) in granted) {
                val ex = hc.readRecords(ReadRecordsRequest(ExerciseSessionRecord::class, TimeRangeFilter.between(start, end))).records
                if (ex.isNotEmpty()) o.put("workouts", JSONArray(ex.map { e -> JSONObject()
                    .put("type", ExerciseSessionRecord.EXERCISE_TYPE_INT_TO_STRING_MAP[e.exerciseType] ?: "other")
                    .put("title", e.title ?: JSONObject.NULL).put("start", e.startTime.toString())
                    .put("min", Duration.between(e.startTime, e.endTime).toMinutes()) }))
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
                    val st = s.flatMap { it.stages }
                    fun sm(vararg t: Int) = st.filter { it.stage in t }.sumOf { Duration.between(it.startTime, it.endTime).toMinutes() }
                    if (st.isNotEmpty()) {
                        o.put("sleep_deep_min", sm(SleepSessionRecord.STAGE_TYPE_DEEP))
                        o.put("sleep_rem_min", sm(SleepSessionRecord.STAGE_TYPE_REM))
                        o.put("sleep_light_min", sm(SleepSessionRecord.STAGE_TYPE_LIGHT, SleepSessionRecord.STAGE_TYPE_SLEEPING))
                        o.put("sleep_awake_min", sm(SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_OUT_OF_BED))
                    }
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
                    .filter { it.metadata.dataOrigin.packageName != ME }.minByOrNull { it.time }?.let { o.put("kg", it.weight.inKilograms) }
            }
            out.put(o)
        }
        return out
    }

    /** Schreibt Essen, Wasser aus dem Planer und Gewicht von Hand zurück nach Health Connect.
     *  Feste clientRecordIds sorgen dafür, dass nichts doppelt landet (gleiche ID = Überschreiben). */
    suspend fun writeBack(c: Context, n: Int = 3): String {
        val hc = client(c)
        val granted = hc.permissionController.getGrantedPermissions()
        val zone = ZoneId.of("Europe/Berlin")
        val since = LocalDate.now(zone).minusDays((n - 1).toLong()).toString()
        val recs = mutableListOf<Record>()
        val ver = System.currentTimeMillis() / 1000
        fun md(id: String) = Metadata.manualEntry(clientRecordId = id, clientRecordVersion = ver)
        if (HealthPermission.getWritePermission(NutritionRecord::class) in granted) {
            Supa.get(c, "log_entries?select=id,date,food_name,kcal,protein,carbs,sugar,created_at&date=gte.$since")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val e = arr.getJSONObject(i)
                    val day = LocalDate.parse(e.getString("date"))
                    var t = java.time.Instant.parse(e.getString("created_at").replace(" ", "T").let { if (it.endsWith("Z") || it.contains("+")) it else it + "Z" })
                    if (t.atZone(zone).toLocalDate() != day) t = day.atTime(12, 0).atZone(zone).toInstant()
                    val off = zone.rules.getOffset(t)
                    recs += NutritionRecord(startTime = t, startZoneOffset = off, endTime = t.plusSeconds(60), endZoneOffset = off,
                        name = e.optString("food_name").ifBlank { null },
                        energy = Energy.kilocalories(e.optDouble("kcal", 0.0)),
                        protein = Mass.grams(e.optDouble("protein", 0.0)),
                        totalCarbohydrate = Mass.grams(e.optDouble("carbs", 0.0)),
                        sugar = Mass.grams(e.optDouble("sugar", 0.0)),
                        metadata = md("food-" + e.getString("id")))
                }
            }
        }
        if (HealthPermission.getWritePermission(HydrationRecord::class) in granted) {
            Supa.get(c, "health_daily?select=date,water_app_ml&date=gte.$since")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val e = arr.getJSONObject(i); val ml = e.optInt("water_app_ml", 0); if (ml <= 0) continue
                    val day = LocalDate.parse(e.getString("date"))
                    val s0 = day.atTime(8, 0).atZone(zone).toInstant(); val off = zone.rules.getOffset(s0)
                    recs += HydrationRecord(startTime = s0, startZoneOffset = off, endTime = day.atTime(21, 0).atZone(zone).toInstant(), endZoneOffset = off,
                        volume = Volume.milliliters(ml.toDouble()), metadata = md("water-$day"))
                }
            }
        }
        if (HealthPermission.getWritePermission(WeightRecord::class) in granted) {
            // nur Tage ohne Waagen-Messung in Health Connect, sonst doppelt
            val fromScale = hc.readRecords(ReadRecordsRequest(WeightRecord::class, TimeRangeFilter.after(LocalDate.parse(since).atStartOfDay(zone).toInstant()))).records
                .filter { it.metadata.dataOrigin.packageName != ME }.map { it.time.atZone(zone).toLocalDate().toString() }.toSet()
            Supa.get(c, "weight_entries?select=date,kg&date=gte.$since")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val e = arr.getJSONObject(i); val d = e.getString("date"); if (d in fromScale) continue
                    val t = LocalDate.parse(d).atTime(7, 0).atZone(zone).toInstant()
                    recs += WeightRecord(time = t, zoneOffset = zone.rules.getOffset(t), weight = Mass.kilograms(e.getDouble("kg")), metadata = md("weight-$d"))
                }
            }
        }
        if (recs.isNotEmpty()) hc.insertRecords(recs)
        return "ok"
    }
}
