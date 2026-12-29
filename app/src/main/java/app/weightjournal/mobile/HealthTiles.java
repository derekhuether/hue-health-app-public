package app.weightjournal.mobile;

import android.annotation.TargetApi;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.health.connect.*;
import android.health.connect.changelog.*;
import android.health.connect.datatypes.*;
import android.health.connect.datatypes.Record;
import android.os.OutcomeReceiver;
import java.time.*;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.Function;

/** Foreground read session. All state and callbacks run on the main thread. */
@TargetApi(34)
final class HealthTiles {
    static final String[] KEYS = {"steps","calories","sleep","heart","temperature","oxygen"};
    static final String[] PERMISSIONS = {
        "android.permission.health.READ_STEPS", "android.permission.health.READ_ACTIVE_CALORIES_BURNED",
        "android.permission.health.READ_SLEEP", "android.permission.health.READ_HEART_RATE",
        "android.permission.health.READ_BODY_TEMPERATURE", "android.permission.health.READ_OXYGEN_SATURATION"
    };
    private static final java.util.List<Class<? extends Record>> TYPES = java.util.Arrays.asList(
        StepsRecord.class,ActiveCaloriesBurnedRecord.class,SleepSessionRecord.class,
        HeartRateRecord.class,BodyTemperatureRecord.class,OxygenSaturationRecord.class);
    interface Sink {
        void update(String key, String state, double value);
        void refreshed();
    }
    private final Activity activity;
    private final HealthConnectManager manager;
    private final Executor executor;
    private final Sink sink;
    private Instant now;
    private LocalDate firstDay;
    private ZoneId zone;
    private TimeInstantRangeFilter range;
    private String token;
    private boolean busy;
    private int remaining;
    private int permissionMask = -1;
    private boolean failed;
    boolean cancelled;

    HealthTiles(Activity activity, Sink sink) {
        this.activity = activity;
        this.manager = activity.getSystemService(HealthConnectManager.class);
        this.executor = activity.getMainExecutor();
        this.sink = sink;
    }

    void refresh(int granted, boolean force) {
        if (busy || cancelled || granted == 0) return;
        busy = true;
        now = Instant.now();
        ZoneId currentZone = ZoneId.systemDefault();
        LocalDate start = now.atZone(currentZone).toLocalDate().minusDays(29);
        if (force || granted != permissionMask || !start.equals(firstDay) || !currentZone.equals(zone)) token = null;
        firstDay = start;
        zone = currentZone;
        permissionMask = granted;
        range = new TimeInstantRangeFilter.Builder().setStartTime(start.atStartOfDay(zone).toInstant()).setEndTime(now).build();
        if (token == null) {
            baseline();
            return;
        }
        // A single bounded change check avoids re-reading a month of heart samples on idle ticks.
        ChangeLogsRequest changes = new ChangeLogsRequest.Builder(token).setPageSize(1).build();
        checkChanges(changes);
    }

    private void checkChanges(ChangeLogsRequest changes) {
        try {
            manager.getChangeLogs(changes,executor,new OutcomeReceiver<ChangeLogsResponse,HealthConnectException>() {
                @Override public void onResult(ChangeLogsResponse result) {
                    if (cancelled) return;
                    if (result.hasMorePages() || !result.getUpsertedRecords().isEmpty() || !result.getDeletedLogs().isEmpty()) {
                        baseline();
                    } else {
                        token = result.getNextChangesToken();
                        busy = false;
                        sink.refreshed();
                    }
                }
                @Override public void onError(HealthConnectException failure) { if (!cancelled) baseline(); }
            });
        } catch (RuntimeException failure) { baseline(); }
    }

    private void baseline() {
        token = null;
        ChangeLogTokenRequest.Builder request = new ChangeLogTokenRequest.Builder();
        for (int i = 0; i < TYPES.size(); i++) {
            if ((permissionMask & (1 << i)) != 0) request.addRecordType(TYPES.get(i));
        }
        try {
            // Capture the cursor before reading so writes during a snapshot are seen on the next tick.
            manager.getChangeLogToken(request.build(),executor,new OutcomeReceiver<ChangeLogTokenResponse,HealthConnectException>() {
                @Override public void onResult(ChangeLogTokenResponse result) {
                    if (cancelled) return;
                    token = result.getToken();
                    read();
                }
                @Override public void onError(HealthConnectException failure) { if (!cancelled) read(); }
            });
        } catch (RuntimeException failure) { read(); }
    }

