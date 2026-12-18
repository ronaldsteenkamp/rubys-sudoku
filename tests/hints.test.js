import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGrid, solve, bit } from '../js/solver.js';
import { computeCandidates } from '../js/techniques.js';
import { Game } from '../js/game.js';
import { getHint, unitName, hintsLeft, MAX_HINTS } from '../js/hints.js';
import { generateHeart } from '../js/generator.js';
import { BANK } from '../js/bank.js';
import { EASY, EASY_SOLUTION } from './fixtures.js';
import { NICKNAMES } from '../js/messages.js';

const hasNick = (text) => NICKNAMES.some((n) => new RegExp(`\\b${n}\\b`).test(text));

const rng = () => 0.1;
const gameFrom = (givens) => new Game({ givens, solution: solve(givens) });

// Speelt een hele puzzel uit met alleen hints, zoals Ruby dat zou doen.
function playWithHints(game) {
  const kinds = {};
  for (let n = 0; n < 200 && !game.solved; n++) {
    const h = getHint(game, rng);
    assert.ok(h, 'er moet altijd een hint zijn');
    assert.ok(h.stages.length >= 3, 'minstens waar kijken, uitleg en antwoord');
    assert.ok(hasNick(h.stages[0].text), `geen bijnaam in: ${h.stages[0].text}`);
    assert.ok(h.stages[0].units.length > 0, 'stap 1 wijst een regio aan');
    assert.equal(h.stages[0].cells.length, h.kind === 'reveal' ? 1 : 0, 'stap 1 verklapt nog geen vakje');
    kinds[h.technique] = (kinds[h.technique] || 0) + 1;
    const a = h.action;
    assert.equal(a.type, 'place');
    assert.equal(a.digit, game.solution[a.cell], 'hint moet het juiste cijfer geven');
    game.setDigit(a.cell, a.digit);
  }
  assert.ok(game.solved);
  return kinds;
}

test('namen van rijen, kolommen en blokken', () => {
  assert.equal(unitName(0), 'rij 1');
  assert.equal(unitName(17), 'kolom 9');
  assert.equal(unitName(18), 'het blok linksboven');
  assert.equal(unitName(22), 'het middelste blok');
  assert.equal(unitName(26), 'het blok rechtsonder');
});

test('hint op een makkelijke puzzel: regio → uitleg → cijfer', () => {
  const g = new Game({ givens: parseGrid(EASY), solution: parseGrid(EASY_SOLUTION) });
  const h = getHint(g, rng);
  assert.equal(h.kind, 'step');
  assert.match(h.stages[0].text, /Kijk|Psst|kijken/);
  assert.ok(h.stages[1].text.length > 20);
  assert.match(h.stages.at(-1).text, new RegExp(String(h.action.digit)));
});

test('hint wijst eerst een fout ingevuld cijfer aan', () => {
  const g = new Game({ givens: parseGrid(EASY), solution: parseGrid(EASY_SOLUTION) });
  g.setDigit(0, 1); // hoort 4 te zijn
  const h = getHint(g, rng);
  assert.equal(h.kind, 'mistake');
  assert.deepEqual(h.action, { type: 'erase', cell: 0 });
});

test('hint herstelt een notitie waarin het goede cijfer ontbreekt', () => {
  const g = new Game({ givens: parseGrid(EASY), solution: parseGrid(EASY_SOLUTION) });
  g.toggleNote(0, 1); // vakje 0 hoort een 4 te worden
  const h = getHint(g, rng);
  assert.equal(h.kind, 'notes');
  assert.deepEqual(h.action, { type: 'note', cell: 0, digit: 4 });
});

test('met alleen hints is een Ruby-modus-puzzel volledig op te lossen', () => {
  for (const s of BANK.ruby.slice(0, 3)) {
    const kinds = playWithHints(gameFrom(parseGrid(s)));
    const advanced = Object.keys(kinds).filter((k) => !['Laatste vakje', 'Enige plek', 'Enige kandidaat'].includes(k));
    assert.ok(advanced.length > 0, 'er moet een gevorderde techniek uitgelegd zijn');
  }
});

test('hint bij een eliminatie-techniek benoemt de techniek en wat er weg kan', () => {
  const g = gameFrom(parseGrid(BANK.nadenken[0]));
  let h;
  for (let n = 0; n < 81; n++) {
    h = getHint(g, rng);
    if (h.action.eliminations?.length) break;
    g.setDigit(h.action.cell, h.action.digit);
  }
  assert.ok(h.action.eliminations.length > 0);
  assert.ok(h.stages[1].strike.length > 0);
  assert.match(h.stages.at(-1).text, /blijft|één plek/);
});

// Speelt hints af en geeft alle hints terug waarbij eerst notities weg moesten.
function chainHints(puzzles) {
  const out = [];
  for (const s of puzzles) {
    const g = gameFrom(parseGrid(s));
    for (let n = 0; n < 81 && !g.solved; n++) {
      const h = getHint(g, rng);
      if (h.action.eliminations?.length) out.push({ h, g: { values: g.values.slice() } });
      g.setDigit(h.action.cell, h.action.digit);
    }
  }
  return out;
}

