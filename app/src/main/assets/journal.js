'use strict';
const byId = id => document.getElementById(id);
const weight = byId('weight');
const date = byId('date');
const message = byId('status');
const kgPerPound = 0.45359237;
const dayMs = 86400000;
const recordsKey = 'weightjournal.entries.v2';
const targetsKey = 'weightjournal.targets.v1';
let targets = {weight:165, steps:10000, calories:500, sleep:480};
const latestGoalReadings = new Map();
const clockInput = byId('time');
let editing = null;
let entries = {};
const displayUnit = 'lb';
let visibleCount = 10;
let storageReady = true;

function localDay() {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}
function dateLabel(key, options = {month:'short', day:'numeric', year:'numeric'}) {
    return new Date(key + 'T12:00:00Z').toLocaleDateString(undefined, {...options, timeZone:'UTC'});
}
function dayNumber(key) {
    return Date.parse(key + 'T00:00:00Z') / dayMs;
}
function converted(value, from, to) {
    if (from === to) return value;
    return to === 'kg' ? value * kgPerPound : value / kgPerPound;
}
function reading(key) {
    const entry = entries[key];
    return converted(entry.value, entry.unit, displayUnit);
}
function rounded(value) {
    return Number(value.toFixed(2));
}
function numberLabel(value) {
    return value.toLocaleString(undefined, {maximumFractionDigits:2});
}
function report(text, error = false) {
    message.classList.toggle('error', error);
    message.textContent = text;
}
function isValidDay(key) {
    return /^\d{4}-\d\d-\d\d$/.test(key) && Number.isFinite(dayNumber(key))
        && new Date(dayNumber(key) * dayMs).toISOString().slice(0, 10) === key;
}
function validMeasure(item) {
    return item && Number.isFinite(item.value) && item.value > 0 && ['lb','kg'].includes(item.unit);
}
function loadRecords() {
    const raw = localStorage.getItem(recordsKey);
    const saved = JSON.parse(raw === null ? (localStorage.getItem('weightjournal.entries.v1') || '{}') : raw);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid journal');
    if (raw === null) {
        const migrated = {};
        for (const [day,item] of Object.entries(saved)) {
            if (!isValidDay(day) || !validMeasure(item)) throw new Error('Invalid legacy reading');
            migrated['legacy/' + day] = {date:day,time:'',value:item.value,unit:item.unit};
        }
        return migrated;
    }
    for (const item of Object.values(saved)) {
        if (!validMeasure(item) || !isValidDay(item.date) ||
            !(item.time === '' || /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(item.time))) throw new Error('Invalid reading');
    }
    return saved;
}
function persist(next) {
    localStorage.setItem(recordsKey,JSON.stringify(next));
    entries = next;
}
try {
    entries = loadRecords();
} catch (error) {
    storageReady = false;
    report('Your saved journal could not be opened. Close and reopen it before making changes.', true);
    byId('save').disabled = true;
}
function parsePounds(raw) {
    const text = (raw || '').trim().replace(',','.');
    const value = Number(text);
    return /^(?:\d+|\d*\.\d{1,2})$/.test(text) && value > 0 && converted(value,'lb','kg') <= 2000 ? value : null;
}
try {
    targets.weight = parsePounds(localStorage.getItem('weightjournal.target.lb')) || targets.weight;
    const saved = JSON.parse(localStorage.getItem(targetsKey));
    if (saved) {
        targets.weight = parsePounds(String(saved.weight)) || targets.weight;
        for (const key of ['steps','calories','sleep']) {
            const value = saved[key];
            if (Number.isSafeInteger(value) && value > 0 && (key !== 'sleep' || value <= 1440)) targets[key] = value;
        }
    }
} catch { /* Use the default target when storage is unavailable. */ }
function stamp(key) {
    const item = entries[key];
    // Use a single wall-clock timeline, independent of the phone's current timezone.
    return Date.parse(item.date + 'T' + (item.time || '00:00:00') + 'Z');
}
function sortedKeys() {
    const keys = Object.keys(entries);
    return keys.sort((a,b) => {
        const left = entries[a].date + entries[a].time, right = entries[b].date + entries[b].time;
        return left < right ? -1 : left > right ? 1 : 0;
    });
}
function timeLabel(time) {
    if (!time) return '';
    const parts = time.split(':');
    const hour = Number(parts[0]);
    return (hour % 12 || 12) + ':' + parts[1] + (parts[2] === '00' ? '' : ':' + parts[2]) + (hour < 12 ? ' AM' : ' PM');
}
function selectEntry(key) {
    editing = key;
    const item = entries[key];
    date.value = item ? item.date : localDay();
    clockInput.value = item ? item.time : new Date().toTimeString().slice(0,8);
    weight.value = item ? rounded(reading(key)).toString() : '';
    byId('save').textContent = item ? 'Save changes' : 'Save weigh-in';
    byId('entry-title').textContent = item ? 'Edit weigh-in' : 'Log a weigh-in';
    byId('cancel').hidden = !item;
}
function node(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
}
function svgNode(tag, attrs, text) {
    const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k,v] of Object.entries(attrs)) shape.setAttribute(k,v);
    if (text !== undefined) shape.textContent = text;
    return shape;
}
// An offset relative to a fixed anchor keeps adjacent calendar years contiguous at leap days.
const periods = {day:1, week:7, month:28, year:0};
let selectedPoint = null;
const weightPeriod = {mode:'year', anchor:null, offset:0};
const metricPeriod = {mode:'month', anchor:null, offset:0};
function isoDay(n) { return new Date(n * dayMs).toISOString().slice(0,10); }
function periodEnd(anchor, offset, mode) {
    if (mode !== 'year') return anchor + offset * periods[mode];
    const source = new Date(anchor * dayMs);
    const year = source.getUTCFullYear() + offset;
    const month = source.getUTCMonth();
    const last = new Date(Date.UTC(year,month + 1,0)).getUTCDate();
    return Date.UTC(year,month,Math.min(source.getUTCDate(), last)) / dayMs;
}
function weightBounds(keys = sortedKeys()) {
    const latest = keys.length ? entries[keys[keys.length-1]].date : localDay();
    return {latest, earliest:keys.length ? entries[keys[0]].date : latest};
}
function metricBounds() { return {latest:localDay(), earliest:'1970-01-01'}; }
function updatePicker(prefix, state, {latest,earliest}) {
    const anchor = dayNumber(state.anchor || latest);
    const lastDay = periodEnd(anchor,state.offset,state.mode);
    const firstDay = periodEnd(anchor,state.offset-1,state.mode) + 1;
    const end = isoDay(lastDay);
    byId(prefix+'prev').disabled = firstDay <= dayNumber(earliest);
    byId(prefix+'next').disabled = end >= latest;
    const input = byId(prefix+'date');
    input.min = earliest; input.max = latest; input.value = end;
    const fmt = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
    const first = new Date(firstDay * dayMs), last = new Date(lastDay * dayMs);
    byId(prefix+'caption').textContent = firstDay === lastDay ? fmt.format(last)
        : fmt.formatRange ? fmt.formatRange(first,last) : fmt.format(first) + ' – ' + fmt.format(last);
    for (const mode of Object.keys(periods)) byId(prefix+mode).setAttribute('aria-pressed',String(mode === state.mode));
    return {firstDay,lastDay};
}
function refreshPeriod() {
    selectedPoint = null;
    visibleCount = 10;
    render();
}
function bindPicker(prefix,state,bounds,refresh) {
    const input = byId(prefix+'date');
    for (const mode of Object.keys(periods)) {
        byId(prefix+mode).addEventListener('click',() => {
            if (state.mode === mode) return;
            if (state.anchor !== null || state.offset !== 0) state.anchor = input.value;
            state.offset = 0;
            state.mode = mode;
            refresh();
        });
    }
    byId(prefix+'prev').addEventListener('click',() => { state.offset--; refresh(); });
    byId(prefix+'next').addEventListener('click',() => {
        const {latest} = bounds();
        state.offset++;
        if (periodEnd(dayNumber(state.anchor || latest),state.offset,state.mode) >= dayNumber(latest)) {
            state.anchor = null; state.offset = 0;
        }
        refresh();
    });
    input.addEventListener('click',() => {
        if (input.showPicker) { try { input.showPicker(); } catch (ignored) {} }
    });
    input.addEventListener('change',() => {
        if (!isValidDay(input.value) || input.value < input.min || input.value > input.max) {
            updatePicker(prefix,state,bounds()); return;
        }
        state.anchor = input.value; state.offset = 0;
        refresh();
    });
}

