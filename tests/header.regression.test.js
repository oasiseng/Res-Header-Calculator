'use strict';
/*
 * Regression tests for the header calculator (Review 09).
 *
 *   node --test tests/header.regression.test.js                              runs against header-calc.html (the file the README links)
 *   HEADER_HTML=/path/to/file.html node --test tests/header.regression.test.js   runs against another copy (e.g. the pre-fix file)
 *
 * No dependencies. Every test drives the page's own unmodified script through tests/helpers/page.js,
 * sets inputs the way the form would, and asserts on the result object and on what the page renders.
 * Expected values come from the independent calculations in this file (statics and NDS formulas written
 * out here, in pounds / inches / psi) and from anchor numbers computed separately in Python for Review 09.
 */
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./helpers/page.js');

const ROOT = path.join(__dirname, '..');
const HTML = process.env.HEADER_HTML || path.join(ROOT, 'header-calc.html');
const TWIN = path.join(ROOT, 'res-header-calculator.html.html');

/* ------------------------------------------------------------------ helpers */

const ORDER = ['grade', 'engWidth', 'plies', 'depth', 'spanFt', 'spanIn', 'ircLoadCase', 'buildingWidth', 'eaveOverhang',
  'ircSnow', 'ircFloorLL', 'tribWidth', 'ndsDL', 'ndsLL', 'ndsRoofLL', 'ndsSL', 'ndsAddl', 'ndsCd', 'ndsDeflLive',
  'ndsDeflTotal', 'shearReduction', 'jackStudsProvided'];

function apply(p, inp) {
  p.run('setMode')(inp.mode || 'irc');
  p.set('lumberType', inp.lumberType || 'sawn'); p.run('onLumberTypeChange()');
  if (inp.species) { p.set('species', inp.species); p.run('onSpeciesChange()'); }
  if (inp.engProduct) { p.set('engProduct', inp.engProduct); p.run('onEngProductChange()'); }
  for (const k of ORDER) if (inp[k] !== undefined) p.set(k, inp[k]);
}

function calc(inp, opts, page) {
  const p = page || loadPage(HTML, opts);
  apply(p, inp);
  p.run('calculate()');
  const data = p.run('lastCalcData');
  const html = p.el('results').innerHTML;
  const text = p.plain('results');
  const num = re => { const m = re.exec(text); return m ? parseFloat(m[1].replace(/,/g, '')) : NaN; };
  return {
    p, data, text,
    alerts: p.log.alerts,
    adequate: /status-pass/.test(html) && !/INADEQUATE/.test(html),
    inadequate: /status-fail/.test(html) && /INADEQUATE/.test(html),
    shownMaxReaction: num(/Max Reaction \(each end\)\s*([\d.,]+) lbs/),
    shownJackStuds: num(/Jack Studs \(each side\)\s*(\d+)/),
    shownProvidedBearing: num(/Provided Bearing\s*([\d.]+)"/),
    shownPct: label => num(new RegExp(label + '[^%]*?([\\d.]+)%'))
  };
}

/** Independent beam reference: lb, in, psi. One NDS 3.2.1 span from the largest combination. */
function reference(m, L, D, Lf, Lr, S) {
  const b = m.b * m.nPlies, d = m.d;
  const A = b * d, Sx = b * d * d / 6, I = b * d * d * d / 12;
  const combos = [['D only', D, 0, 0.9]];
  if (Lf > 0) combos.push(['D + L', D + Lf, Lf, 1.0]);
  if (Lr > 0) combos.push(['D + Lr', D + Lr, Lr, 1.15]);
  if (S > 0) combos.push(['D + S', D + S, S, 1.15]);
  if (Lf > 0 && Lr > 0) combos.push(['D + 0.75L + 0.75Lr', D + 0.75 * (Lf + Lr), 0.75 * (Lf + Lr), 1.15]);
  if (Lf > 0 && S > 0) combos.push(['D + 0.75L + 0.75S', D + 0.75 * (Lf + S), 0.75 * (Lf + S), 1.15]);
  const cap = m.Fc_perp * b;                                   // lb per inch of bearing
  const wMax = Math.max(...combos.map(c => c[1])) / 12;        // lb/in
  const Ld = L + Math.max(1.5, wMax * L / (2 * cap - wMax));   // NDS 3.2.1, closed form
  const rows = combos.map(([name, w, wl, CD]) => {
    const wi = w / 12, R = wi * Ld / 2, M = wi * Ld * Ld / 8, V = wi * L / 2;
    const k = 5 * Math.pow(Ld, 4) / (384 * m.E * I);
    const wSrv = name.includes('0.75') ? Math.max(Lf, Lr, S) : wl;
    const dLive = k * wSrv / 12, dTot = 1.5 * k * D / 12 + dLive;
    return { name, w, CD, R, M_ftlb: M / 12, V, bend: (M / Sx) / (m.Fb * CD * m.CF), shear: (1.5 * V / A) / (m.Fv * CD), dLive, dTot };
  });
  const maxR = wMax * Ld / 2;
  return { Ld, rows, maxR, reqBearing: maxR / cap, jacks: Math.max(1, Math.ceil(maxR / cap / 1.5 - 1e-9)) };
}

const near = (actual, expected, relTol, msg) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.max(1, Math.abs(expected)), `${msg}: got ${actual}, expected ${expected}`);