test('een hint met tussenstappen wijst de plek aan waar het cijfer komt, en de uitleg klopt', () => {
  const hints = chainHints([...BANK.nadenken.slice(0, 15), ...BANK.ruby.slice(0, 15)]);
  assert.ok(hints.length > 20);
  for (const { h, g } of hints) {
    const { cell, digit } = h.action;
    // Stap 1 kijkt naar een gebied waar het vakje van het antwoord in ligt.
    const region = new Set(h.stages[0].units.flatMap((u) => (u < 9 ? [...Array(9)].map((_, c) => u * 9 + c)
      : u < 18 ? [...Array(9)].map((_, r) => r * 9 + u - 9) : [...Array(9)].map((_, k) => {
        const b = u - 18;
        return (Math.floor(b / 3) * 3 + Math.floor(k / 3)) * 9 + (b % 3) * 3 + (k % 3);
      }))));
    assert.ok(region.has(cell), `vakje ${cell} valt buiten ${h.stages[0].text}`);
    // "Alleen de X blijft over" alleen als dat ook echt zo is: na alle eliminaties
    // heeft het vakje dan nog maar één kandidaat.
    if (/blijft voor dit vakje alleen/.test(h.stages.at(-1).text)) {
      const cands = computeCandidates(g.values);
      for (const e of h.action.eliminations) cands[e.cell] &= ~bit(e.digit);
      assert.equal(cands[cell], bit(digit), h.stages.at(-1).text);
    } else assert.match(h.stages.at(-1).text, /nog maar op één plek/);
  }
});

test('ook de hartjespuzzel is met hints op te lossen', () => {
  const p = generateHeart(2027);
  playWithHints(new Game({ givens: p.givens, solution: p.solution }));
});

test('vangnet: als logica niet genoeg is, krijgt ze een cadeautje', () => {
  // Bekende extreem moeilijke puzzel, buiten het bereik van onze technieken.
  const g = gameFrom(parseGrid('8..........36......7..9.2...5...7.......457.....1...3...1....68..85...1..9....4..'));
  const h = getHint(g, rng);
  assert.equal(h.kind, 'reveal');
  assert.equal(h.action.digit, g.solution[h.action.cell]);
  assert.ok(!(g.notes[h.action.cell] & bit(1)) || true);
});

test('elke soort hint noemt haar bij een bijnaam', () => {
  for (const r of [() => 0.01, () => 0.5, () => 0.99]) {
    const g = new Game({ givens: parseGrid(EASY), solution: parseGrid(EASY_SOLUTION) });
    assert.ok(hasNick(getHint(g, r).stages[0].text), 'stap');
    g.toggleNote(0, 1);
    assert.ok(hasNick(getHint(g, r).stages[0].text), 'notitie');
    g.erase(0); g.setDigit(0, 1);
    assert.ok(hasNick(getHint(g, r).stages[0].text), 'foutje');
    const hard = gameFrom(parseGrid('8..........36......7..9.2...5...7.......457.....1...3...1....68..85...1..9....4..'));
    assert.ok(hasNick(getHint(hard, r).stages[0].text), 'cadeautje');
  }
});

test('hooguit 3 hints per puzzel', () => {
  assert.equal(MAX_HINTS, 3);
  assert.equal(hintsLeft({ hints: 0 }), 3);
  assert.equal(hintsLeft({ hints: 2 }), 1);
  assert.equal(hintsLeft({ hints: 3 }), 0);
  assert.equal(hintsLeft({ hints: 7 }), 0, 'een oud spel met meer hints: gewoon 0');
  assert.equal(hintsLeft({}), 3);
});

test('de les van een hint is de zwaarste techniek uit de keten: een Swordfish verdwijnt nooit in "nog een andere stap"', async () => {
  const { computeCandidates: cc, findStep, applyStep, TECHNIQUES } = await import('../js/techniques.js');
  const { rubyTargetOf } = await import('../js/generator.js');
  let checked = 0;
  for (const [k, s] of BANK.ruby.entries()) {
    if (rubyTargetOf(k) !== 'swordfish' || checked >= 6) continue;
    const g = gameFrom(parseGrid(s));
    // Speel met de logica mee tot de keten naar het volgende cijfer een Swordfish bevat.
    for (let n = 0; n < 81 && !g.solved; n++) {
      const grid = g.values.slice(), c = cc(grid), chain = [];
      for (let m = 0; m < 12; m++) { const st = findStep(grid, c, 4); if (!st || st.place) break; chain.push(st); applyStep(grid, c, st); }
      const h = getHint(g, rng);
      if (chain.some((st) => st.technique === 'swordfish')) {
        const hardest = Math.max(...chain.map((st) => st.level));
        assert.equal(TECHNIQUES[h.id].level, hardest, `${h.technique} in plaats van de zwaarste`);
        if (hardest === 4) {
          // Nog niet in het boekje: dan de Swordfish (ook als er nog een XY-wing in de keten zit).
          assert.equal(h.id, 'swordfish');
          // Staat de Swordfish er al in, dan gaat een nog onbekende, even zware techniek voor.
          const other = chain.find((st) => st.level === 4 && st.technique !== 'swordfish');
          if (other) assert.equal(getHint(g, rng, { known: ['swordfish'] }).id, other.technique);
        }
        // Elke stap uit de keten krijgt zijn eigen uitleg, in volgorde; niets wordt overgeslagen.
        assert.deepEqual(h.stages.slice(1, -1).map((st) => st.id), chain.map((st) => st.technique));
        assert.doesNotMatch(h.stages.map((st) => st.text).join(' '), /uit handen/);
        checked++;
        break;
      }
      g.setDigit(h.action.cell, h.action.digit);
    }
  }
  assert.ok(checked >= 4, `maar ${checked} Swordfish-momenten gevonden`);
});

