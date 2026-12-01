'use strict';
/**
 * gate.js - when the outside lights may be driven. Offroad and private property only.
 *
 * Like ambient_config's strobe, it may run while driving, but only with "Allow while driving" switched on, and then
 * only up to the speed limit picked in the settings ("No limit" is one of the choices).
 *
 *   checks({ offroad, away, moving, speedKmh, whileDriving, maxKmh }) -> [[label, ok], ...]
 *   why(checks) -> null (may run) | the first check that says no, as text
 *
 * moving: kit/parked.js's moving(), over 3 km/h. When the speed signal goes quiet after driving, it still counts as
 * moving until a speed is read again.
 */
const MPH = 1.609344;

/** A speed limit's label: km/h as the setting stores it, shown in mph (a US car). */
const limitText = (kmh) => (!kmh ? 'no limit' : Math.round(kmh / MPH) + ' mph');

function checks(o) {
    const limit = +o.maxKmh || 0;
    return [
        ['Offroad mode switched on (settings)', o.offroad === true],
        ['Someone in the car', !o.away],
        ['Standing still, or Allow while driving on', !o.moving || o.whileDriving === true],
        ['Under the speed limit (' + limitText(limit) + ')',
            !o.moving || !limit || (typeof o.speedKmh === 'number' && o.speedKmh <= limit)],
    ];
}

const why = (list) => { const c = list.find((x) => !x[1]); return c ? c[0].toLowerCase() + ': no' : null; };

module.exports = { checks, why, limitText, MPH };
