'use strict';
/*
 * From ambient_config 2.8.7's seqview.js (cauliflowermossgrape/idrive7-apps @ 3ec7749, MIT; from Exterior Lights by
 * Paget96, PR #254). Changed here: the Stealth tab is left out (lamps.js Stealth cannot hold a G20's FLM02 headlights
 * dark), and the status line and warning follow this app's rules (offroad checks, time limit only with headlight
 * lights) instead of "parked, 30 s". See NOTICE.
 */
/**
 * seqview.js - the Sequencer tab, drawn from the state main.js hands over: six sequences, the beat grid (tap a cell
 * to switch a light in that beat), the car from above playing it, Play / Stop, the beat length and the effects.
 *
 *   drawSequencer(cv, t, s)   carView(cv, t, x, y, w, h, lit, o)
 */
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { LIGHTS, BEATS } = require('./presets');

const GO = '#2fd27a', AMBER = '#ffb020', RED = '#ff3b3b', WHITE = '#f4f6ff';
const COLOR = { high: WHITE, cornL: WHITE, cornR: WHITE, fog: '#fff4c8', indL: AMBER, indR: AMBER, parkL: '#dfe8ff', parkR: '#dfe8ff',
    brake: RED, reverse: WHITE, rearFog: '#ff6060' };

/* The car from above, front up; lit = Set of light functions on; o.front: false draws the headlights dark (Stealth). */
function carView(cv, t, x, y, w, h, lit, o) {
    o = o || {};
    const cw = Math.min(w * 0.62, h * 0.46), ch = h - 40, cx = x + w / 2, top = y + 20, l = cx - cw / 2, r = cx + cw / 2, bot = top + ch;
    cv.roundRect(l, top, cw, ch, cw * 0.28, withAlpha('#ffffff', 0.06));
    cv.strokeRoundRect(l, top, cw, ch, cw * 0.28, 2, withAlpha('#ffffff', 0.35));
    cv.roundRect(l + cw * 0.14, top + ch * 0.24, cw * 0.72, ch * 0.2, 14, withAlpha('#9ab8ff', 0.12));   // windscreen
    cv.roundRect(l + cw * 0.16, top + ch * 0.48, cw * 0.68, ch * 0.24, 10, withAlpha('#ffffff', 0.04));  // roof
    cv.roundRect(l + cw * 0.18, top + ch * 0.76, cw * 0.64, ch * 0.1, 10, withAlpha('#9ab8ff', 0.1));    // rear window
    const lamp = (fn, lx, ly, lw, lh, glow) => {
        const on = lit.has(fn) && !(o.front === false && glow === 'front'), c = COLOR[fn];
        if (on) {
            cv.roundRect(lx - 8, ly - 8, lw + 16, lh + 16, 10, withAlpha(c, 0.22));
            if (glow === 'front' || glow === 'rear') {
                const dy = glow === 'front' ? -1 : 1, by = glow === 'front' ? ly - 4 : ly + lh + 4;
                cv.fill([[lx + lw / 2, by], [lx + lw / 2 - 20, by + dy * 30], [lx + lw / 2 + 20, by + dy * 30]], withAlpha(c, 0.12));
            }
        }
        cv.roundRect(lx, ly, lw, lh, 5, on ? c : withAlpha('#ffffff', 0.14));
    };
    const fw = cw * 0.2, fy = top + 14;
    // front: headlight (high beam inner, parking ring outer), cornering at the corner, indicator, fog low on the bumper
    lamp('parkL', l + cw * 0.08, fy, fw, 12, 'front'); lamp('parkR', r - cw * 0.08 - fw, fy, fw, 12, 'front');
    lamp('high', l + cw * 0.3, fy + 2, fw * 0.6, 12, 'front'); lamp('high', r - cw * 0.3 - fw * 0.6, fy + 2, fw * 0.6, 12, 'front');
    lamp('cornL', l + 4, fy + 22, 14, 22, 'front'); lamp('cornR', r - 18, fy + 22, 14, 22, 'front');
    lamp('indL', l + cw * 0.1, fy + 24, fw * 0.7, 8); lamp('indR', r - cw * 0.1 - fw * 0.7, fy + 24, fw * 0.7, 8);
    lamp('fog', l + cw * 0.22, top - 6, cw * 0.14, 8, 'front'); lamp('fog', r - cw * 0.22 - cw * 0.14, top - 6, cw * 0.14, 8, 'front');
    // rear: brake / tail outer, indicators, reverse, rear fog
    const ry = bot - 26;
    lamp('brake', l + cw * 0.06, ry, fw, 14, 'rear'); lamp('brake', r - cw * 0.06 - fw, ry, fw, 14, 'rear');
    lamp('indL', l + cw * 0.06, ry - 14, fw * 0.6, 8); lamp('indR', r - cw * 0.06 - fw * 0.6, ry - 14, fw * 0.6, 8);
    lamp('reverse', cx - cw * 0.18, bot - 8, cw * 0.1, 8, 'rear'); lamp('rearFog', cx + cw * 0.08, bot - 8, cw * 0.1, 8, 'rear');
    cv.text('Front', cx, top - 14, 14, t.dim, { align: 'center', font: 'bold', spacing: 0.3 });
    if (o.front === false) cv.text('Headlights dark', cx, top + ch * 0.53, 16, GO, { align: 'center', font: 'bold', spacing: 0.3 });
}