/* ------------------------------------------------------------------ inputs used below */

const B0 = { depth: 12 };                                           // IRC mode, page defaults, 2-2x12 DF-L #2, 6 ft
const B1 = { mode: 'nds', lumberType: 'lvl', engProduct: '2.0E LVL', engWidth: 1.75, plies: 3, depth: 18, spanFt: 20, spanIn: 0, tribWidth: 17, ndsDL: 25, ndsLL: 40, ndsRoofLL: 0, ndsSL: 25, ndsAddl: 0 };
const B3 = { mode: 'nds', lumberType: 'psl', engProduct: '2.0E Parallam PSL', engWidth: 3.5, plies: 1, depth: 18, spanFt: 14, spanIn: 0, tribWidth: 20, ndsDL: 20, ndsLL: 60, ndsRoofLL: 0, ndsSL: 35, ndsAddl: 0 };
const B5 = { mode: 'nds', lumberType: 'psl', engProduct: '2.0E Parallam PSL', engWidth: 3.5, plies: 1, depth: 18, spanFt: 15, spanIn: 0, tribWidth: 16, ndsDL: 10, ndsLL: 60, ndsRoofLL: 20, ndsSL: 60, ndsAddl: 0 };
const D1 = { mode: 'nds', depth: 10, spanFt: 6, spanIn: 0, tribWidth: 14, ndsDL: 57, ndsLL: 0, ndsRoofLL: 0, ndsSL: 0, ndsAddl: 0 };
const D2 = { mode: 'nds', depth: 12, spanFt: 5, spanIn: 10, tribWidth: 4, ndsDL: 15, ndsLL: 0, ndsRoofLL: 20, ndsSL: 0, ndsAddl: 950 };
const V1 = { grade: '#1', buildingWidth: 24 };                      // DF-L #1, 2-2x10
const V2 = { lumberType: 'lsl', engProduct: '1.55E TimberStrand LSL', engWidth: 1.75, plies: 1, depth: 7.25, spanFt: 3, ircLoadCase: 'twoFloor', buildingWidth: 36 };

/* ------------------------------------------------------------------ 1. bearing / jack studs */

test('bearing: reported jack studs carry the largest reaction of every load combination (near-default 2-2x12)', () => {
  const r = calc(B0);
  assert.ok(r.adequate, 'verdict should be ADEQUATE');
  const b = r.data.member.b * r.data.member.nPlies;
  const cap = r.data.member.Fc_perp * b;
  const maxR = Math.max(...r.data.allResults.map(x => x.reaction));
  assert.ok(maxR > 3200, 'a combination with a reaction above 3,200 lb must be present (D + 0.75L + 0.75Lr)');
  assert.equal(r.shownJackStuds, 2, 'two jack studs are required for 3,295 lb on a 3 in. wide DF-L header');
  assert.equal(r.shownProvidedBearing, 3.0);
  for (const x of r.data.allResults) {
    assert.ok(x.reaction / cap <= r.shownProvidedBearing + 1e-9, `${x.combo.name}: required bearing ${(x.reaction / cap).toFixed(3)} in. exceeds provided ${r.shownProvidedBearing} in.`);
  }
  near(r.shownMaxReaction, maxR, 0.0005, 'displayed "Max Reaction" must be the maximum over all combinations');
  near(maxR, 3295.121, 0.0005, 'largest reaction (independent anchor, NDS 3.2.1 span)');
});

