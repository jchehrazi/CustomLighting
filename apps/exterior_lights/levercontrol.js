'use strict';
/**
 * levercontrol.js - the flasher lever wired to the sequencer, while the Lever setting is on.
 *
 * Three quick pulls start the sequence as the page is set (when the offroad checks allow it). Three more stop it.
 * The stop works however the run was started (screen or lever), needs no checks, and works at any point in the
 * run, including past 30 s for a run with no time limit (one without headlight lights).
 *
 * One exception: the high beam. The app's own high-beam flashes show in the same signal as the lever, so they are
 * not counted as pulls (sequencer.ownHigh). A run with the high beam in it can therefore miss a stop pull that
 * lands during its own flashes, and in Hold with the high beam the beam never goes dark to show a pull at all; use
 * Stop on the screen there. A run without the high beam is never affected: its pulls are all the driver's.
 *
 *   const lc = new LeverControl({ seq, enabled: () => bool, blocked: () => why | null, options: () => o | start: () => run, log });
 *   lc.signal(statusLightStatus value, t ms) -> 'start' | 'stop' | null
 */
const { Lever, beamOf } = require('./lever');

class LeverControl {
    constructor(o) {
        this.seq = o.seq; this.log = o.log || { info() {} };
        this.enabled = o.enabled;      // () -> the Lever setting is on
        this.blocked = o.blocked;      // () -> why the sequence may not start now (the offroad checks), or null
        this.options = o.options;      // () -> what Start runs (the page as set), for seq.start
        this.startRun = o.start || null;   // or () -> starts the run itself (the Sequencer's sequence, or the page)
        this.lever = new Lever();
    }

    /** One reading of Vehicle2.statusLightStatus at t (ms): what three pulls did, if they completed a set. */
    signal(v, t) {
        if (!this.enabled()) return null;
        // our own high-beam flash, not the driver's lever (only ever during a run with the high beam in it)
        if (this.seq.ownHigh(t)) return null;
        if (!this.lever.beam(beamOf(v && v.statusMainBeam_headlightFlasher), t)) return null;
        this.lever.cool(t);
        if (this.seq.running) {
            this.log.info('sequencer: stopped with the flasher lever');
            this.seq.stop();
            return 'stop';
        }
        if (!this.seq.kind || this.blocked()) return null;
        this.log.info('sequencer: started with the flasher lever');
        if (this.startRun) this.startRun(); else this.seq.start(this.options());
        return 'start';
    }
}

module.exports = { LeverControl };