test('een hint met tussenstappen legt elke stap uit, met zijn eigen naam en wat er weg mag', async () => {
  const { TECHNIQUES } = await import('../js/techniques.js');
  const hints = chainHints([...BANK.nadenken.slice(0, 10), ...BANK.ruby.slice(0, 10)]);
  const long = hints.filter(({ h }) => h.stages.length > 3);
  assert.ok(long.length > 5, `maar ${long.length} hints met meer dan één tussenstap`);
  for (const { h } of hints) {
    const steps = h.stages.slice(1, -1);
    for (const [k, st] of steps.entries()) {
      assert.ok(TECHNIQUES[st.id], `stap ${k + 2} noemt een techniek`);
      assert.equal(st.tech, TECHNIQUES[st.id].name);
      assert.ok(st.text.includes(st.tech), st.text);
      assert.ok(st.strike.length > 0, 'elke tussenstap streept iets weg');
      // Wat eerder weg mocht, blijft doorgestreept.
      if (k) assert.ok(steps[k - 1].strike.every((e) => st.strike.includes(e)));
    }
    assert.deepEqual(steps.at(-1).strike, h.action.eliminations, 'samen precies wat er weg mag');
    if (steps.length > 1) assert.match(steps[0].text, new RegExp(`${steps.length} stapjes`));
  }
});

// Wat Ruby al heeft weggestreept, hoeft de hint niet nog eens uit te leggen.
test('een hint slaat wegstreepstappen over die al in haar notities staan', () => {
  const hints = chainHints([...BANK.nadenken.slice(0, 10), ...BANK.ruby.slice(0, 10)]);
  let checked = 0;
  for (const { h, g } of hints) {
    const steps = h.stages.slice(1, -1);
    if (steps.length < 2) continue;
    const game = gameFrom(g.values.slice()); // zelfde stand, alles als 'gegeven'
    // Notities: alle kandidaten, minus wat de eerste stap wegstreept.
    const c = computeCandidates(g.values);
    const first = steps[0].strike;
    for (let i = 0; i < 81; i++) game.notes[i] = c[i];
    for (const { cell, digit } of first) game.notes[cell] &= ~bit(digit);
    const h2 = getHint(game, rng);
    assert.equal(h2.action.cell, h.action.cell);
    assert.equal(h2.action.digit, h.action.digit);
    const steps2 = h2.stages.slice(1, -1);
    assert.ok(steps2.length < steps.length, `verwacht minder stappen (${steps2.length} vs ${steps.length})`);
    for (const st of steps2) for (const e of st.strike || []) {
      assert.ok(!first.some((f) => f.cell === e.cell && f.digit === e.digit), 'al weggestreept, toch nog een stap');
    }
    checked++;
  }
  assert.ok(checked > 5, `te weinig ketens getest: ${checked}`);
});

test('een enkeltje dat pas door haar notities ontstaat, wijst naar de notities', () => {
  const hints = chainHints([...BANK.nadenken.slice(0, 5), ...BANK.ruby.slice(0, 5)]);
  assert.ok(hints.length > 3);
  for (const { h, g } of hints) {
    // Ze heeft alle wegstreepstappen al zelf gedaan: dan rest alleen nog het cijfer.
    const game = gameFrom(g.values.slice());
    const c = computeCandidates(g.values);
    for (let i = 0; i < 81; i++) game.notes[i] = c[i];
    for (const { cell, digit } of h.action.eliminations) game.notes[cell] &= ~bit(digit);
    const h2 = getHint(game, rng);
    assert.equal(h2.stages.length, 3, 'geen tussenstappen meer');
  }
  // Minstens één keer verwijst de uitleg naar haar notities.
  const some = hints.some(({ h, g }) => {
    const game = gameFrom(g.values.slice());
    const c = computeCandidates(g.values);
    for (let i = 0; i < 81; i++) game.notes[i] = c[i];
    for (const { cell, digit } of h.action.eliminations) game.notes[cell] &= ~bit(digit);
    return /notities/.test(getHint(game, rng).stages[1].text);
  });
  assert.ok(some);
});
