// צלילי ההתראות של אתרי הרשת (push-client.js טוען רק כשצריך). מחושבים ב-WebAudio, בלי קבצים.
// הצליל נשמע כשהאפליקציה פתוחה. כשהיא סגורה הטלפון משמיע את שלו: דפדפנים לא נותנים לאתר להחליף אותו.
// n: [תדר, התחלה, אורך, (תדר סיום)]. DEFAULT = ברירת המחדל לכולם (הרשימה והברירה: בחירת המשתמש, 2026-12-28); כל מה שב-ALL מופיע לבחירה בפרופיל.
(function () {
  'use strict';
  var DEFAULT = 'calm';
  var ALL = {
    bell:    { name: 'פעמון רך', v: 'bell', n: [[659, 0, 1.6]] },
    dingdong:{ name: 'דינג דונג', v: 'bell', n: [[784, 0, 1.1], [622, .28, 1.5]] },
    rise:    { name: 'שלוש עולות', v: 'wood', n: [[523, 0, .4], [659, .13, .4], [784, .26, .7]] },
    crystal: { name: 'קריסטל', v: 'glass', n: [[1319, 0, .8], [1760, .11, .9], [2093, .22, 1.2]] },
    drop:    { name: 'טיפת מים', v: 'soft', n: [[500, 0, .12, 1300], [620, .17, .14, 1600]] },
    kalimba: { name: 'קלימבה', v: 'pluck', n: [[587, 0, .6], [880, .15, .6], [740, .3, .6], [1175, .45, 1]] },
    calm:    { name: 'רגוע', v: 'soft', n: [[440, 0, .5], [659, .3, .9]] },
    wind:    { name: 'פעמוני רוח', v: 'glass', n: [[1175, 0, 1], [1568, .09, 1], [1397, .2, 1], [2093, .29, 1.1], [1760, .42, 1.4]] },
    shofar:  { name: 'שופר', v: 'horn', n: [[330, 0, .28, 345], [494, .26, .85, 505]] },
    fanfare: { name: 'חגיגי', v: 'horn', n: [[523, 0, .12], [523, .15, .12], [659, .3, .14], [784, .46, .6]] },
    bird:    { name: 'ציפור', v: 'soft', n: [[2300, 0, .09, 3100], [2600, .12, .09, 3300], [2300, .32, .09, 3100], [2700, .44, .13, 3500]] },
    knock:   { name: 'דפיקה בדלת', v: 'wood', n: [[210, 0, .16, 130], [210, .16, .16, 130], [230, .38, .2, 140]] }
  };
  var VOICES = { // [[כפולת תדר, עוצמה, חלק מהאורך]], צורת גל, זמן עלייה
    bell:  { p: [[1, .5, 1], [2, .22, .7], [2.76, .14, .45], [5.4, .06, .2]], w: 'sine', a: .004 },
    glass: { p: [[1, .4, 1], [3, .1, .4]], w: 'sine', a: .003 },
    wood:  { p: [[1, .7, 1], [3.9, .2, .18]], w: 'sine', a: .002 },
    pluck: { p: [[1, .45, 1], [2, .1, .4]], w: 'triangle', a: .003 },
    soft:  { p: [[1, .5, 1]], w: 'sine', a: .02 },
    horn:  { p: [[1, .28, 1], [2, .1, .9]], w: 'sawtooth', a: .04, hold: 1, cut: 1800 }
  };
  function play(ctx, id) {
    var s = ALL[id], v = VOICES[s.v], t0 = ctx.currentTime + .03, out = ctx.createGain(), end = 0;
    out.gain.value = .6;
    if (v.cut) { var f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = v.cut; f.connect(out); }
    out.connect(ctx.destination);
    s.n.forEach(function (n) {
      v.p.forEach(function (p) {
        var o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + n[1], len = n[2] * p[2], top = p[1];
        o.type = v.w;
        o.frequency.setValueAtTime(n[0] * p[0], t);
        if (n[3]) { o.frequency.exponentialRampToValueAtTime(n[3] * p[0], t + len); }
        g.gain.setValueAtTime(.0001, t);
        g.gain.exponentialRampToValueAtTime(top, t + v.a);
        if (v.hold) { g.gain.setValueAtTime(top, t + len * .7); }
        g.gain.exponentialRampToValueAtTime(.0001, t + len);
        o.connect(g); g.connect(f || out); o.start(t); o.stop(t + len + .02);
      });
      end = Math.max(end, n[1] + n[2]);
    });
    return end;
  }
  window.gfSounds = { all: ALL, def: DEFAULT, play: play };
})();
