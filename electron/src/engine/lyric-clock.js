// A smooth position for lyrics from a source that only reports now and then.
//
// VLC's position arrives about four times a second and is already a little old when it does, so a report is never
// ahead of the sound. The clock runs on between reports, moves forward at once when a report is ahead of it, drifts
// back gently when it ran ahead, and jumps for a seek.
const SEEK_MS  = 600;  // a report this far off is a seek or a new track
const STALL_MS = 1500; // without a new report for this long, playback has stalled: stop
const GAP_MS   = 500;  // not read for this long (panel closed): start again from the report
const EASE     = 0.15; // share of an overshoot taken back per report

export function createLyricClock() {
    let est = null, lastRead = 0, lastReport = null, reportAt = 0;
    return function read(reportMs, nowMs, running) {
        const dt = nowMs - lastRead;
        lastRead = nowMs;
        const isNew = reportMs !== lastReport;
        if (isNew) { lastReport = reportMs; reportAt = nowMs; }
        if (est === null || dt > GAP_MS) return (est = reportMs);
        if (running && nowMs - reportAt < STALL_MS) est += dt;
        if (isNew) {
            const diff = reportMs - est;
            if (Math.abs(diff) > SEEK_MS) est = reportMs;
            else est += diff > 0 ? diff : diff * EASE;
        }
        return est;
    };
}
