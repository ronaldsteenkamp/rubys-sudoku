// Slimme hints, stap voor stap, zoals een lieve puzzelcoach (altijd met een bijnaam):
//   1. waar moet je kijken (regio)
//   2. welke techniek en waarom (1–2 zinnen) — zijn er eerst wegstreepstappen
//      nodig, dan krijgt elke stap zijn eigen uitleg, in volgorde
//   3. pas dan: het antwoord
//
// getHint(game, rng, { known }) → { kind, technique, stages: [{ text, cells, units, digit, id?, tech?, strike? }], action }
// `known`: de technieken die al in haar Techniekenboekje staan (zie hieronder bij de les).

import { UNITS, bit, rowOf, colOf, boxOf } from './solver.js';
import { computeCandidates, findStep, applyStep, TECHNIQUES } from './techniques.js';
import { nickname } from './messages.js';

const BOX_NAMES = ['linksboven', 'middenboven', 'rechtsboven', 'linksmidden', 'in het midden', 'rechtsmidden', 'linksonder', 'middenonder', 'rechtsonder'];

export function unitName(u) {
  if (u < 9) return `rij ${u + 1}`;
  if (u < 18) return `kolom ${u - 8}`;
  const b = u - 18;
  return b === 4 ? 'het middelste blok' : `het blok ${BOX_NAMES[b]}`;
}