    private void publish(String key,String state,double value) {
        if (history != null) {
            if ("ready".equals(state) || "empty".equals(state)) flushHistory();
            history.finish(state);
            return;
        }
        sink.update(key,state,value);
        if (state.equals("error")) failed = true;
        if (--remaining == 0) {
            if (failed) token = null;
            else sink.refreshed();
            busy = false;
        }
    }

    private void read() {
        failed = false;
        remaining = KEYS.length;
        for (int i = 0; i < KEYS.length; i++) {
            String key = KEYS[i];
            if (activity.checkSelfPermission(PERMISSIONS[i]) != PackageManager.PERMISSION_GRANTED) {
                publish(key,"permission",0);
                continue;
            }
            try {
                readMetric(key);
            } catch (RuntimeException failure) { fail(key,failure); }
        }
    }

    private void readMetric(String key) {
        switch (key) {
            case "steps": daily(key,StepsRecord.STEPS_COUNT_TOTAL,Long::doubleValue); break;
            case "calories": daily(key,ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL,e -> e.getInCalories()/1000); break;
            case "oxygen": latest(key,OxygenSaturationRecord.class,r -> new Reading(r.getTime(),r.getPercentage().getValue()),true); break;
            case "temperature": latest(key,BodyTemperatureRecord.class,r -> new Reading(r.getTime(),r.getTemperature().getInCelsius()*1.8+32),true); break;
            case "sleep": latest(key,SleepSessionRecord.class,r -> new Reading(r.getEndTime(),Duration.between(r.getStartTime(),r.getEndTime()).toMinutes()),false); break;
            case "heart": latest(key,HeartRateRecord.class,this::lastPulse,false); break;
        }
    }

    interface HistorySink {
        void batch(org.json.JSONArray rows);
        void finish(String status);
    }
    private HistorySink history;
    private org.json.JSONArray rows;
    private Instant historyStart, historyEnd;

    void history(String key, LocalDate start, LocalDate end, HistorySink target) {
        history = target;
        rows = new org.json.JSONArray();
        int index = java.util.Arrays.asList(KEYS).indexOf(key);
        if (index < 0 || activity.checkSelfPermission(PERMISSIONS[index]) != PackageManager.PERMISSION_GRANTED) {
            target.finish("permission");
            return;
        }
        now = Instant.now();
        zone = ZoneId.systemDefault();
        firstDay = start;
        historyStart = start.atStartOfDay(zone).toInstant();
        historyEnd = end.plusDays(1).atStartOfDay(zone).toInstant();
        if (historyEnd.isAfter(now)) historyEnd = now;
        // Include overnight sessions and samples that belong to an interval starting the previous day.
        boolean interval = key.equals("sleep") || key.equals("heart");
        Instant queryStart = interval ? start.minusDays(1).atStartOfDay(zone).toInstant() : historyStart;
        range = new TimeInstantRangeFilter.Builder().setStartTime(queryStart).setEndTime(historyEnd).build();
        try { readMetric(key); }
        catch (RuntimeException failure) { fail(key,failure); }
    }

    private void addRow(Instant when, double value) {
        if (when.isBefore(historyStart) || !when.isBefore(historyEnd)) return;
        org.json.JSONArray row = new org.json.JSONArray();
        row.put(when.toEpochMilli());
        try { row.put(value); }
        catch (org.json.JSONException invalidNumber) { return; }
        rows.put(row);
        if (rows.length() >= 512) flushHistory();
    }

    private void flushHistory() {
        if (rows.length() > 0) history.batch(rows);
        rows = new org.json.JSONArray();
    }

    private void fail(String key, RuntimeException failure) {
        boolean denied = failure instanceof SecurityException || (failure instanceof HealthConnectException &&
            ((HealthConnectException)failure).getErrorCode() == HealthConnectException.ERROR_SECURITY);
        publish(key,denied ? "permission" : "error",0);
    }

    private <T> OutcomeReceiver<T,HealthConnectException> callback(String key, Consumer<T> success) {
        return new OutcomeReceiver<T,HealthConnectException>() {
            @Override public void onResult(T result) {
                if (cancelled) return;
                try { success.accept(result); }
                catch (RuntimeException failure) { fail(key,failure); }
            }
            @Override public void onError(HealthConnectException failure) { if (!cancelled) fail(key,failure); }
        };
    }

