'use strict';

// Garmin's native report uses a date heading above one or more timed rows.
// The combined export repeats an ISO date in each row.
function csvRows(text) {
    const rows = [];
    let row = [], field = '', quoted = false, closed = false;
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch !== '"') field += ch;
            else if (text[i + 1] === '"') { field += '"'; i++; }
            else { quoted = false; closed = true; }
        } else if (ch === ',' || ch === '\n') {
            row.push(field.trim());
            field = ''; closed = false;
            if (ch === '\n') { rows.push(row); row = []; }
        } else if (ch === '"' && !field && !closed) {
            quoted = true;
        } else if (ch === '"' || (closed && ch.trim())) {
            throw new Error('Invalid CSV quoting at record ' + (rows.length + 1) + '.');
        } else field += ch;
    }
    if (quoted) throw new Error('The CSV ends inside a quoted field.');
    row.push(field.trim());
    rows.push(row);
    return rows;
}
function garminDay(raw) {
    const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
    const us = /^(\w{3}) (\d{1,2}), (\d{4})$/.exec(raw);
    if (us) {
        const month = months.indexOf(us[1].toLowerCase()) + 1;
        raw = us[3] + '-' + String(month).padStart(2, '0') + '-' + us[2].padStart(2, '0');
    }
    if (!/^\d{4}-\d\d-\d\d$/.test(raw)) return null;
    const date = new Date(raw + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === raw ? raw : null;
}
function garminTime(raw) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(raw);
    if (!m) return null;
    let hour = Number(m[1]);
    const period = (m[4] || '').toUpperCase();
    if (Number(m[2]) > 59 || Number(m[3] || 0) > 59 || hour > 23) return null;
    if (period) {
        if (hour < 1 || hour > 12) return null;
        hour = hour % 12 + (period === 'PM' ? 12 : 0);
    }
    return String(hour).padStart(2,'0') + ':' + m[2] + ':' + (m[3] || '00');
}
function parseGarmin(text) {
    const rows = csvRows(text);
    const first = rows.findIndex(row => row.some(Boolean));
    if (first < 0) throw new Error('The selected CSV is empty.');
    const header = rows[first].map(cell => cell.toLowerCase());
    const dateColumn = header.indexOf('date');
    const timeColumn = header.indexOf('time');
    const weightColumn = header.findIndex(cell => /^weight(?:\s*\((?:lbs?|kgs?)\))?$/.test(cell));
    if (weightColumn < 0 || timeColumn < 0) throw new Error('Choose a Garmin weight CSV with Time and Weight columns.');
    const headerUnit = header[weightColumn].match(/\((lbs?|kgs?)\)/);
    const occurrences = new Map();
    const records = [];
    let day = null;
    for (let i = first + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row.some(Boolean)) continue;
        if (dateColumn < 0 && row.length === 1) {
            day = garminDay(row[0]);
            if (!day) throw new Error('Unrecognized date heading at CSV record ' + (i + 1) + '.');
            continue;
        }
        if (dateColumn >= 0) day = garminDay(row[dateColumn] || '');
        const time = garminTime(row[timeColumn] || '');
        const measure = /^(\d+(?:[.,]\d+)?)\s*(lbs?|kgs?)?$/i.exec(row[weightColumn] || '');
        const unitText = measure && (measure[2] || (headerUnit && headerUnit[1]));
        const value = measure && Number(measure[1].replace(',','.'));
        if (!day || !time || !unitText || !Number.isFinite(value) || value <= 0) {
            throw new Error('Check the date, time, weight and unit at CSV record ' + (i + 1) + '.');
        }
        const unit = unitText.toLowerCase().startsWith('lb') ? 'lb' : 'kg';
        // The report has minute-level collisions and no device record ID.
        // An occurrence number preserves identical readings on the first import.
        const signature = ['garmin',day,time,unit,value].join('/');
        const nth = (occurrences.get(signature) || 0) + 1;
        occurrences.set(signature,nth);
        records.push({id:signature + '/' + nth, date:day, time, value, unit});
    }
    if (!records.length) throw new Error('The CSV contains no weigh-ins.');
    return records;
}