test('bearing: the same holds whichever check governs (bending, bearing, 1-jack artifact cases)', () => {
  for (const [name, inp, jacks] of [['B1', B1, 3], ['B3', B3, 5], ['B5', B5, 4]]) {
    const r = calc(inp);
    const b = r.data.member.b * r.data.member.nPlies;
    const need = Math.max(...r.data.allResults.map(x => x.reaction)) / (r.data.member.Fc_perp * b);
    assert.ok(r.shownProvidedBearing >= need - 1e-9, `${name}: provided ${r.shownProvidedBearing} in. < required ${need.toFixed(3)} in.`);
    assert.equal(r.shownJackStuds, jacks, `${name}: jack studs`);
  }
});

test('bearing: no ADEQUATE verdict anywhere in a sweep of the IRC drop-downs leaves a combination short of bearing', () => {
  const p = loadPage(HTML);
  let n = 0, adequate = 0;
  for (const depth of [8, 10, 12, 14]) for (const lc of ['roof', 'oneFloor', 'twoFloor']) for (const bw of [20, 28, 36, 40])
    for (const snow of [0, 30, 50, 70]) for (const span of [3, 4, 6, 8]) for (const plies of [2, 3]) {
      const r = calc({ depth, ircLoadCase: lc, buildingWidth: bw, ircSnow: snow, spanFt: span, plies }, null, p);
      n++;
      const cap = r.data.member.Fc_perp * r.data.member.b * r.data.member.nPlies;
      const maxR = Math.max(...r.data.allResults.map(x => x.reaction));
      near(r.shownMaxReaction, maxR, 0.001, 'displayed Max Reaction');
      if (!r.adequate) continue;
      adequate++;
      assert.ok(r.shownProvidedBearing >= maxR / cap - 1e-9,
        `depth ${depth}, ${lc}, width ${bw}, snow ${snow}, span ${span}, plies ${plies}: ${r.shownJackStuds} jack stud(s) for ${maxR.toFixed(0)} lb`);
    }
  assert.equal(n, 1536);
  assert.ok(adequate > 300, 'sweep should include several hundred ADEQUATE cases, got ' + adequate);
});

test('bearing is a real check: user-specified jack studs that are too few give INADEQUATE', () => {
  const short = calc(Object.assign({ jackStudsProvided: '1' }, B0));
  assert.ok(short.inadequate, '1 jack stud (1.5 in.) cannot carry 3,295 lb at 625 psi on a 3 in. width');
  assert.match(short.text, /2 required/);
  assert.ok(calc(Object.assign({ jackStudsProvided: '2' }, B0)).adequate);
  assert.ok(calc(Object.assign({ jackStudsProvided: '3' }, B0)).adequate);
});

/* ------------------------------------------------------------------ 2. displayed demand is the envelope */

test('summary shows the worst combination for each check, not the values of one combination', () => {
  const r = calc(B0);
  const max = k => Math.max(...r.data.allResults.map(x => x[k])) * 100;
  near(r.shownPct('Bending'), max('bendUtil'), 0.001, 'bending % shown');
  near(r.shownPct('Shear'), max('shearUtil'), 0.001, 'shear % shown');
  near(r.shownPct('Deflection \\(L/360 transient\\)'), max('deflLiveUtil'), 0.002, 'transient deflection % shown');
  near(r.shownPct('Deflection \\(L/240 total'), max('deflTotalUtil'), 0.002, 'total deflection % shown');
  assert.ok(r.shownPct('Bending') > 99, 'bending utilization of this header is 99.7% (D + L), not 62% (D + Lr)');
});

/* ------------------------------------------------------------------ 3. load duration / combinations */

test('dead load alone is always evaluated at C_D = 0.9 (NDS 2.3.2.2, Table 2.3.2)', () => {
  for (const inp of [B0, B1, D1, D2]) {
    const r = calc(inp);
    const d = r.data.allResults.find(x => x.combo.name === 'D only');
    assert.ok(d, 'a "D only" combination must be evaluated');
    assert.equal(d.CD, 0.9);
  }
});

test('dead-only header that needs C_D = 1.15 to pass is INADEQUATE (57 psf x 14 ft on 2-2x10 DF-L #2, 6 ft)', () => {
  const r = calc(D1);
  assert.ok(r.inadequate);
  near(Math.max(...r.data.allResults.map(x => x.bendUtil)), 1.18804, 0.001, 'bending utilization at C_D = 0.9');
});

