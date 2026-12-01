'use strict';
/**
 * Exterior lights - the light-show sequencer from ambient_config, outside lights only, with every selected light
 * triggered at the same time. Offroad and private property only.
 *
 * Nothing of the interior or ambient lighting is here. The lamps are the car's own light functions, switched by the
 * body controller for a set time each (sequencer.js), so a lamp can never stay lit after the app stops.
 *
 * One page:
 *   Lights      a toggle for each outside light function: high beam, cornering L / R, front fog, indicators L / R,
 *               parking L / R, brake, reverse, rear fog, brake flash. All / None.
 *   Sequencer   All together (every selected light in one volley per beat: lit together, dark together),
 *               Hold on (all lit together and kept lit), In turn (the original one-by-one sequence);
 *               flash length, speed, Start / Stop, the flasher-lever start, and the checks that let it run.
 *
 * Like ambient_config's strobe it may run while driving, but only with "Allow while driving" on in the settings,
 * and only up to the speed limit chosen there. It needs Offroad mode on and someone in the car. With a light of the
 * headlight units selected (high beam, cornering) a run lasts at most 30 s and then rests; without one there is no
 * time limit and no rest. Stop, three lever pulls, a check failing, or the car locked and left stops it and hands
 * every lamp back to the car.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Diag } = require('./kit/diag');
const Car = require('./kit/car');
const Parked = require('./kit/parked');
const { Sequencer, ORDER, NAMES, FLASH_MS, IND, IND_EVERY_MS, IND_EVERY_DEFAULT } = require('./sequencer');
const Gate = require('./gate');
const { LeverControl } = require('./levercontrol');

const W = 1600, H = 520;
const PATTERNS = [['together', 'All together'], ['hold', 'Hold on'], ['turn', 'In turn']];
const RATES = [['fast', 'Fast'], ['normal', 'Normal'], ['slow', 'Slow']];
const OK_GREEN = '#2fd27a';

const pick = (settings, key, vals, def) => { const v = String(settings.get(key) || def); return vals.indexOf(v) >= 0 ? v : def; };

/** The lights selected: a comma list in the settings, every light until something is chosen. */
function selection(settings) {
    const v = settings.get('lights');
    return typeof v === 'string' ? v.split(',').filter((k) => ORDER.indexOf(k) >= 0) : ORDER.slice();
}

/** What Start (and the lever) runs: the page as it is set. */
function options(settings) {
    return {
        lights: selection(settings),
        pattern: pick(settings, 'pattern', PATTERNS.map((p) => p[0]), 'together'),
        flashMs: +pick(settings, 'flashMs', FLASH_MS.map(String), '150'),
        rate: pick(settings, 'rate', RATES.map((r) => r[0]), 'normal'),
        // the turn signals' own pace: at most one command this often (sequencer.js IND_EVERY_MS)
        indEveryMs: +pick(settings, 'indEvery', IND_EVERY_MS.map(String), String(IND_EVERY_DEFAULT)),
    };
}