function changeLabel(current, previous) {
    if (previous === undefined) return '';
    const change = rounded(rounded(current) - rounded(previous));
    if (!change) return 'No change';
    return (change > 0 ? '+' : '−') + numberLabel(Math.abs(change)) + ' lb';
}
function bindPointSelection(svg, points, readout, describe, index, remember, hint='Tap a point or slide along the line.') {
    const last = points.length - 1;
    let marker;
    function select(i) {
        index = i;
        remember(i);
        const point = points[i];
        if (!marker) {
            marker = svgNode('circle',{r:4, 'class':'selected-point'});
            svg.append(marker);
        }
        marker.setAttribute('cx',point.x);
        marker.setAttribute('cy',point.y);
        const label = describe(i);
        readout.textContent = label;
        svg.setAttribute('aria-valuenow',i + 1);
        svg.setAttribute('aria-valuetext',label);
    }
    svg.setAttribute('aria-valuemax',points.length);
    if (index >= 0) {
        select(index);
    } else {
        remember(-1);
        readout.textContent = hint;
        svg.setAttribute('aria-valuenow',points.length);
        svg.setAttribute('aria-valuetext',describe(last));
    }
    function selectAt(event, scrubbing) {
        const matrix = svg.getScreenCTM();
        if (!matrix) return;
        const touch = svg.createSVGPoint();
        touch.x = event.clientX;
        touch.y = event.clientY;
        const local = touch.matrixTransform(matrix.inverse());
        let nearest = -1;
        let best = scrubbing ? Infinity : 24 / Math.hypot(matrix.a,matrix.b);
        let bestHeight = Infinity;
        // Points are ordered by time. Start beside the touch and stop once x alone exceeds the best distance.
        let low = 0, high = points.length;
        while (low < high) {
            const mid = Math.floor((low + high) / 2);
            if (points[mid].x < local.x) low = mid + 1;
            else high = mid;
        }
        function scan(start, step) {
            for (let i = start; i >= 0 && i < points.length; i += step) {
                const dx = Math.abs(points[i].x - local.x);
                if (dx > best) break;
                const dy = Math.abs(points[i].y - local.y);
                const distance = scrubbing ? dx : Math.hypot(dx,dy);
                if (distance < best || (distance === best && (dy < bestHeight || (dy === bestHeight && i > nearest)))) {
                    nearest = i;
                    best = distance;
                    bestHeight = dy;
                }
            }
        }
        scan(low - 1,-1);
        scan(low,1);
        if (nearest >= 0 && nearest !== index) select(nearest);
    }
    let gesture = null;
    svg.addEventListener('pointerdown',event => {
        if (!event.isPrimary || event.button !== 0 || gesture) return;
        gesture = {id:event.pointerId, startX:event.clientX, startY:event.clientY, scrubbing:false};
        svg.setPointerCapture(event.pointerId);
        const dayIndex = event.target.getAttribute('data-day-index');
        if (dayIndex !== null) select(Number(dayIndex));
        else selectAt(event,false);
    });
    svg.addEventListener('pointermove',event => {
        if (!gesture || event.pointerId !== gesture.id) return;
        if (!gesture.scrubbing) {
            const dx = Math.abs(event.clientX - gesture.startX);
            const dy = Math.abs(event.clientY - gesture.startY);
            if (dx < 4 || (event.pointerType === 'touch' && dy > dx)) return;
            gesture.scrubbing = true;
        }
        selectAt(event,true);
    });
    function endGesture(event) {
        if (gesture && gesture.id === event.pointerId) gesture = null;
    }
    svg.addEventListener('pointerup',event => {
        if (gesture && gesture.id === event.pointerId && gesture.scrubbing) selectAt(event,true);
        endGesture(event);
    });
    svg.addEventListener('pointercancel',endGesture);
    svg.addEventListener('lostpointercapture',endGesture);
    svg.addEventListener('keydown',event => {
        const current = index < 0 ? last : index;
        let next;
        switch (event.key) {
            case 'ArrowLeft': case 'ArrowDown': next = Math.max(0,current - 1); break;
            case 'ArrowRight': case 'ArrowUp': next = Math.min(last,current + 1); break;
            case 'Home': next = 0; break;
            case 'End': next = last; break;
            default: return;
        }
        event.preventDefault();
        select(next);
    });
}
function renderChart(keys, shown, firstDay, lastDay) {
    const plot = byId('plot');
    plot.textContent = '';
    const summary = byId('summary');
    summary.textContent = '';
    if (!shown.length) {
        selectedPoint = null;
        byId('point-readout').textContent = '';
        const prompt = keys.length ? 'No weigh-ins in this date range.' : 'Log your first weigh-in to start your chart.';
        plot.setAttribute('aria-label', prompt);
        plot.append(node('p', prompt, 'empty-plot'));
        return;
    }
    const last = shown[shown.length-1];
    const headline = node('div', numberLabel(reading(last)) + ' ', 'big');
    headline.append(node('small', displayUnit));
    summary.append(headline);
    const previous = keys[keys.indexOf(last) - 1];
    if (previous) summary.append(node('div',changeLabel(reading(last),reading(previous)) + ' since last weigh-in','subtitle'));
    summary.append(node('div', [dateLabel(entries[last].date), timeLabel(entries[last].time), shown.length.toLocaleString() + (shown.length === 1 ? ' reading' : ' readings')].filter(Boolean).join(' · '), 'subtitle'));
    const width = Math.max(240, plot.clientWidth);
    const target = targets.weight;
    const targetLabel = numberLabel(target) + ' ' + displayUnit + ' target';
    const left = Math.max(46,targetLabel.length*6 + 6), right = width - 10, top = 10, bottom = 115;
    const values = shown.map(reading);
    let lo = target, hi = target;
    for (const v of values) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const padding = Math.max(0.02, (hi-lo) * 0.18, hi * 0.005);
    const floor = Math.max(0, Math.floor(lo - padding));
    const step = Math.max(1, Math.ceil((hi + padding - floor) / 2));
    const ceiling = floor + 2 * step;
    const fit = weightPeriod.mode === 'day';
    const start = fit ? stamp(shown[0]) : firstDay * dayMs;
    const end = fit ? stamp(last) : (lastDay + 1) * dayMs - 1;
    const x = key => end === start ? (left + right)/2 : left + (stamp(key) - start)/(end - start)*(right-left);
    const y = value => bottom - (value-floor)/(ceiling-floor)*(bottom-top);
    const targetY = y(target);
    const svg = svgNode('svg', {viewBox:'0 0 ' + width + ' 145', role:'slider', tabindex:0, 'aria-label':'Trend weigh-in, '+targetLabel, 'aria-valuemin':1});
    const caption = {fill:'var(--muted)', 'font-size':11};
    for (let i=0; i<3; i++) {
        const val = floor + (ceiling-floor)*i/2;
        const yy = y(val);
        if (Math.abs(yy-targetY) < 12) continue;
        svg.append(svgNode('line', {x1:left, x2:right, y1:yy, y2:yy, stroke:'var(--grid)', 'stroke-dasharray':'2 4'}),
            svgNode('text', {...caption, x:left-6, y:yy+4, 'text-anchor':'end'}, numberLabel(val)));
    }
    const guide = svgNode('line', {class:'weight-target', x1:left, x2:right, y1:targetY, y2:targetY,
        'stroke-dasharray':'2 4', 'pointer-events':'none'});
    guide.append(svgNode('title',{},targetLabel));
    svg.append(guide, svgNode('text', {...caption, x:left-6, y:targetY+4, 'text-anchor':'end'},targetLabel));
    const points = shown.map((key,i) => ({x:x(key), y:y(values[i])}));
    const coordinates = points.map(point => point.x.toFixed(2) + ',' + point.y.toFixed(2));
    const line = svgNode('polyline',{points:coordinates.join(' '),fill:'none',stroke:'var(--line)','stroke-linejoin':'round'});
    svg.append(line);
    if (shown.length <= 40) {
        shown.forEach((key,i) => svg.append(svgNode('circle',{cx:x(key),cy:y(values[i]),r:2,fill:'var(--line)'})));
    }
    const intraday = entries[shown[0]].date === entries[last].date && fit && start !== end;
    const tick = millis => {
        const iso = new Date(millis).toISOString();
        if (intraday) return timeLabel(iso.slice(11,19));
        return dateLabel(iso.slice(0,10), {month:'short',day:'numeric',...(end-start >= 350*dayMs ? {year:'numeric'} : {})});
    };
    svg.append(svgNode('text',{...caption,x:start===end?(left+right)/2:left,y:139,'text-anchor':start===end?'middle':'start'},tick(start)));
    if (end!==start) svg.append(svgNode('text',{...caption,x:right,y:139,'text-anchor':'end'},tick(end)));
    plot.setAttribute('aria-label', shown.length + ' readings. First ' + numberLabel(values[0]) + ' ' + displayUnit + ', latest ' + numberLabel(reading(last)) + ' ' + displayUnit + '. Individual readings are in History.');
    plot.append(svg);
    bindPointSelection(svg,points,byId('point-readout'),i => {
        const key = shown[i], record = entries[key];
        return [dateLabel(record.date),timeLabel(record.time),numberLabel(reading(key))+' lb'].filter(Boolean).join(' · ');
    },shown.indexOf(selectedPoint),i => { selectedPoint = i < 0 ? null : shown[i]; });
}
function editButton(key) {
    const item = node('button','','row');
    item.type = 'button';
    const record = entries[key];
    const when = timeLabel(record.time);
    item.setAttribute('aria-label','Edit ' + dateLabel(record.date) + ' ' + when + ', ' + numberLabel(reading(key)) + ' ' + displayUnit);
    item.addEventListener('click', () => {
        selectEntry(key);
        report('');
        byId('entry-title').scrollIntoView({block:'start'});
        weight.focus({preventScroll:true});
        weight.select();
    });
    return item;
}
function readingRow(key) {
    const item = editButton(key);
    const record = entries[key];
    const when = timeLabel(record.time);
    const amount = node('span',numberLabel(reading(key)) + ' ');
    amount.append(node('small',displayUnit),node('span','›','edit'));
    const label = node('span',dateLabel(record.date));
    if (when) label.append(node('time',when));
    item.append(label,amount);
    return item;
}
function renderHistory(shown, firstDay, lastDay) {
    const rows = byId('rows');
    rows.textContent = '';
    const weekly = weightPeriod.mode === 'year';
    const individual = weightPeriod.mode === 'day';
    const groups = [];
    for (const key of shown) {
        const day = dayNumber(entries[key].date);
        // 1970-01-01 was a Thursday. Align each week's start to Monday.
        const start = weekly ? day - ((day + 3) % 7 + 7) % 7 : day;
        let group = groups[groups.length - 1];
        if (individual || !group || group.start !== start) {
            group = {start, keys:[], total:0};
            groups.push(group);
        }
        group.keys.push(key);
        group.total += reading(key);
    }
    const unit = individual ? 'reading' : weekly ? 'week' : 'day';
    byId('count').textContent = groups.length + ' ' + unit + (groups.length === 1 ? '' : 's');
    if (!shown.length) rows.append(node('p','No weigh-ins in this date range.','muted'));
    for (let i = groups.length - 1; i >= Math.max(0,groups.length - visibleCount); i--) {
        const group = groups[i];
        if (individual) {
            rows.append(readingRow(group.keys[0]));
            continue;
        }
        const single = group.keys.length === 1;
        const summary = single ? editButton(group.keys[0]) : node('summary','','row group-summary');
        const start = isoDay(Math.max(group.start,firstDay));
        const end = isoDay(Math.min(group.start + 6,lastDay));
        const label = weekly && start !== end ? dateLabel(start,{month:'short',day:'numeric'}) + ' – ' + dateLabel(end) : dateLabel(start);
        const average = group.total / group.keys.length;
        const left = node('span',label);
        left.append(node('small',single ? 'Edit weigh-in' : group.keys.length + ' weigh-ins','reading-count'));
        const amount = node('span',numberLabel(average) + ' lb','group-weight');
        if (i > 0) {
            const prior = groups[i-1];
            amount.append(node('small',changeLabel(average, prior.total / prior.keys.length),'change'));
        }
        summary.append(left,amount);
        if (single) {
            rows.append(summary);
            continue;
        }
        const details = node('details','','history-group');
        details.append(summary);
        for (const key of group.keys.slice().reverse()) details.append(readingRow(key));
        rows.append(details);
    }
    byId('more').hidden = groups.length <= visibleCount;
}
function keysInPeriod(keys, firstDay, lastDay) {
    return keys.filter(key => {
        const day = dayNumber(entries[key].date);
        return day >= firstDay && day <= lastDay;
    });
}
const healthKeys = ['steps','calories','sleep','heart','temperature','oxygen'];
let nativeHealthActive = false;
let healthTimer = null;
let canPollHealth = false;
function stopHealthTimer() {
    if (healthTimer !== null) clearInterval(healthTimer);
    healthTimer = null;
}
function healthOverviewVisible() {
    return nativeHealthActive && !document.hidden && !byId('overview').hidden;
}
function pollHealth() {
    if (healthOverviewVisible()) window.location.assign('https://journal.invalid/health-poll');
}
function scheduleHealthPolls() {
    if (canPollHealth && healthOverviewVisible()) {
        if (healthTimer === null) healthTimer = setInterval(pollHealth,10000);
    } else stopHealthTimer();
}
function syncHealthOverview() {
    scheduleHealthPolls();
    if (healthOverviewVisible()) pollHealth();
    else if (activeMetric) loadMetric();
    else if (nativeHealthActive) window.location.assign('https://journal.invalid/health-idle');
}
window.hueHealthActive = active => {
    nativeHealthActive = active;
    syncHealthOverview();
};
function goalQuantity(key, amount) {
    if (key === 'sleep') {
        return amount < 60 ? amount + ' min' : metricValue(key, amount);
    }
    const unit = key === 'steps' ? 'step' : 'calorie';
    const rounded = Math.round(amount);
    return amount < 1 ? 'Less than 1 ' + unit :
        rounded.toLocaleString() + ' ' + unit + (rounded === 1 ? '' : 's');
}
function showTileGoal(key, value) {
    const id = goalIds[key];
    if (!id) return;
    const goal = byId(id);
    if (!Number.isFinite(value)) {
        latestGoalReadings.delete(key);
        goal.classList.remove('goal-met');
        goal.textContent = '';
        return;
    }
    latestGoalReadings.set(key,value);
    const difference = (key === 'sleep' ? Math.round(value) : value) - targets[key];
    goal.classList.toggle('goal-met', difference >= 0);
    goal.textContent = difference === 0 ? 'Goal met' :
        goalQuantity(key, Math.abs(difference)) + (difference < 0 ? ' left' : ' over');
}
window.hueHealthRefreshed = () => {
    const stamp = new Date();
    const time = byId('refresh-time');
    time.dateTime = stamp.toISOString();
    time.textContent = stamp.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
    byId('last-updated').hidden = byId('overview').hidden;
};
window.hueHealthStart = granted => {
    byId('refresh-time').textContent = '';
    byId('refresh-time').removeAttribute('datetime');
    byId('last-updated').hidden = true;
    canPollHealth = typeof granted === 'number' && granted > 0;
    scheduleHealthPolls();
    const available = granted !== 'unavailable';
    byId('health-controls').hidden = false;
    byId('health-access').hidden = !available;
    byId('health-access').textContent = granted ? 'Manage access' : 'Connect Health Connect';
    byId('health-refresh').hidden = !available || !granted;
    byId('health-message').textContent = !available ? 'Health Connect in Hue requires Android 14 or newer.'
        : granted ? 'Health Connect · ' + granted + ' of 6 categories allowed'
        : 'Connect Health Connect to show readings from your phone.';
    for (const key of healthKeys) {
        showTileGoal(key, null);
        const field = byId('health-'+key);
        field.classList.toggle('tile-value',false);
        field.textContent = available ? (granted ? 'Checking…' : 'Access needed') : 'Unavailable';
    }
};
window.hueHealthTile = (key,status,value) => {
    const field = byId('health-'+key);
    if (!field) return;
    showTileGoal(key, status === 'ready' ? value : null);
    const messages = {permission:'Access needed',empty:'No recent data',error:'Could not read'};
    field.classList.toggle('tile-value',status === 'ready');
    if (status !== 'ready') {
        field.textContent = messages[status] || 'Unavailable';
        return;
    }
    field.textContent = metricValue(key,value);
};
let activeMetric = null;