test('dead-dominated header: D only (C_D 0.9) governs over D + Lr (C_D 1.15)', () => {
  const r = calc(D2);
  assert.ok(r.inadequate, 'D only: 1.065 > 1.0 although D + Lr is 0.899');
  const by = Object.fromEntries(r.data.allResults.map(x => [x.combo.name, x]));
  near(by['D only'].bendUtil, 1.06527, 0.001, 'D only bending');
  near(by['D + Lr'].bendUtil, 0.89919, 0.001, 'D + Lr bending');
});

test('a C_D override does not raise the dead-only combination above 0.9', () => {
  const r = calc(Object.assign({}, D1, { ndsCd: '1.15' }));
  assert.equal(r.data.allResults.find(x => x.combo.name === 'D only').CD, 0.9);
  assert.ok(r.inadequate);
});

/* ------------------------------------------------------------------ 4. one NDS 3.2.1 span */

test('one design span (NDS 3.2.1) is used for moment, reaction and deflection; shear is taken at the support face', () => {
  for (const inp of [B0, D2, V1, {}, { ircLoadCase: 'twoFloor', ircSnow: 50, depth: 14, plies: 3, spanFt: 8 }]) {   // sawn members
    const r = calc(inp);
    const m = r.data.member, ld = r.data.loads;
    const ref = reference(m, r.data.L_in, ld.wDL, ld.wFloorLL, ld.wRoofLL, ld.wSnow);
    assert.equal(r.data.allResults.length, ref.rows.length, 'number of combinations evaluated');
    for (const x of r.data.allResults) {
      const e = ref.rows.find(q => q.name === x.combo.name);
      assert.ok(e, 'unexpected combination ' + x.combo.name);
      near(x.L_design_ft * 12, ref.Ld, 1e-9, x.combo.name + ' design span');
      near(x.reaction, e.R, 1e-9, x.combo.name + ' reaction = w Ld / 2');
      near(x.M, e.M_ftlb, 1e-9, x.combo.name + ' M = w Ld^2 / 8');
      near(x.V, e.V, 1e-9, x.combo.name + ' V = w L / 2 at face of support');
      near(x.defl_live, e.dLive, 1e-9, x.combo.name + ' transient deflection on Ld');
      near(x.defl_total, e.dTot, 1e-9, x.combo.name + ' total deflection on Ld');
      near(x.bendUtil, e.bend, 1e-9, x.combo.name + ' bending utilization');
      near(x.shearUtil, e.shear, 1e-9, x.combo.name + ' shear utilization');
    }
  }
});

test('benchmark beam agrees with the independent Python anchors (2-2x12 DF-L #2, 72 in. clear, IRC one floor + roof, 28 ft)', () => {
  const r = calc(B0);
  const by = Object.fromEntries(r.data.allResults.map(x => [x.combo.name, x]));
  near(by['D + L'].L_design_ft * 12, 73.757398, 1e-6, 'design span, in.');
  near(by['D + L'].reaction, 3079.996, 1e-5, 'R (D + L), lb');
  near(by['D + L'].V, 3006.609, 1e-5, 'V at face (D + L), lb');
  near(by['D + L'].M, 4732.760, 1e-5, 'M (D + L), ft-lb');
  near(by['D + L'].bendUtil, 0.99719, 1e-4, 'bending (D + L)');
  near(by['D + L'].shearUtil, 0.74237, 1e-4, 'shear (D + L)');
  near(by['D + L'].defl_live, 0.031576, 1e-4, 'transient deflection (D + L), in.');
  near(by['D + L'].defl_total, 0.068976, 1e-4, 'total deflection (D + L), in.');
  near(by['D + 0.75L + 0.75Lr'].reaction, 3295.121, 1e-5, 'R (D + 0.75L + 0.75Lr), lb');
});

/* ------------------------------------------------------------------ 5. reference design values */