    private <T> void daily(String key, AggregationType<T> metric, Function<T,Double> number) {
        LocalTimeRangeFilter days = new LocalTimeRangeFilter.Builder().setStartTime(firstDay.atStartOfDay())
            .setEndTime(LocalDateTime.ofInstant(history == null ? now : historyEnd,zone)).build();
        AggregateRecordsRequest<T> request = new AggregateRecordsRequest.Builder<T>(days).addAggregationType(metric).build();
        manager.aggregateGroupByPeriod(request,Period.ofDays(1),executor,callback(key,buckets -> {
            AggregateRecordsGroupedByPeriodResponse<T> newest = null;
            for (AggregateRecordsGroupedByPeriodResponse<T> b : buckets) {
                if (history != null && b.get(metric) != null)
                    addRow(b.getStartTime().atZone(zone).toInstant(),number.apply(b.get(metric)));
                if (b.get(metric) != null && (newest == null || b.getStartTime().isAfter(newest.getStartTime()))) newest = b;
            }
            if (newest == null) publish(key,"empty",0);
            else publish(key,"ready",number.apply(newest.get(metric)));
        }));
    }

    static final class Reading {
        final Instant time;
        final double value;
        Reading(Instant time,double value) { this.time=time; this.value=value; }
    }

    // Keep only the latest local end date, even when sessions arrive out of end-time order.
    static Reading includeSleep(Reading total, Reading session, ZoneId zone) {
        if (total == null) return session;
        LocalDate day = session.time.atZone(zone).toLocalDate();
        int order = day.compareTo(total.time.atZone(zone).toLocalDate());
        if (order < 0) return total;
        if (order > 0) return session;
        Instant lastEnd = session.time.isAfter(total.time) ? session.time : total.time;
        return new Reading(lastEnd, total.value + session.value);
    }

    private Reading lastPulse(HeartRateRecord record) {
        HeartRateRecord.HeartRateSample latest = null;
        for (HeartRateRecord.HeartRateSample s : record.getSamples()) {
            if (history != null) addRow(s.getTime(),s.getBeatsPerMinute());
            if (!s.getTime().isAfter(now) && (latest == null || s.getTime().isAfter(latest.getTime()))) latest = s;
        }
        return latest == null ? null : new Reading(latest.getTime(),latest.getBeatsPerMinute());
    }

    private <T extends Record> void latest(String key, Class<T> type, Function<T,Reading> reading, boolean instant) {
        readPage(key,type,reading,instant,-1,null);
    }

    private <T extends Record> void readPage(String key, Class<T> type, Function<T,Reading> reading,
                                             boolean instant,long token,Reading best) {
        boolean sleepTile = history == null && key.equals("sleep");
        // Like the sleep chart, include the previous night when querying the first day.
        TimeInstantRangeFilter queryRange = sleepTile ? new TimeInstantRangeFilter.Builder()
            .setStartTime(firstDay.minusDays(1).atStartOfDay(zone).toInstant()).setEndTime(now).build() : range;
        ReadRecordsRequestUsingFilters.Builder<T> builder = new ReadRecordsRequestUsingFilters.Builder<>(type)
            .setTimeRangeFilter(queryRange).setPageSize(instant && history == null ? 1 : 128);
        if (token == -1) builder.setAscending(false);
        else builder.setPageToken(token);
        manager.readRecords(builder.build(),executor,callback(key,response -> {
            Reading newest = best;
            for (T r : response.getRecords()) {
                Reading candidate = reading.apply(r);
                if (history != null && candidate != null && !(r instanceof HeartRateRecord))
                    addRow(candidate.time,candidate.value);
                if (candidate == null || candidate.time.isAfter(now)) continue;
                if (sleepTile) {
                    if (!candidate.time.isBefore(range.getStartTime()) && candidate.time.isBefore(now))
                        newest = includeSleep(newest, candidate, zone);
                } else if (newest == null || candidate.time.isAfter(newest.time)) {
                    newest = candidate;
                }
            }
            // Intervals are sorted by start. An overlapping session can end later.
            if ((!instant || history != null) && response.getNextPageToken() != -1) {
                readPage(key,type,reading,false,response.getNextPageToken(),newest);
            } else if (newest == null) publish(key,"empty",0);
            else publish(key,"ready",newest.value);
        }));
    }
}