mgu.run({
    async start(ctx) {
        const { ui, settings, signals, log } = ctx;

        const diag = await new Diag(signals, log).init();
        diag.quiet = true; diag.busyLog = false;
        const parked = Parked.watch(ctx, log);

        // someone in the car: the car's own state (either copy of it); parked and left (1-3) is nobody
        let away = false;
        const conditionFrom = (v) => {
            const n = Car.conditionOf(v && v.statusConditionVehicle);
            if (n !== undefined) return n;
            const p = v && v.controlBasePartialNetworks;
            if (p === 0 || p === 'KEINE_KOMMUNIKATION') return 1;
            return Car.conditionOf(typeof p === 'string' ? p.replace(/^KOM_/, '') : p);
        };
        const onCondition = (v) => { const n = conditionFrom(v); if (n !== undefined) away = n <= 3; };
        signals.watch('de.bmw.infrastructure.VehicleCondition', '1', { VehicleCondition: onCondition, vehicleConditionNoCrc: onCondition }, log)
            .catch((e) => log.warn('vehicle state: ' + (e && e.message || e)));

        const checks = () => Gate.checks({
            offroad: settings.get('offroad') === true, away, moving: parked.moving(), speedKmh: parked.speed(),
            whileDriving: settings.get('whileDriving') === true, maxKmh: +settings.get('maxSpeed') || 0,
        });
        const seq = new Sequencer({ diag, log, allowed: () => Gate.why(checks()) });

        // A trace of the turn signals, to see what the body controller makes of a command: each turn-signal command
        // sent, beside the car's own reports (Light.Indicators: on / off and its blink rate, NORMAL or DEFEKT
        // (hyperflash); Light.StatusFunctionsIndicators: which function drives them). Kept only while a run is on
        // and 3 s after (never the driver's own use of them), the last TRACE_MAX events, in data/indicator_trace.json.
        const TRACE_MAX = 600;
        const trace = [], traceFile = ctx.dataDir ? path.join(ctx.dataDir, 'indicator_trace.json') : null;
        let lastCmd = 0, traceDirty = false;
        const tracing = () => !!seq.running || Date.now() - lastCmd < 3000;
        const note = (e) => {
            if (!tracing()) return;
            trace.push(e);
            if (trace.length > TRACE_MAX) trace.splice(0, trace.length - TRACE_MAX);
            traceDirty = true;
        };
        seq.onSend = (name, ticks, at, verdict) => {
            lastCmd = Date.now();
            if (IND.indexOf(name) >= 0) note({ t: at, ev: 'cmd', fn: name, ms: ticks * 10, verdict });
        };
        signals.watch('de.bmw.body.Light', '1', {
            Indicators: (v) => note({ t: Date.now(), ev: 'car', dir: v && v.statusIndicateDirection, rate: v && v.frequencyIndicateDirection,
                type: v && v.statusIndicateDirectionType }),
            StatusFunctionsIndicators: (v) => note({ t: Date.now(), ev: 'fn', active: v && v.activeFunctionIndicateDirection,
                control: v && v.controlIndicateDirection }),
        }, log).catch((e) => log.warn('turn-signal trace: ' + (e && e.message || e)));
        setInterval(() => {
            if (!traceDirty || !traceFile) return;
            traceDirty = false;
            try { fs.writeFileSync(traceFile, JSON.stringify(trace)); } catch (e) { log.warn('turn-signal trace: ' + e); }
        }, 5000);

        let finding = null;
        const find = () => {
            if (finding || seq.kind || settings.get('offroad') !== true) return;
            finding = seq.find().catch((e) => log.warn('sequencer: ' + e)).then(() => { finding = null; });
        };
        find();

        // the flasher lever (levercontrol.js): three quick pulls start the page as set, three more stop any run,
        // however it was started. The signal is read 10 times a second (a quick pull is shorter than a slower read).
        const leverCtl = new LeverControl({
            seq, log, enabled: () => settings.get('lever') === true, blocked: () => Gate.why(checks()), options: () => options(settings),
        });
        let leverWatch = null;
        const watchLever = () => {
            if (leverWatch || settings.get('lever') !== true) return;
            leverWatch = Promise.resolve(signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
                statusLightStatus: (v) => { leverCtl.signal(v, Date.now()); },
            }, log, { pollMs: 100 })).catch((e) => { leverWatch = null; log.warn('flasher lever: ' + (e && e.message || e)); });
        };
        watchLever();

        settings.onChange((key) => {
            if (key === 'offroad') { if (settings.get('offroad') === true) find(); else seq.stop(); }
            if (key === 'whileDriving' || key === 'maxSpeed') { /* the gate reads them before every beat */ }
            if (key === 'lever') watchLever();
        });

        /* ---------------- the page ---------------- */

        const redraw = () => render();

        function toggleLight(k) {
            const sel = selection(settings);
            const i = sel.indexOf(k);
            if (i >= 0) sel.splice(i, 1); else sel.push(k);
            settings.set('lights', ORDER.filter((x) => sel.indexOf(x) >= 0).join(','));
            return redraw();
        }

        function drawLights(cv, t) {
            G.panel(cv, t, 24, 44, 736, 468, 'Lights');
            const sel = selection(settings), busy = !!seq.running;
            cv.text('Tap to choose which lights take part. Turn signals keep their own pace (settings).', 44, 106, 18, t.dim);
            ORDER.forEach((k, i) => {
                const x = 44 + (i % 3) * 232, y = 122 + Math.floor(i / 3) * 60;
                const label = NAMES[k] + (seq.unsupported[k] ? ' (n/a)' : '');
                G.button(cv, t, x, y, 220, 48, label, () => toggleLight(k),
                    { primary: sel.indexOf(k) >= 0 && !seq.unsupported[k], key: 'light-' + k, busy });
            });
            G.button(cv, t, 44, 372, 160, 44, 'All', () => { settings.set('lights', ORDER.join(',')); return redraw(); }, { key: 'lights-all', busy });
            G.button(cv, t, 216, 372, 160, 44, 'None', () => { settings.set('lights', ''); return redraw(); }, { key: 'lights-none', busy });
            // which lights bring the time limit and the rest (sequencer.js HEADLIGHT)
            cv.text('High beam, cornering L / R:', 396, 388, 16, t.dim);
            cv.text('30 s a press, then a rest.', 396, 408, 16, t.dim);
            cv.text('All other lights: no time limit.', 396, 428, 16, t.dim);
            // the last beat, as measured: how close to "at the same time" this car's transport lets it be
            const v = seq.lastVolley;
            if (v) {
                const how = v.n === 1 ? '1 light' : v.n + ' lights';
                const spread = v.spreadMs === null ? 'no answer' : 'all lit within ' + v.spreadMs + ' ms';
                cv.text('Last beat: ' + how + ', ' + v.answered + ' answered, ' + spread, 44, 462, 18, t.text);
                cv.text(v.busy ? 'The head unit passed them one at a time (' + v.tries + ' sends): they still go dark together.'
                    : 'Sent all at once (' + v.tries + ' sends).', 44, 488, 18, t.dim);
            } else {
                cv.text('Every selected light is sent at the same time each beat,', 44, 462, 18, t.dim);
                cv.text('and they all go dark on the same tick.', 44, 488, 18, t.dim);
            }
        }

        function drawSequencer(cv, t) {
            G.panel(cv, t, 776, 44, 800, 468, 'Sequencer');
            const kindText = settings.get('offroad') !== true ? 'Switch Offroad mode on in the settings first.'
                : seq.kind ? 'Lamps: body controller light functions'
                : finding ? 'Looking for the body controller\'s light functions...' : 'No light functions found on the body controller.';
            cv.text(kindText, 796, 106, 18, t.dim);
            checks().forEach(([label, ok], i) => {
                const y = 136 + i * 26;
                cv.arc(804, y - 6, 0, 7, 0, 360, ok ? OK_GREEN : t.crit);
                cv.text(label, 822, y, 19, ok ? t.text : t.dim);
            });
            cv.text('Offroad and private property only. Never on public roads.', 796, 254, 19, t.warn, { font: 'bold' });
            const o = options(settings), busy = !!seq.running;
            // the rest holds back only a selection with headlight-unit lights in it
            const limitedSel = seq.limited(o.lights);
            const rest = seq.running || !limitedSel ? null : seq.resting();
            const note = rest ? 'Resting: ' + rest : seq.note;
            if (note) cv.text(note, 796, 282, 18, seq.noteType === 'warn' && !rest ? t.warn : t.dim);

            cv.text('Pattern', 796, 306, 18, t.dim);
            PATTERNS.forEach(([k, n], i) => {
                G.button(cv, t, 796 + i * 172, 316, 162, 48, n, () => { settings.set('pattern', k); return redraw(); },
                    { primary: o.pattern === k, key: 'pat-' + k, busy });
            });
            cv.text('Flash length', 1336, 306, 18, t.dim);
            const nextFlash = FLASH_MS[(FLASH_MS.indexOf(o.flashMs) + 1) % FLASH_MS.length];
            G.button(cv, t, 1336, 316, 220, 48, o.flashMs + ' ms', () => { settings.set('flashMs', String(nextFlash)); return redraw(); },
                { key: 'flash', busy: busy || o.pattern === 'hold' });

            cv.text('Speed', 796, 384, 18, t.dim);
            RATES.forEach(([k, n], i) => {
                G.button(cv, t, 796 + i * 112, 394, 104, 48, n, () => { settings.set('rate', k); return redraw(); },
                    { primary: o.rate === k, key: 'rate-' + k, busy: busy || o.pattern === 'hold' });
            });
            const lv = settings.get('lever') === true;
            G.button(cv, t, 1136, 394, 190, 48, lv ? 'Lever: On' : 'Lever: Off', () => { settings.set('lever', !lv); return redraw(); },
                { primary: lv, key: 'lever' });

            const on = !!seq.running;
            const blocked = !seq.kind || !!Gate.why(checks()) || !seq.usable(o.lights).length || !!rest;
            G.button(cv, t, 1336, 394, 220, 108, on ? 'Stop' : 'Start', () => {
                if (on) seq.stop(); else seq.start(options(settings));
                return redraw();
            }, { primary: true, color: on ? t.crit : undefined, key: 'go', confirm: !on, busy: !on && blocked });
            const sel = seq.usable(o.lights).length;
            cv.text(sel + (sel === 1 ? ' light selected' : ' lights selected') + ' · '
                + (limitedSel ? 'headlights: at most 30 s, then a rest' : 'no time limit'), 796, 474, 18, t.dim);
            // the lever stops any run without the high beam; with it, our own flashes hide the pulls (levercontrol.js)
            if (lv) cv.text(seq.usable(o.lights).indexOf('high') >= 0
                ? 'Lever: three quick pulls start it. With the high beam in it, stop it here.'
                : 'Lever: three quick pulls start it, three more stop it.', 796, 500, 16, t.dim);
        }

        let rendering = false;
        async function render() {
            if (rendering) return;
            rendering = true;
            try {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg);
                drawLights(cv, t);
                drawSequencer(cv, t);
                G.frame(cv, t, ['Exterior lights'], 0, []);
                await ui.image('MAIN_GFX', cv);
            } finally { rendering = false; }
        }

        ctx.onTab(() => redraw());
        // the checks follow the car (speed, someone in it) and the sequencer's notes change mid-run, so the page is
        // drawn a few times a second while it is on screen (the loop only ticks then)
        ctx.loop('MAIN', 4, () => render());
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));
    },
});