test('no sawn reference design value used by the engine exceeds the NDS 2018 Supplement value (entries read in Review 09)', () => {
  const p = loadPage(HTML);
  const S = p.run('SAWN_SPECIES');
  const g = (sp, gr) => { assert.ok(S[sp], 'species ' + sp); assert.ok(S[sp].grades[gr], sp + ' grade ' + gr); return S[sp].grades[gr]; };
  const atMost = (actual, ceiling, what) => assert.ok(actual <= ceiling, `${what}: ${actual} psi exceeds the Supplement value ${ceiling} psi`);

  // Entries that were above the Supplement and were reduced to it.
  assert.equal(g('Douglas Fir-Larch', '#1').Fb, 1000);            // 1200 is the No.1 & Btr row
  assert.equal(g('Hem-Fir', '#1').Fb, 975);                       // 1100 is the No.1 & Btr row
  assert.equal(g('Spruce-Pine-Fir', '#1').Fb, 875);               // graded No.1/No.2 (was 1000)
  assert.equal(g('Spruce-Pine-Fir (South)', '#1').Fb, 875);       // was 1050
  assert.equal(g('Southern Pine', '#2').Fb_bySize[14], 675);      // 0.9 x the tabulated 12 in. value (was 700)
  assert.ok(!S['Redwood (Clear Structural)'], 'species label "Redwood (Clear Structural)" must not come back');
  assert.ok(!S['Redwood'].grades['Clear Structural'], 'the 2018 Supplement has no Redwood Clear Structural row');
  assert.equal(g('Redwood', 'Select Structural').Fb, 1100);       // was 1350
  assert.equal(g('Redwood', 'Select Structural').E, 1100000);     // was 1,300,000
  assert.equal(g('Redwood', 'Select Structural').Emin, 400000);   // was 470,000
  assert.equal(g('Redwood', '#1').Fb, 775);                       // was 1000
  assert.equal(g('Redwood', '#2').Fb, 725);                       // was 750

  // Entries the file keeps at or below the Supplement: they may be lower (conservative), never higher.
  const sp2 = g('Southern Pine', '#2').Fb_bySize;
  for (const [w, ceiling] of Object.entries({ 4: 1100, 6: 1000, 8: 925, 10: 800, 12: 750, 14: 675 })) atMost(sp2[w], ceiling, `Southern Pine #2 Fb at ${w} in.`);
  atMost(g('Southern Pine', 'Select Structural').Fb_bySize[12], 1600, 'Southern Pine Select Structural Fb at 12 in.');
  atMost(g('Southern Pine', '#1').Fb_bySize[10], 1050, 'Southern Pine #1 Fb at 10 in.');
  atMost(g('Hem-Fir (North)', '#1/#2').Fb, 1000, 'Hem-Fir (North) #1/#2 Fb');
  atMost(g('Hem-Fir (North)', '#1/#2').Fc_perp, 405, 'Hem-Fir (North) #1/#2 Fc_perp');
  atMost(g('Hem-Fir (North)', '#1/#2').E, 1500000, 'Hem-Fir (North) #1/#2 E (March 2025 value)');

  // Controls: rows that already matched the Supplement are unchanged.
  assert.equal(g('Douglas Fir-Larch', '#2').Fb, 900);
  assert.equal(g('Douglas Fir-Larch', '#2').Fc_perp, 625);
  assert.equal(g('Douglas Fir-Larch', '#2').E, 1600000);
  assert.equal(g('Hem-Fir', '#2').Fb, 850);
  assert.equal(g('Spruce-Pine-Fir', '#2').Fb, 875);
  for (const sp of Object.keys(S)) for (const gr of Object.keys(S[sp].grades)) {
    const v = S[sp].grades[gr];
    assert.ok(v.Fv > 0 && v.Fc_perp > 0 && v.E > 0 && v.Emin > 0 && (v.Fb > 0 || v.Fb_bySize), `${sp} ${gr} has every value the engine uses`);
  }
});

test('named engineered products do not exceed the manufacturer\'s published design stresses', () => {
  const p = loadPage(HTML);
  const E = p.run('ENGINEERED_LUMBER');
  const lsl = E.lsl.products['1.55E TimberStrand LSL'], psl = E.psl.products['2.0E Parallam PSL'];
  assert.equal(lsl.Fv, 310);                 // Weyerhaeuser TJ-9000 / TJ-9020 (ESR-1387); was 460
  assert.equal(lsl.Emin, 787815);            // was 830,000
  assert.ok(lsl.Fc_perp <= 900, 'TimberStrand Fc_perp must not exceed the published 900 psi');
  assert.equal(psl.Fc_perp, 625);            // 750 psi applies only to one identified plant; was 750
  assert.equal(psl.Emin, 1016535);           // was 1,060,000
  assert.equal(E.lvl.products['2.0E LVL'].Fv, 285);   // control: unchanged
});