let metricRequest = 0;
let metricRange;
let metricRows = [];
let visibleMetricRows = 0;

const goalIds = {steps:'step-goal', calories:'calorie-goal', sleep:'sleep-goal'};
const temperatureReferenceF = 98.6;
const metricUnits = {steps:' steps',calories:' kcal',heart:' bpm',temperature:' °F',oxygen:'%'};
function isDailyMetric(key) { return key === 'steps' || key === 'calories'; }
function metricValue(key,value) {
    if (key === 'sleep') {
        const minutes = Math.round(value);
        return Math.floor(minutes/60) + ' h ' + minutes%60 + ' min';
    }
    return value.toLocaleString(undefined,{maximumFractionDigits:isDailyMetric(key) ? 0 : 1}) +
        (key === 'steps' ? '' : metricUnits[key]);
}
function metricDate(stamp, short=false, dateOnly=isDailyMetric(activeMetric)) {
    const options = {month:'short',day:'numeric'};
    if (!short) options.year = 'numeric';
    if (!dateOnly && (!short || metricPeriod.mode === 'day')) {
        options.hour = 'numeric'; options.minute = '2-digit';
        if (!short) options.second = '2-digit';
    }
    return new Date(stamp).toLocaleString(undefined,options);
}
function resetMetric() {
    metricRequest++;
    metricRows = [];
    visibleMetricRows = 0;
    for (const id of ['metric-latest','metric-caption','metric-plot','metric-readout','metric-status','metric-count','metric-rows'])
        byId(id).textContent = '';
    byId('metric-trend-title').textContent = 'Trend';
    byId('past-note').hidden = true;
    byId('past-access').hidden = true;
    byId('metric-access').hidden = true;
    byId('metric-more').hidden = true;
}
function loadMetric() {
    resetMetric();
    metricRange = updatePicker('metric-period-',metricPeriod,metricBounds());
    const {firstDay,lastDay} = metricRange;
    if (!nativeHealthActive || document.hidden) {
        byId('metric-status').textContent = 'Open Hue on your Galaxy to view Health Connect history.';
        return;
    }
    byId('metric-status').textContent = 'Reading Health Connect…';
    window.location.assign('https://journal.invalid/health-history/'+activeMetric+'/'+isoDay(firstDay)+'/'+isoDay(lastDay)+'/'+metricRequest);
}
window.hueHealthHistory = (request,status,batch) => {
    if (!activeMetric || request !== metricRequest) return;
    if (status === 'limited' || status === 'limited-unavailable') {
        byId('past-note').textContent = 'Health Connect may limit older readings for this period.';
        byId('past-note').hidden = false;
        byId('past-access').hidden = status !== 'limited';
        return;
    }
    if (status === 'rows') {
        for (const row of batch) {
            if (Number.isFinite(row[0]) && Number.isFinite(row[1])) metricRows.push(row);
        }
        return;
    }
    if (status !== 'ready' && status !== 'empty') {
        resetMetric();
        byId('metric-status').textContent = status === 'permission' ? 'Allow read access to see this history.'
            : status === 'unavailable' ? 'Health Connect is unavailable on this device.'
            : 'Could not read Health Connect. Return to the overview and try again.';
        byId('metric-access').hidden = status !== 'permission';
        return;
    }
    metricRows.sort((a,b) => a[0]-b[0]);
    byId('metric-status').textContent = metricRows.length ? '' : 'No readings in this period.';
    if (!metricRows.length) return;
    byId('metric-count').textContent = metricRows.length.toLocaleString() + (metricRows.length === 1 ? ' reading' : ' readings');
    drawMetricChart();
    appendMetricRows();
};
function appendMetricRows() {
    const end = Math.min(visibleMetricRows+30,metricRows.length);
    for (;visibleMetricRows<end;visibleMetricRows++) {
        const [when,value] = metricRows[metricRows.length-1-visibleMetricRows];
        const row = node('div','','row');
        row.append(node('time',metricDate(when)),node('strong',metricValue(activeMetric,value)));
        byId('metric-rows').append(row);
    }
    byId('metric-more').hidden = end === metricRows.length;
}
byId('metric-more').addEventListener('click',appendMetricRows);
function drawMetricChart() {
    const plot = byId('metric-plot');
    plot.textContent = '';
    const target = targets[activeMetric];
    const width = Math.max(240,plot.clientWidth), right=width-10, bottom=105;
    let series = metricRows;
    const temperature = activeMetric === 'temperature';
    const dailySleep = activeMetric === 'sleep';
    const dailyBars = dailySleep || isDailyMetric(activeMetric);
    const grouped = activeMetric === 'oxygen' && series.length > 1000;
    const sessionsByDay = new Map();
    if (dailySleep) {
        for (const row of metricRows) {
            const day = new Date(row[0]).setHours(0,0,0,0);
            if (!sessionsByDay.has(day)) sessionsByDay.set(day,[]);
            sessionsByDay.get(day).push(row);
        }
        series = Array.from(sessionsByDay,([day,rows])=>[day,rows.reduce((total,row)=>total+row[1],0)]);
    } else if (grouped) {
        const buckets = new Map();
        for (const [when,value] of metricRows) {
            const stamp = new Date(when);
            if (metricPeriod.mode === 'day') stamp.setMinutes(0,0,0);
            else stamp.setHours(0,0,0,0);
            const key = stamp.getTime(), bucket = buckets.get(key) || [0,0];
            bucket[0] += value; bucket[1]++;
            buckets.set(key,bucket);
        }
        series = Array.from(buckets,([time,[sum,n]])=>[time,sum/n]);
    }
    const chartDateOnly = dailySleep || isDailyMetric(activeMetric);
    const latest = dailySleep ? series[series.length-1] : metricRows[metricRows.length-1];
    byId('metric-latest').textContent = metricValue(activeMetric,latest[1]);
    byId('metric-caption').textContent = metricDate(latest[0],false,chartDateOnly);
    byId('metric-trend-title').textContent = dailySleep ? 'Daily sleep totals' : grouped ? (metricPeriod.mode === 'day' ? 'Hourly average' : 'Daily average')
        : activeMetric === 'heart' ? 'Recorded heart rate' : isDailyMetric(activeMetric) ? 'Daily totals' : 'Trend';
    const first=series[0][0],last=series[series.length-1][0];
    let min = temperature ? temperatureReferenceF : Infinity;
    let max = temperature ? temperatureReferenceF : -Infinity;
    for (const [,value] of series) {
        min = Math.min(min,value);
        max = Math.max(max,value);
    }
    const pad=Math.max(activeMetric==='oxygen'||temperature ? 0.1 : 1,(max-min)*0.08);
    const low = dailyBars ? 0 : temperature ? min-pad : Math.max(0,min-pad);
    const high = dailySleep ? Math.max(target+60,Math.ceil(max/60)*60)
        : target ? Math.max(target,Math.ceil(max/(target/10))*(target/10)) : max+pad;
    const targetValue = dailySleep && target % 60 === 0 ? (target/60)+' h' :
        target ? metricValue(activeMetric,target) : '';
    const targetLabel = targetValue ? targetValue+' target' : '';
    const left = Math.max(54,targetLabel.length*5.5+6);
    const chartLabel = dailySleep ? 'Sleep duration by day, stacked by session'
        : byId('page-title').textContent + (target ? ' by day, '+targetLabel : ' trend');
    const temperatureLabel = metricValue('temperature',temperatureReferenceF);
    const referenceY = bottom-(temperatureReferenceF-low)/(high-low)*(bottom-12);
    const svg=svgNode('svg',{viewBox:'0 0 '+width+' 145',role:'slider',tabindex:0,'aria-label':temperature ? chartLabel+', reference '+temperatureLabel : chartLabel,'aria-valuemin':1});
    function tick(x,y,text,anchor) {
        svg.append(svgNode('text',{x,y,'text-anchor':anchor,fill:'currentColor','font-size':10},text));
    }
    const axisTicks = dailyBars ? [[low,bottom]] : [[low,bottom],[high,12]];
    for (const [value,y] of axisTicks) {
        svg.append(svgNode('line',{x1:left,x2:right,y1:y,y2:y,stroke:'var(--grid)','stroke-dasharray':'2 4'}));
        if (!temperature || Math.abs(y-referenceY)>=12) {
            tick(left-5,y+3,activeMetric==='sleep'?metricValue('sleep',value):Number(value.toFixed(1)).toLocaleString(),'end');
        }
    }
    let points;
    if (dailyBars) {
        const {firstDay,lastDay} = metricRange;
        const slot = (right-left)/(lastDay-firstDay+1);
        const barWidth = Math.min(48,slot*0.82);
        const scale = (bottom-12)/high;
        points = series.map((row,index) => {
            const [day,total] = row;
            const date = new Date(day);
            const ordinal = Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/dayMs;
            const x = left+(ordinal-firstDay+0.5)*slot;
            const bar = svgNode('g',{'class':'daily-bar '+activeMetric+'-day'});
            svg.append(bar);
            let sum = 0;
            let segments = dailySleep ? sessionsByDay.get(day) : [row];
            if (!dailySleep && total > target) {
                segments = [[day,target],[day,total-target]];
            }
            for (const [when,value] of segments) {
                sum += value;
                const rect = svgNode('rect',{x:x-barWidth/2,y:bottom-sum*scale,width:barWidth,height:value*scale,'data-day-index':index});
                rect.append(svgNode('title',{},metricDate(when)+' · '+metricValue(activeMetric,dailySleep ? value : total)));
                bar.append(rect);
            }
            return {x,y:bottom-total*scale};
        });
        const targetY = bottom-target*scale;
        const guide = svgNode('line',{x1:left,x2:right,y1:targetY,y2:targetY,stroke:'var(--muted)','stroke-dasharray':'2 4','pointer-events':'none'});
        guide.append(svgNode('title',{},targetLabel));
        svg.append(guide);
        tick(left-5,targetY+3,targetLabel,'end');
        const shortDate = day => dateLabel(isoDay(day),{month:'short',day:'numeric'});
        if (firstDay===lastDay) tick((left+right)/2,134,shortDate(firstDay),'middle');
        else {
            tick(left,134,shortDate(firstDay),'start');
            tick(right,134,shortDate(lastDay),'end');
        }
    } else {
        points=series.map(([time,value])=>({
            x:last===first?(left+right)/2:left+(time-first)/(last-first)*(right-left),
            y:bottom-(value-low)/(high-low)*(bottom-12)
        }));
        // Share the endpoint between segments so long traces stay continuous without one oversized SVG attribute.
        const segmentLength = 8192;
        for (let start = 0; start < points.length; start += segmentLength) {
            const segment = points.slice(Math.max(0,start-1),start+segmentLength);
            const coordinates = segment.map(p=>p.x.toFixed(2)+','+p.y.toFixed(2)).join(' ');
            svg.append(svgNode('polyline',{points:coordinates,stroke:'var(--line)','stroke-width':2,fill:'none'}));
        }
        if (points.length<=40) for (const p of points) svg.append(svgNode('circle',{cx:p.x,cy:p.y,r:2,fill:'var(--line)'}));
        tick(points[0].x,134,metricDate(first,true,chartDateOnly),first===last?'middle':'start');
        if (last!==first) tick(right,134,metricDate(last,true,chartDateOnly),'end');
    }
    if (temperature) {
        const guide = svgNode('line',{x1:left,x2:right,y1:referenceY,y2:referenceY,stroke:'var(--muted)','stroke-dasharray':'2 4','pointer-events':'none'});
        guide.append(svgNode('title',{},temperatureLabel+' reference'));
        svg.append(guide);
        tick(left-5,referenceY+3,temperatureLabel,'end');
    }
    plot.append(svg);
    bindPointSelection(svg,points,byId('metric-readout'),i=>metricDate(series[i][0],false,chartDateOnly)+' · '+metricValue(activeMetric,series[i][1]),-1,()=>{},
        dailyBars ? 'Tap a bar or slide to see the daily total.' : undefined);
}