const unitKind = (u) => (u < 9 ? 'rij' : u < 18 ? 'kolom' : 'blok');
const list = (xs) => (xs.length <= 1 ? String(xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} en ${xs[xs.length - 1]}`);
const pick = (xs, rng) => xs[Math.floor(rng() * xs.length)];

function lookHere(units, rng) {
  const where = list(units.map(unitName));
  return pick([
    `Kijk eens naar ${where}, ${nickname(rng)} 👀`,
    `Psst… in ${where} valt iets te ontdekken, ${nickname(rng)}.`,
    `Ik zou even naar ${where} kijken, ${nickname(rng)} 🔎`,
  ], rng);
}

function explain(s, viaNotes = false) {
  const d = s.digits;
  const [u0, u1] = s.units;
  switch (s.technique) {
    case 'full-house':
      return `In ${unitName(u0)} is nog maar één vakje leeg. Welk cijfer ontbreekt er nog?`;
    case 'hidden-single':
      if (viaNotes) return `Kijk naar je notities in ${unitName(u0)}: de ${d[0]} kan daar nog maar op één plek staan.`;
      return `In ${unitName(u0)} kan de ${d[0]} nog maar op één plek staan; overal anders ziet hij al een ${d[0]} in de rij, kolom of het blok.`;
    case 'naked-single':
      if (viaNotes) return 'Kijk naar je notities: in dit vakje blijft nog maar één cijfer over.';
      return 'Dit vakje ziet in zijn rij, kolom en blok al acht verschillende cijfers. Er blijft er maar één over.';
    case 'pointing':
      return `In ${unitName(u0)} kan de ${d[0]} alleen in ${unitName(u1)} staan. Dus de rest van ${unitName(u1)} kan geen ${d[0]} meer zijn.`;
    case 'box-line':
      return `In ${unitName(u0)} kan de ${d[0]} alleen binnen ${unitName(u1)} staan. Dan zit de ${d[0]} van dat blok dus in deze ${unitKind(u0)}, en kan hij elders in het blok weg.`;
    case 'naked-pair':
    case 'naked-triple': {
      const n = s.cells.length === 2 ? 'twee' : 'drie';
      return `Deze ${n} vakjes in ${unitName(u0)} kunnen samen alleen ${list(d)} zijn. Die cijfers zijn dus ‘bezet’ en kunnen weg uit de andere vakjes van ${unitName(u0)}.`;
    }
    case 'hidden-pair':
    case 'hidden-triple': {
      const n = s.cells.length === 2 ? 'twee' : 'drie';
      return `In ${unitName(u0)} passen de ${list(d)} alleen in deze ${n} vakjes. Die vakjes zijn voor hen gereserveerd, dus andere notities daar kunnen weg.`;
    }
    case 'x-wing':
    case 'swordfish': {
      const n = s.technique === 'x-wing' ? 2 : 3;
      const base = s.units.slice(0, n), cross = s.units.slice(n);
      const kind = unitKind(base[0]) === 'rij' ? 'rijen' : 'kolommen';
      const other = kind === 'rijen' ? 'kolommen' : 'rijen';
      return `In de ${kind} ${list(base.map((u) => (u < 9 ? u + 1 : u - 8)))} kan de ${d[0]} alleen in dezelfde ${n} ${other} staan. Die ${other} krijgen hun ${d[0]} dus uit deze ${kind}, en elders in ${list(cross.map(unitName))} kan de ${d[0]} weg.`;
    }
    case 'xy-wing': {
      return 'Het middelste vakje heeft maar twee opties, en welke het ook wordt: één van de twee ‘vleugels’ wordt dan het gedeelde cijfer. Vakjes die beide vleugels zien, kunnen dat cijfer dus niet zijn.';
    }
    case 'xyz-wing':
      return 'Het spilvakje en zijn twee vleugels delen één cijfer. Eén van deze drie wordt dat cijfer altijd, dus vakjes die alle drie zien kunnen het niet zijn.';
    default:
      return '';
  }
}

// Na een eliminatie zeggen we wat er echt gebeurde: óf het vakje heeft nog maar
// één kandidaat, óf het cijfer kan in die rij, kolom of dat blok nog maar op één plek.
function placementOutro(placing, viaElimination, rng) {
  const cheer = pick(['Goed zo! ✨', 'Zie je wel, je kunt het 💛', 'Hop, die staat!', 'Mooi zo 🌼'], rng);
  const { digit } = placing.place;
  if (!viaElimination) return `Hier hoort een ${digit}. ${cheer}`;
  if (placing.technique === 'hidden-single') return `Daardoor kan de ${digit} in ${unitName(placing.units[0])} nog maar op één plek: hier. ${cheer}`;
  return `Daardoor blijft voor dit vakje alleen de ${digit} over. ${cheer}`;
}

// Hooguit 3 hints per puzzel (een hint is de hele reeks van drie stappen).
export const MAX_HINTS = 3;
export const hintsLeft = (game) => Math.max(0, MAX_HINTS - (game?.hints || 0));

const regionCells = (units) => [...new Set(units.flatMap((u) => UNITS[u]))];

export function getHint(game, rng = Math.random, { known = [] } = {}) {
  const { values, solution, notes } = game;

  // 1) Eerst eventuele foutjes rechtzetten — anders klopt de rest ook niet.
  const wrong = values.findIndex((v, i) => v && v !== solution[i]);
  if (wrong >= 0) {
    const box = 18 + boxOf(wrong);
    return {
      kind: 'mistake',
      technique: 'Foutje',
      stages: [
        { text: `Hmm, in ${unitName(box)} is iets niet helemaal goed gegaan, ${nickname(rng)}. Kijk nog eens?`, units: [box], cells: [] },
        { text: `Dit vakje klopt niet: er moet een ander cijfer staan. Geeft niks, dat gebeurt de besten 💛`, units: [box], cells: [wrong] },
        { text: 'Ik heb hem voor je weggehaald. Op naar de volgende!', units: [], cells: [wrong] },
      ],
      action: { type: 'erase', cell: wrong },
    };
  }

  // 2) Notities waarin het goede cijfer is weggestreept, zetten je op het verkeerde been.
  const badNote = notes.findIndex((n, i) => n && !values[i] && !(n & bit(solution[i])));
  if (badNote >= 0) {
    return {
      kind: 'notes',
      technique: 'Notitie',
      stages: [
        { text: `Kijk eens naar de notities in ${unitName(18 + boxOf(badNote))}, ${nickname(rng)}.`, units: [18 + boxOf(badNote)], cells: [] },
        { text: 'In dit vakje heb je per ongeluk het juiste cijfer weggestreept. Daardoor raak je straks in de knoop.', units: [], cells: [badNote] },
        { text: 'Ik heb de notitie voor je teruggezet ✏️', units: [], cells: [badNote], digit: solution[badNote] },
      ],
      action: { type: 'note', cell: badNote, digit: solution[badNote] },
    };
  }

  // 3) De volgende logische stap zoeken, op basis van de ingevulde cijfers én
  //    haar notities: alleen de stappen die nog echt nodig zijn.
  const grid = values.slice();
  const raw = computeCandidates(grid);
  const cands = raw.slice();
  // Wat ze al heeft weggestreept, hoeft de hint niet nog eens uit te leggen: waar
  // ze notities heeft, rekenen we met haar notities. Die bevatten hier altijd het
  // goede cijfer (dat is hierboven bij 2 gecontroleerd), dus dit blijft kloppen.
  for (let i = 0; i < 81; i++) if (!grid[i] && notes[i]) cands[i] &= notes[i];
  const chain = [];
  let placing = null;
  for (let k = 0; k < 12; k++) {
    const s = findStep(grid, cands, 4);
    if (!s) break;
    if (s.place) { placing = s; break; }
    chain.push(s);
    applyStep(grid, cands, s);
  }

  if (placing && !chain.length) {
    // Is dit enkeltje er pas dankzij haar eigen wegstreepwerk? Dan zeggen we dat.
    const { cell, digit } = placing.place;
    const viaNotes = placing.technique === 'naked-single' ? raw[cell] !== cands[cell]
      : placing.technique === 'hidden-single' ? UNITS[placing.units[0]].filter((i) => raw[i] & bit(digit)).length > 1
        : false;
    return {
      kind: 'step',
      id: placing.technique, // voor het Techniekenboekje (ontdekt bij stap 2)
      technique: TECHNIQUES[placing.technique].name,
      stages: [
        { text: lookHere(placing.units.slice(0, 1), rng), units: placing.units.slice(0, 1), cells: [] },
        {
          text: explain(placing, viaNotes),
          id: placing.technique,
          tech: TECHNIQUES[placing.technique].name,
          units: placing.units.slice(0, 1),
          cells: placing.technique === 'naked-single' ? [placing.place.cell] : [],
          digit: placing.technique === 'hidden-single' ? placing.place.digit : null,
        },
        { text: placementOutro(placing, false, rng), units: [], cells: [placing.place.cell] },
      ],
      action: { type: 'place', ...placing.place },
    };
  }

  if (placing && chain.length) {
    // Elke wegstreepstap krijgt zijn eigen uitleg, in de volgorde waarin ze nodig
    // zijn: niets gaat stilletjes. De "les" (de naam van de hint) is de zwaarste
    // techniek uit de keten; bij even zware eerst een die nog niet in haar boekje
    // staat, en anders de eerste (die maakt de volgende meestal mogelijk).
    const hardest = Math.max(...chain.map((st) => st.level));
    const top = chain.map((st, k) => k).filter((k) => chain[k].level === hardest);
    const mainIndex = top.find((k) => !known.includes(chain[k].technique)) ?? top[0];
    const main = chain[mainIndex];
    const elims = chain.flatMap((s) => s.eliminations);
    // Waar ze moet kijken: de eerste stap, plus de rij, kolom of het blok van het vakje dat het wordt.
    const look = [...new Set([...chain[0].units.slice(0, 2), placing.units[0]])];
    const n = chain.length;
    const steps = chain.map((s, k) => {
      const name = TECHNIQUES[s.technique].name;
      const lead = n === 1 ? `${name}! `
        : k === 0 ? `Er zijn ${n} stapjes nodig; we doen ze één voor één. Eerst: ${name}! `
          : k === n - 1 ? `En als laatste: ${name}! `
            : chain[k - 1].technique === s.technique ? `Nog een keer ${name}! ` : `Dan: ${name}! `;
      return {
        text: lead + explain(s),
        id: s.technique,
        tech: name,
        units: s.units,
        cells: s.cells,
        digit: s.digits.length === 1 ? s.digits[0] : null,
        // Wat in eerdere stappen al weg mocht, blijft doorgestreept.
        strike: chain.slice(0, k + 1).flatMap((st) => st.eliminations),
      };
    });
    return {
      kind: 'step',
      id: main.technique,
      technique: TECHNIQUES[main.technique].name,
      stages: [
        { text: lookHere(look, rng), units: look, cells: [] },
        ...steps,
        { text: placementOutro(placing, true, rng), units: [], cells: [placing.place.cell] },
      ],
      action: { type: 'place', ...placing.place, eliminations: elims },
    };
  }

  // 4) Vangnet: logisch te pittig voor onze technieken. Dan krijgt ze er eentje cadeau.
  let best = -1, bestN = 10;
  for (let i = 0; i < 81; i++) {
    if (values[i]) continue;
    let n = 0;
    for (let d = 1; d <= 9; d++) if (cands[i] & bit(d)) n++;
    if (n < bestN) { best = i; bestN = n; }
  }
  if (best < 0) return null;
  const peers = [rowOf(best), 9 + colOf(best), 18 + boxOf(best)];
  return {
    kind: 'reveal',
    technique: 'Cadeautje',
    stages: [
      { text: `Deze is echt pittig, ${nickname(rng)}! Kijk eens naar dit vakje.`, units: peers, cells: [best] },
      { text: `Hier zijn nog maar ${bestN} cijfers mogelijk. Probeer in gedachten wat er gebeurt als je er eentje kiest.`, units: peers, cells: [best] },
      { text: `Ik verklap ‘m: hier hoort een ${solution[best]} 🎁`, units: [], cells: [best] },
    ],
    action: { type: 'place', cell: best, digit: solution[best] },
  };
}

// Voor de UI: alle vakjes die bij de regio van een stap horen.
export const stageCells = (stage) => regionCells(stage.units || []);