test('DF-L #1 header that passed only on the No.1 & Btr bending value is INADEQUATE (2-2x10, 24 ft wide building)', () => {
  const r = calc(V1);
  assert.ok(r.inadequate);
  near(Math.max(...r.data.allResults.map(x => x.bendUtil)), 1.03684, 0.001, 'bending utilization with Fb = 1,000 psi');
});

test('1.55E TimberStrand LSL header that passed only on Fv = 460 psi is INADEQUATE in shear', () => {
  const r = calc(V2);
  assert.ok(r.inadequate);
  near(Math.max(...r.data.allResults.map(x => x.shearUtil)), 1.27096, 0.001, 'shear utilization with Fv = 310 psi');
});

/* ------------------------------------------------------------------ 6. hardware, PDF, citations */

test('header-to-support text names no connector that the manufacturer does not rate for the reaction', () => {
  const p = loadPage(HTML);
  for (const R of [1500, 3000, 6000, 12000]) {
    const hw = p.run('getHardware')(R);
    assert.doesNotMatch(hw.desc + ' ' + hw.code, /\bLSC\b|\bHH\b/, `reaction ${R} lb`);
  }
  assert.doesNotMatch(calc(B5).text, /Simpson/);
});

test('PDF spec sheet reports the same verdict, jack studs and maximum reaction as the screen', () => {
  const r = calc(B0, { recordPdf: true });
  r.p.run('generatePDF(lastCalcData)');
  const pdf = r.p.log.pdfText;
  assert.ok(pdf.some(s => /^ADEQUATE/.test(s)), 'PDF banner');
  const row = label => pdf[pdf.indexOf(label) + 1];
  assert.match(row('Jack Studs (each side)'), /^2\b/);
  assert.match(row('Provided Bearing'), /^3\.00"/);
  near(parseFloat(row('Max Reaction (each end)')), r.shownMaxReaction, 0.0005, 'PDF max reaction');
  assert.match(row('Max Reaction (each end)'), /D \+ 0\.75L \+ 0\.75Lr/, 'PDF names the combination that produces the largest reaction');
  assert.ok(!pdf.includes('Total Uniform Load'), 'a uniform load of one combination must be labelled as such in the PDF');
  assert.ok(pdf.includes('Total Uniform Load (governing combo)'));
  assert.ok(r.p.log.pdfSaved, 'PDF saved');
});

test('code references match the cited editions', () => {
  const r = calc(B0);
  assert.doesNotMatch(r.text, /1605\.3\.1/, 'IBC 2021 has no Section 1605.3.1');
  assert.match(r.text, /King Studs \(each side\)\s*Per IRC Table R602\.7\.5/);
});

/* ------------------------------------------------------------------ 7. controls */

test('control: page defaults (2-2x10 DF-L #2, 6 ft, one floor + roof) remain INADEQUATE in bending', () => {
  const r = calc({});
  assert.ok(r.inadequate);
  const m = Math.max(...r.data.allResults.map(x => x.bendUtil));
  assert.ok(m > 1.30 && m < 1.36, 'bending ' + m);
});

test('control: roof-only header with one transient load (2-2x8, IRC roof case) is ADEQUATE with one jack stud', () => {
  const r = calc({ ircLoadCase: 'roof', depth: 8 });
  assert.ok(r.adequate);
  assert.equal(r.shownJackStuds, 1);
  const m = Math.max(...r.data.allResults.map(x => x.bendUtil));
  assert.ok(m > 0.88 && m < 0.91, 'bending ' + m);
});

test('control: section properties and loads for the default member', () => {
  const r = calc({});
  near(r.data.loads.wDL, 17 * 14 + 10 * 14 + 56 + (3 * 9.25 / 144) * 35, 1e-9, 'IRC dead load, plf');
  near(r.data.loads.wFloorLL, 560, 1e-12, 'floor live, plf');
  near(r.data.loads.wRoofLL, 280, 1e-12, 'roof live, plf');
  assert.match(r.text, /Section Modulus \(S\)\s*42\.78/);
  assert.match(r.text, /Moment of Inertia \(I\)\s*197\.86/);
});

test('the two HTML files in the repository are the same calculator', { skip: !fs.existsSync(TWIN) || !!process.env.HEADER_HTML }, () => {
  assert.equal(fs.readFileSync(TWIN, 'utf8'), fs.readFileSync(path.join(ROOT, 'header-calc.html'), 'utf8'),
    'header-calc.html (linked from the README) and res-header-calculator.html.html have diverged');
});