function renderOverview(keys) {
    const latest = keys[keys.length - 1];
    const weightValue = byId('tile-weight');
    weightValue.classList.toggle('tile-value',!!latest);
    const difference = latest ? rounded(rounded(reading(latest)) - targets.weight) : null;
    const atGoal = latest != null && difference <= 0;
    const goal = byId('weight-goal');
    goal.classList.toggle('goal-met',atGoal);
    goal.textContent = !latest ? '' : difference === 0 ? 'Goal met' :
        numberLabel(Math.abs(difference)) + ' lb ' + (atGoal ? 'below target' : 'above target');
    weightValue.textContent = latest ? numberLabel(reading(latest)) + ' lb' : 'Log a weigh-in';
    const spark = byId('tile-spark');
    spark.textContent = '';
    const recent = keys.slice(-30);
    if (recent.length < 2) return;
    const values = recent.map(reading);
    const low = Math.min(...values), high = Math.max(...values);
    const first = stamp(recent[0]), span = stamp(latest) - first;
    const points = recent.map((key,i) => {
        const x = span ? 2 + 124 * (stamp(key) - first) / span : 64;
        const y = high === low ? 20 : 36 - 32 * (values[i] - low) / (high - low);
        return x.toFixed(1) + ',' + y.toFixed(1);
    });
    spark.append(svgNode('polyline',{points:points.join(' '),fill:'none',stroke:'currentColor','stroke-width':2,'stroke-linejoin':'round'}));
}
function showPage(moveFocus) {
    const view = history.state && history.state.hueView;
    const journal = view === 'weight';
    const managing = view === 'manage';
    const wasManaging = !byId('manage').hidden;
    const previous = activeMetric;
    activeMetric = healthKeys.includes(view) ? view : null;
    Object.assign(metricPeriod,{mode:'month',anchor:null,offset:0});
    resetMetric();
    byId('metric-detail').hidden = !activeMetric;
    const detailOpen = journal || managing || !!activeMetric;
    byId('manage').hidden = !managing;
    if (managing) {
        for (const key of ['weight','steps','calories']) byId('target-'+key).value = targets[key];
        byId('target-hours').value = Math.floor(targets.sleep/60);
        byId('target-minutes').value = targets.sleep%60;
        byId('target-error').textContent = '';
    }
    byId('page-title').textContent = managing ? 'Manage' : journal ? 'Weight journal' : activeMetric ? byId('open-'+activeMetric).textContent : 'Health overview';
    byId('overview').hidden = detailOpen;
    byId('last-updated').hidden = detailOpen || !byId('refresh-time').textContent;
    byId('weight-journal').hidden = !journal;
    byId('back-home').hidden = !detailOpen;
    syncHealthOverview();
    render();
    if (moveFocus) {
        window.scrollTo(0,0);
        byId(detailOpen ? 'page-title' : 'open-'+(wasManaging ? 'manage' : previous || 'weight')).focus({preventScroll:true});
    }
}
for (const view of ['weight','manage',...healthKeys]) {
    byId('open-'+view).addEventListener('click',() => {
        history.pushState({hueView:view},'');
        showPage(true);
    });
}
byId('back-home').addEventListener('click',() => history.back());
window.addEventListener('popstate',() => showPage(true));
function render() {
    const keys = sortedKeys();
    renderOverview(keys);
    if (byId('weight-journal').hidden) return;
    const {firstDay,lastDay} = updatePicker('period-',weightPeriod,weightBounds(keys));
    const shown = keysInPeriod(keys,firstDay,lastDay);
    byId('suffix').textContent = displayUnit;
    renderChart(keys,shown,firstDay,lastDay);
    renderHistory(shown,firstDay,lastDay);
}
byId('form').addEventListener('submit', event => {
    event.preventDefault();
    if (!storageReady) return;
    const value = parsePounds(weight.value);
    const key = date.value;
    if (!isValidDay(key) || key > localDay()) { report('Choose today or an earlier date.', true); return; }
    if (value === null) {
        report('Enter a positive weight up to 4,409.24 lb, with up to two decimal places.',true); return;
    }
    const updated = editing !== null;
    const time = clockInput.value ? garminTime(clockInput.value) : '';
    if (time === null) { report('Enter a valid time.',true); return; }
    const id = updated ? editing : 'manual/' + Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    const old = entries[id];
    const sameValue = updated && old && value === rounded(reading(id));
    const item = {date:key,time,value:sameValue ? old.value : value,unit:sameValue ? old.unit : displayUnit};
    try { persist({...loadRecords(),[id]:item}); }
    catch (error) { report('Could not save this weigh-in. Check available storage and try again.',true); return; }
    weight.blur();
    selectEntry(null); render();
    report((updated?'Updated':'Saved') + ' ' + numberLabel(value) + ' ' + displayUnit + ' for ' + dateLabel(key) + '.');
});
byId('target-form').addEventListener('submit',event => {
    event.preventDefault();
    const input = byId('target-weight');
    const target = parsePounds(input.value);
    const error = byId('target-error');
    if (target === null) {
        error.textContent = 'Enter a positive weight up to 4,409.24 lb, with up to two decimal places.';
        input.focus();
        return;
    }
    const next = {weight:target};
    for (const key of ['steps','calories']) {
        const field = byId('target-'+key);
        if (!Number.isSafeInteger(field.valueAsNumber) || field.valueAsNumber < 1) {
            error.textContent = 'Enter a positive whole number.';
            field.focus();
            return;
        }
        next[key] = field.valueAsNumber;
    }
    next.sleep = byId('target-hours').valueAsNumber*60 + byId('target-minutes').valueAsNumber;
    if (next.sleep < 1 || next.sleep > 1440) {
        error.textContent = 'Enter a sleep target between 1 minute and 24 hours.';
        byId('target-hours').focus();
        return;
    }
    try { localStorage.setItem(targetsKey,JSON.stringify(next)); }
    catch {
        error.textContent = 'Could not save the targets. Check available storage and try again.';
        return;
    }
    targets = next;
    for (const [key,value] of latestGoalReadings) showTileGoal(key,value);
    history.back();
});
byId('cancel').addEventListener('click',() => { selectEntry(null); report(''); });
byId('more').addEventListener('click', () => { visibleCount += 25; render(); });
bindPicker('period-',weightPeriod,weightBounds,refreshPeriod);
bindPicker('metric-period-',metricPeriod,metricBounds,loadMetric);
window.addEventListener('resize',() => {
    if (activeMetric && visibleMetricRows) drawMetricChart();
    if (byId('weight-journal').hidden) return;
    const keys = sortedKeys();
    const {firstDay,lastDay} = updatePicker('period-',weightPeriod,weightBounds(keys));
    renderChart(keys,keysInPeriod(keys,firstDay,lastDay),firstDay,lastDay);
});
function refreshDay() { date.max = localDay(); }
document.addEventListener('visibilitychange', () => { syncHealthOverview(); if (!document.hidden) { refreshDay(); render(); } });
refreshDay(); selectEntry(null); showPage(false);
