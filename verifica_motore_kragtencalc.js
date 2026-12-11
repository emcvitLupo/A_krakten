/**
 * verifica_motore_kragtencalc.js
 * Suite ripetibile di verifica e validazione del motore metrologico di KragtenCalc v1.0
 * (utile anche come evidenza di validazione del foglio di calcolo per laboratori UNI CEI EN ISO/IEC 17025).
 *
 * Esecuzione:
 *   node verifica_motore_kragtencalc.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const htmlPath = path.join(__dirname, 'KragtenCalc.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const bodyOnly = html.split('<script>')[0];
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
if (!scriptMatch) throw new Error('Blocco <script> non trovato in KragtenCalc.html');
const script = scriptMatch[1];

// 0. Verifica sintassi JS completa e integrità ID DOM
new Function(script);

const start = script.indexOf('const MATH_CONSTS');
const end = script.indexOf('/* ============================================================\n     8. RENDERING UI');
const part1 = script.slice(start, end);
const part2 = script.slice(
  script.indexOf('function lowerBound'),
  script.indexOf('function renderConformitySection')
);

const api = new Function(
  'performance',
  'localStorage',
  part1 + '\n' + part2 + `
  return {
    parseFormula,
    studentTTwoTailedQuantile,
    parseLocaleNumber,
    formatGumResult,
    computeTypeA,
    computeStandardUncertainty,
    calculateKragten,
    runMonteCarloSimulation,
    evaluateConformity,
    PRESETS,
    clone,
    setState: s => { state = ensureMcDefaults(s); }
  };`
)(
  { now: () => Date.now() },
  { getItem: () => null, setItem: () => {} }
);

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  [OK] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [ERRORE] ${name}: ${err.message}`);
  }
}

function assertClose(actual, expected, tol, msg = '') {
  if (!Number.isFinite(actual) || Math.abs(actual - expected) > tol) {
    throw new Error(`${msg} atteso ${expected} (±${tol}), ottenuto ${actual}`);
  }
}

function assertEqual(actual, expected, msg = '') {
  if (actual !== expected) {
    throw new Error(`${msg} atteso "${expected}", ottenuto "${actual}"`);
  }
}

console.log('===================================================================');
console.log(' REPORT DI VALIDAZIONE MOTORE METROLOGICO — KragtenCalc v1.0');
console.log(' Data esecuzione:', new Date().toISOString());
console.log('===================================================================\n');

// 1. INTEGRITA' INTERFACCIA
console.log('1. Integrità sintattica e riferimenti DOM');
check('Tutti gli ID DOM referenziati nello script esistono nell\'HTML', () => {
  const idRefs = [...script.matchAll(/getElementById\('([^']+)'\)/g)].map(m => m[1]);
  const missing = [...new Set(idRefs)].filter(
    id => id !== 'btnAddMissing' && id !== 'conformityChart' && !bodyOnly.includes(`id="${id}"`)
  );
  if (missing.length > 0) throw new Error('ID mancanti: ' + missing.join(', '));
});

// 2. PARSER MATEMATICO E NUMERI IN FORMATO ITALIANO
console.log('\n2. Parser matematico e lettura numeri localizzati');
check('Precedenza operatori (-2^2 = -4, 2^3^2 = 512, funzioni trigonometriche)', () => {
  assertClose(api.parseFormula('-2^2').eval({}), -4, 1e-12);
  assertClose(api.parseFormula('(-2)^2').eval({}), 4, 1e-12);
  assertClose(api.parseFormula('2^3^2').eval({}), 512, 1e-12);
  assertClose(api.parseFormula('sin(rad(30)) + ln(e)').eval({}), 1.5, 1e-12);
});

check('Coerenza tra interprete AST e compilatore veloce Monte Carlo', () => {
  const f = api.parseFormula('(4 * m) / (pi * d^2 * h)');
  const fast = f.compile(['m', 'd', 'h']);
  assertClose(f.eval({ m: 154.32, d: 2.504, h: 4.01 }), fast([154.32, 2.504, 4.01]), 1e-14);
});

check('Lettura numeri in formato italiano (1.234,56 / 1.000.000) e scientifico', () => {
  assertClose(api.parseLocaleNumber('1.234,56'), 1234.56, 1e-12);
  assertClose(api.parseLocaleNumber('-12.345,6'), -12345.6, 1e-12);
  assertClose(api.parseLocaleNumber('1.000.000'), 1000000, 1e-12);
  assertClose(api.parseLocaleNumber('1,234.56'), 1234.56, 1e-12);
  assertClose(api.parseLocaleNumber('0.10028'), 0.10028, 1e-12);
  assertClose(api.parseLocaleNumber('2,504'), 2.504, 1e-12);
});

// 3. QUANTILI t DI STUDENT E TEST DI GRUBBS
console.log('\n3. Distribuzione t di Student e Test Outlier di Grubbs (ISO 5725-2)');
check('Quantili t di Student bilaterali (confronto con tabelle GUM G.2)', () => {
  assertClose(api.studentTTwoTailedQuantile(0.95, 1), 12.70620, 1e-4);
  assertClose(api.studentTTwoTailedQuantile(0.95, 2), 4.30265, 1e-4);
  assertClose(api.studentTTwoTailedQuantile(0.95, 4), 2.77645, 1e-4);
  assertClose(api.studentTTwoTailedQuantile(0.95, 10), 2.22814, 1e-4);
  assertClose(api.studentTTwoTailedQuantile(0.95, 30), 2.04227, 1e-4);
  assertClose(api.studentTTwoTailedQuantile(0.95, Infinity), 1.95996, 1e-4);
  assertClose(api.studentTTwoTailedQuantile(0.99, 5), 4.03214, 1e-4);
});

check('Statistiche Tipo A e Test di Grubbs (α = 0,05, n = 5 -> G_crit = 1,715)', () => {
  const clean = api.computeTypeA('2.502; 2.505; 2.504; 2.506; 2.503');
  assertClose(clean.mean, 2.504, 1e-12);
  assertClose(clean.grubbs.Gcrit, 1.715, 1e-3);
  assertEqual(clean.grubbs.isOutlier, false);

  const outlier = api.computeTypeA('2.502; 2.505; 2.504; 2.506; 2.950');
  assertEqual(outlier.grubbs.isOutlier, true);
  assertClose(outlier.grubbs.suspectVal, 2.95, 1e-12);
});

// 4. ARROTONDAMENTO GUM (POSITIVI, NEGATIVI E PER ECCESSO)
console.log('\n4. Arrotondamento GUM (simmetria valori negativi e arrotondamento per eccesso)');
check('Simmetria arrotondamento valori positivi e negativi (±12,345 con U=0,0995)', () => {
  assertEqual(api.formatGumResult(12.345, 0.0995, '°C', '2').text, '12.35 ± 0.10 °C');
  assertEqual(api.formatGumResult(-12.345, 0.0995, '°C', '2').text, '-12.35 ± 0.10 °C');
  assertEqual(api.formatGumResult(-0.0001, 0.12, 'g', '2').text, '0.00 ± 0.12 g');
});

check('Arrotondamento per eccesso di U (GUM §7.2.6: 2_ceil e 1_ceil)', () => {
  assertEqual(api.formatGumResult(100.23, 0.141, 'mg', '2').text, '100.23 ± 0.14 mg');
  assertEqual(api.formatGumResult(100.23, 0.141, 'mg', '2_ceil').text, '100.23 ± 0.15 mg');
  assertEqual(api.formatGumResult(100.23, 0.102, 'mg', '1_ceil').text, '100.2 ± 0.2 mg');
});

// 5. BENCHMARK EURACHEM CG 4 E CORRELAZIONI
console.log('\n5. Metodo Kragten (EURACHEM CG 4 Esempio A1 e correlazioni)');
check('EURACHEM CG 4 Soluzione standard Cd (c = 1002.7 ± 1.7 mg/L)', () => {
  const st = api.clone(api.PRESETS.eurachem_cd);
  api.setState(st);
  const kr = api.calculateKragten();
  assertClose(kr.y0, 1002.69972, 1e-5, 'y0');
  assertClose(kr.uc, 0.86369, 1e-4, 'uc');
  assertClose(kr.U, 1.72737, 1e-4, 'U');
  assertEqual(api.formatGumResult(kr.y0, kr.U, st.yUnit, '2').text, '1002.7 ± 1.7 mg/L');
});

check('Correlazione r_12 = +0,9 su y = x1 - x2 (uc esatto = √0,2 e Σ pct + covPct = 100%)', () => {
  const st = api.clone(api.PRESETS.empty);
  st.formula = 'x1 - x2';
  st.enableCorr = true;
  st.correlations = { 'x1__x2': 0.9 };
  st.variables = [
    { id: '1', symbol: 'x1', desc: '', value: '10', unit: '', dist: 'direct', uncInput: '1', divisor: '1', df: '', series: '' },
    { id: '2', symbol: 'x2', desc: '', value: '5', unit: '', dist: 'direct', uncInput: '1', divisor: '1', df: '', series: '' }
  ];
  api.setState(st);
  const kr = api.calculateKragten();
  assertClose(kr.uc, Math.sqrt(0.2), 1e-10, 'uc correlato');
  const sumPct = kr.items[0].pct + kr.items[1].pct + kr.covPct;
  assertClose(sumPct, 100, 1e-9, 'Somma quote varianza + covarianza');
});

// 6. MONTE CARLO ADATTIVO JCGM 101 §7.9 E REGOLA t DI STUDENT SOLO TIPO A
console.log('\n6. Monte Carlo Adattivo (JCGM 101 §7.9) e distribuzione t riservata al Tipo A');
check('EURACHEM Cd con MC Adattivo: 0 falsi "Discrepanza" su 20 seed consecutivi', () => {
  let falseDiscrepancies = 0;
  for (let s = 1; s <= 20; s++) {
    const st = api.clone(api.PRESETS.eurachem_cd);
    st.mc = { trials: 'adaptive', confMode: 'match', intervalType: 'symmetric', seed: String(s) };
    api.setState(st);
    const kr = api.calculateKragten();
    const mc = api.runMonteCarloSimulation(kr);
    if (mc.validationStatus === 'DISCREPANCY') falseDiscrepancies++;
  }
  assertEqual(falseDiscrepancies, 0, 'Falsi allarmi di discrepanza su 20 seed:');
});

check('Grandezza Tipo B con ν=2 resta Gaussiana in MC (nessuna esplosione di varianza)', () => {
  const st = api.clone(api.PRESETS.empty);
  st.formula = 'x1 + x2';
  st.variables = [
    { id: '1', symbol: 'x1', desc: '', value: '10', unit: '', dist: 'direct', uncInput: '0.1', divisor: '1', df: '2', series: '' },
    { id: '2', symbol: 'x2', desc: '', value: '5', unit: '', dist: 'direct', uncInput: '0.1', divisor: '1', df: '', series: '' }
  ];
  st.mc = { trials: 100000, confMode: 'match', intervalType: 'symmetric', seed: '42' };
  api.setState(st);
  const kr = api.calculateKragten();
  const mc = api.runMonteCarloSimulation(kr);
  assertClose(mc.uMc, Math.SQRT2 * 0.1, 0.003, 'u_MC Tipo B con df=2');
  assertEqual(mc.lowDfVars.length, 0);
});

check('Grandezza Tipo A con n=3 (ν=2) usa t di Student ed emette avviso lowDfVars', () => {
  const st = api.clone(api.PRESETS.empty);
  st.formula = 'x1';
  st.variables = [
    { id: '1', symbol: 'x1', desc: '', value: '10', unit: '', dist: 'typeA', uncInput: '0', divisor: '1', df: '2', series: '9.9; 10.0; 10.1' }
  ];
  st.mc = { trials: 50000, confMode: 'match', intervalType: 'symmetric', seed: '42' };
  api.setState(st);
  const kr = api.calculateKragten();
  const mc = api.runMonteCarloSimulation(kr);
  assertEqual(mc.lowDfVars.length, 1);
  assertEqual(mc.lowDfVars[0].df, 2);
});

check('Modello fortemente non lineare (y = x^2 con u=30%) rilevato come DISCREPANCY', () => {
  const st = api.clone(api.PRESETS.empty);
  st.formula = 'x^2';
  st.variables = [
    { id: '1', symbol: 'x', desc: '', value: '1', unit: '', dist: 'direct', uncInput: '0.3', divisor: '1', df: '', series: '' }
  ];
  st.mc = { trials: 'adaptive', confMode: 'match', intervalType: 'symmetric', seed: '42' };
  api.setState(st);
  const kr = api.calculateKragten();
  const mc = api.runMonteCarloSimulation(kr);
  assertEqual(mc.validationStatus, 'DISCREPANCY');
  assertClose(mc.mean, 1.09, 0.01, 'Media analitica E[X^2] = 1 + 0.09');
});

// 7. CONFORMITA' ILAC-G8 SU TUTTI I BLOCCHI ADATTIVI
console.log('\n7. Valutazione di Conformità ILAC-G8 / JCGM 106');
check('Accordo P_c Kragten vs Monte Carlo adattivo e regole banda di guardia w = U', () => {
  const st = api.clone(api.PRESETS.eurachem_cd);
  st.mc = { trials: 'adaptive', confMode: 'match', intervalType: 'symmetric', seed: '7' };
  st.specs = { lsl: '998', usl: '1003.5', rule: 'guard_U', guardFactor: '1' };
  api.setState(st);
  const kr = api.calculateKragten();
  const mc = api.runMonteCarloSimulation(kr);
  const cf = api.evaluateConformity(kr, mc);
  assertEqual(cf.verdict, 'INDET');
  assertClose(cf.pcKr, cf.pcMc, 0.004, 'Accordo Pc Kragten vs MC');
});

console.log('\n===================================================================');
console.log(` ESITO FINALE: ${passed} test superati, ${failed} falliti`);
console.log('===================================================================');
if (failed > 0) process.exit(1);