/*
 * s: { presets, slot, preset, beat (null when not playing), playing, lit (Set), blocked (why Play can't start, or
 * null), note, noteType, hint (the run's rules, shown when nothing else is), effectName (the slot's effect, or none),
 * pick(i), toggle(beat, fn), effect() (the next effect into the slot), play(), stop(), beatLen() }
 */
function drawSequencer(cv, t, s) {
    const p = s.preset;
    G.panel(cv, t, 24, 44, 1112, 468, 'Sequence: ' + p.name + ', ' + p.beatMs + ' ms a beat');
    s.presets.forEach((q, i) => {
        const x = 44 + i * 178, on = i === s.slot;
        cv.roundRect(x, 102, 168, 32, 8, on ? withAlpha(t.accent, 0.35) : withAlpha('#ffffff', 0.06));
        cv.text((i + 1) + ' ' + q.name, x + 84, 124, 16, on ? t.text : t.dim, { align: 'center', font: 'bold' });
        if (cv.target && cv.own) cv.target(x, 102, 168, 32, () => s.pick(i), 'seq-slot' + i, 8);
    });
    const gx = 220, gy = 146, cw = 52, rh = 27;
    LIGHTS.forEach((l, r) => {
        const y = gy + r * rh;
        cv.text(l[1], gx - 12, y + 19, 15, t.dim, { align: 'right' });
        for (let b = 0; b < BEATS; b++) {
            const x = gx + b * cw, on = p.beats[b].indexOf(l[0]) >= 0;
            cv.roundRect(x + 2, y + 3, cw - 4, rh - 6, 5, on ? COLOR[l[0]] : withAlpha('#ffffff', b % 4 === 0 ? 0.09 : 0.05));
            if (cv.target && cv.own) cv.target(x, y, cw, rh, () => s.toggle(b, l[0]), 'seq-cell' + r + '-' + b, 5);
        }
    });
    if (s.beat !== null && s.beat !== undefined) {
        cv.strokeRoundRect(gx + s.beat * cw, gy - 4, cw, LIGHTS.length * rh + 8, 6, 2, s.playing ? t.warn : withAlpha('#ffffff', 0.7));
    }
    for (let b = 0; b < BEATS; b += 4) cv.text(String(b + 1), gx + b * cw + cw / 2, gy + LIGHTS.length * rh + 22, 14, t.dim, { align: 'center' });
    cv.text('Tap a cell to switch that light in that beat. Saved by itself.', 44, 494, 17, t.dim);
    G.button(cv, t, 896, 462, 220, 44, s.effectName ? 'Effect: ' + s.effectName : 'Effect', s.effect, { key: 'seq-effect', busy: s.playing });
    G.panel(cv, t, 1152, 44, 424, 468, s.playing ? 'Playing on the car' : 'Preview');
    carView(cv, t, 1160, 100, 408, 290, s.lit, {});
    cv.text('Offroad and private property only.', 1172, 404, 16, t.warn, { font: 'bold' });
    G.button(cv, t, 1172, 414, 186, 50, s.playing ? 'Stop' : 'Play', s.playing ? s.stop : s.play,
        { primary: true, color: s.playing ? t.crit : null, confirm: !s.playing, busy: !s.playing && !!s.blocked, key: 'seq-play' });
    G.button(cv, t, 1370, 414, 186, 50, p.beatMs + ' ms', s.beatLen, { key: 'seq-beat' });
    const line = !s.playing && s.blocked ? s.blocked : s.note && /Sequence/.test(s.note) ? s.note : s.hint || '';
    cv.text(line, 1172, 494, 15, !s.playing && s.blocked ? t.crit : s.noteType === 'warn' ? t.warn : t.dim);
}

module.exports = { drawSequencer, carView };
