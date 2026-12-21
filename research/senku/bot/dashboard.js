import { ReplayPlayer } from './replay-player.js';

const $ = (id) => document.getElementById(id);
const colors = ['#8ce5b5', '#b7a3ff', '#f6c37c', '#83d6ed', '#f58d9b'];
const percent = (value) => value == null ? '—' : `${(value * 100).toFixed(1)}%`;
const decimal = (value) => value == null ? '—' : value.toFixed(1);
const format = (value) => new Intl.NumberFormat().format(value);
const element = (tag, text, className) => { const node = document.createElement(tag); if (text != null) node.textContent = text; if (className) node.className = className; return node; };
const svgNode = (tag, attributes = {}) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node; };
let state, selectedId, selectedDetail, selectedAtGeneration = -1, optionKey = '', rates = [];
let replayHistoryCount = -1, replayLoading = false, previousReplayFrame = null;
const selectedGenes = new Set(['queen', 'kingThreat']);
const comparedGenomes = new Map();
let geneOptionsKey = '';
const geneColors = ['#8ce5b5', '#b7a3ff', '#f6c37c', '#83d6ed', '#f58d9b', '#e3dc81', '#e9a1e2', '#75bdff', '#b5c77d', '#edaa75', '#acb6ff'];

/** Dependency-free SVG charts keep their data and tooltips available offline. */
function chart(id, series, { min = 0, max = 1, suffix = '%', precision = 1, steps = false, events = [], empty = 'The first generation is being evaluated. Live match totals are updating above.' } = {}) {
  const container = $(id); container.replaceChildren();
  const populated = series.some((entry) => entry.points.some((p) => p.y != null));
  if (!populated) { container.append(element('div', empty, 'chart-empty')); return; }
  const width = Math.max(280, container.clientWidth), height = id === 'champion-gene-chart' ? 320 : container.clientHeight;
  const number = (value) => value == null ? '—' : value.toFixed(precision);
  const padding = { left: suffix === ' gene' ? 58 : 44, right: 15, top: id === 'champion-gene-chart' ? 32 : series.length > 3 ? 55 : 38, bottom: 30 };
  const plotWidth = width - padding.left - padding.right, plotHeight = height - padding.top - padding.bottom;
  const generations = [...new Set([...series.flatMap((entry) => entry.points.map((p) => p.x)), ...events.map((event) => event.generation)])].sort((a, b) => a - b);
  const minimumX = Math.min(...generations), maximumX = Math.max(minimumX + 1, ...generations);
  const x = (v) => padding.left + (v - minimumX) / (maximumX - minimumX) * plotWidth;
  const y = (v) => padding.top + plotHeight * (1 - (v - min) / (max - min));
  const svg = svgNode('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': series.map((entry) => entry.name).join(', ') });
  for (let tick = 0; tick <= 4; tick++) {
    const value = min + (max - min) * tick / 4;
    svg.append(svgNode('line', { x1: padding.left, y1: y(value), x2: width - padding.right, y2: y(value), stroke: '#26323e', 'stroke-dasharray': tick ? '3 5' : '0' }));
    const label = svgNode('text', { x: padding.left - 10, y: y(value) + 3, 'text-anchor': 'end', fill: '#8d9baa', 'font-size': 9 });
    label.textContent = suffix === '%' ? `${Math.round(value * 100)}%` : value.toFixed(Math.min(precision, 2)); svg.append(label);
  }
  const stride = Math.max(1, Math.ceil(generations.length / 8));
  for (const generation of generations.filter((_, index) => index % stride === 0 || index === generations.length - 1)) {
    const label = svgNode('text', { x: x(generation), y: height - 8, 'text-anchor': 'middle', fill: '#8d9baa', 'font-size': 9 });
    label.textContent = `G${generation}`; svg.append(label);
  }
  const legend = element('div', null, 'chart-legend');
  series.forEach((entry, index) => {
    const color = entry.color ?? colors[index % colors.length];
    const legendEntry = element('span'); const dot = element('i', null, 'legend-dot'); dot.style.backgroundColor = color;
    legendEntry.append(dot, document.createTextNode(entry.name)); legend.append(legendEntry);
    let path = '', continuing = false;
    for (const point of entry.points) {
      if (point.y == null) { continuing = false; continue; }
      path += continuing && steps ? `H${x(point.x)} V${y(point.y)} ` : `${continuing ? 'L' : 'M'}${x(point.x)},${y(point.y)} `; continuing = true;
      const circle = svgNode('circle', { cx: x(point.x), cy: y(point.y), r: entry.points.length < 50 ? 3 : 1.6, fill: color });
      const title = svgNode('title'); title.textContent = `G${point.x} · ${entry.name}: ${suffix === '%' ? percent(point.y) : number(point.y)}${point.label ? ` · ${point.label}` : ''}`;
      circle.append(title); svg.append(circle);
    }
    svg.append(svgNode('path', { d: path, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-dasharray': entry.dashed ? '5 4' : 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'chart-series' }));
  });
  for (const event of events) {
    const marker = svgNode('g', { class: 'training-event', 'data-generation': event.generation, role: 'img', 'aria-label': `G${event.generation}: ${event.description}` });
    const title = svgNode('title'); title.textContent = `G${event.generation} · ${event.description} · ${event.at}`;
    marker.append(title, svgNode('line', { x1: x(event.generation), x2: x(event.generation), y1: padding.top, y2: height - padding.bottom, stroke: '#f6c37c', 'stroke-width': 2, 'stroke-dasharray': '5 4' }));
    const label = svgNode('text', { x: x(event.generation), y: padding.top - 8, fill: '#f6c37c', 'font-size': 9, 'text-anchor': x(event.generation) > width / 2 ? 'end' : 'start' });
    label.textContent = event.label ?? (event.type === 'evaluation-protocol' ? 'Evaluation change' : event.type?.includes('promotion') ? 'Promotion change' : 'Training change'); marker.append(label);
    marker.addEventListener('click', (event) => event.stopPropagation()); svg.append(marker);
  }
  const guide = svgNode('line', { y1: padding.top, y2: height - padding.bottom, stroke: '#7b8fa3', visibility: 'hidden', 'stroke-dasharray': '3 4' }); svg.append(guide);
  const tip = element('div', null, 'chart-tip'); tip.hidden = true;
  svg.addEventListener('pointermove', (event) => {
    const rect = svg.getBoundingClientRect(), relative = event.clientX - rect.left;
    const generation = generations.reduce((closest, candidate) => Math.abs(x(candidate) - relative) < Math.abs(x(closest) - relative) ? candidate : closest, generations[0]);
    guide.setAttribute('x1', x(generation)); guide.setAttribute('x2', x(generation)); guide.setAttribute('visibility', 'visible');
    tip.textContent = `Generation ${generation}\n${series.map((entry) => {
      const value = entry.points.find((point) => point.x === generation)?.y;
      const point = entry.points.find((point) => point.x === generation);
      return `${entry.name}: ${suffix === '%' ? percent(value) : number(value)}${point?.label ? ` · ${point.label}` : ''}`;
    }).join('\n')}`;
    tip.hidden = false; tip.style.left = `${Math.max(0, Math.min(relative + 10, width - tip.offsetWidth - 5))}px`; tip.style.top = '50px';
  });
  svg.addEventListener('pointerleave', () => { guide.setAttribute('visibility', 'hidden'); tip.hidden = true; });
  if (id === 'fitness-chart') {
    svg.style.cursor = 'pointer';
    svg.addEventListener('click', (event) => {
      if (replayLoading) return;
      const relative = event.clientX - svg.getBoundingClientRect().left;
      const generation = generations.reduce((closest, candidate) => Math.abs(x(candidate) - relative) < Math.abs(x(closest) - relative) ? candidate : closest, generations[0]);
      $('replay-generation').value = generation; loadReplay();
    });
  }
  container.append(svg, legend, tip);
}

// Count distinct population generations by immutable ID across the entire run.
function genomePresence() {
  const entries = new Map();
  const visit = (genome, generation, stats) => {
    let entry = entries.get(genome.id);
    if (!entry) {
      entry = { ...genome, generation: genome.generation ?? generation, generations: new Set(), first: generation, last: generation };
      entries.set(genome.id, entry);
    }
    entry.generations.add(generation);
    entry.first = Math.min(entry.first, generation);
    if (generation >= entry.last) { entry.last = generation; entry.stats = stats; }
  };
  for (const step of state.history) for (const genome of step.genomes) visit(genome, step.generation, genome);
  for (const genome of state.population) visit(genome, state.generation, genome.stats);
  return [...entries.values()].map(({ generations, ...entry }) => ({ ...entry, presence: generations.size }))
    .sort((a, b) => b.presence - a.presence || a.first - b.first || a.id.localeCompare(b.id));
}

function renderCharts() {
  if (!state?.history) return;
  const history = state.history.slice(-120);
  const points = (key, entries = history) => entries.map((g) => ({ x: g.generation, y: g[key] }));
  // The learning curve always spans the complete run, starting at G0.
  chart('fitness-chart', [{ name: 'Population best', points: points('best', state.history) }, { name: 'Population mean', points: points('mean', state.history) }, { name: 'Leading champion vs DOGG', points: points('benchmark', state.history) }], { events: state.trainingEvents ?? [] });
  renderChampionGenes(); renderChampionSurvival(); renderMiniChoices();
  $('defense-learning').hidden=state.config.mode==='no-defense';
  if(state.config.mode!=='no-defense')chart('defense-chart', [{name:'Attacks stopped by guards',points:points('blockRate')}]);
  chart('length-chart', [{ name: 'Mean rounds to capture', points: points('avgCaptureRounds') }], { max: 50, suffix: ' rounds' });
  chart('outcomes-chart', [
    { name: 'Single king capture', points: history.map((g) => ({ x: g.generation, y: 1 - g.unfinished - g.doubleCaptures - (g.repetition ?? 0) })) },
    { name: 'Unfinished at 50', points: points('unfinished'), color: colors[2] },
    { name: 'Both kings captured', points: points('doubleCaptures'), color: colors[1] },
    { name: 'Threefold repetition', points: points('repetition'), color: colors[3] },
  ]);
  const mostPresent = $('genome-view').value === 'presence';
  const leaders = mostPresent ? genomePresence() : state.population;
  const genomeHistory = mostPresent ? state.history : history;
  const ids = [...new Set([selectedId, ...leaders.map((g) => g.id)])].filter(Boolean).slice(0, 5);
  const names = new Map([...state.history.flatMap((g) => g.genomes), ...state.population, state.championGenome, selectedDetail].filter(Boolean).map((g) => [g.id, g.name]));
  chart('genome-chart', ids.map((id) => ({ name: names.get(id) ?? id, points: genomeHistory.map((g) => ({ x: g.generation, y: g.genomes.find((genome) => genome.id === id)?.score ?? null })) })),
    { empty: 'Individual genome histories appear after the first completed generation.' });
}


function renderChampionGenes() {
  const genes = Object.keys(state.championGenome.weights);
  const choices = $('gene-choices');
  if (!choices.children.length) for (const [index, gene] of genes.entries()) {
    const label = element('label', null, 'gene-choice');
    const input = element('input'); input.type = 'checkbox'; input.value = gene; input.checked = selectedGenes.has(gene);
    input.addEventListener('change', () => { input.checked ? selectedGenes.add(gene) : selectedGenes.delete(gene); renderChampionGenes(); });
    const dot = element('i', null, 'legend-dot'); dot.style.backgroundColor = geneColors[index];
    label.append(input, dot, document.createTextNode(gene)); choices.append(label);
  }
  const catalog = new Map([...(state.championGenomes ?? []), ...state.population, state.championGenome, selectedDetail, ...comparedGenomes.values()].filter(Boolean).map((genome) => [genome.id, genome]));
  const options = [...catalog.values()].sort((a, b) => a.name.localeCompare(b.name));
  const key = options.map((genome) => genome.id).join('|');
  if (key !== geneOptionsKey) {
    geneOptionsKey = key;
    $('gene-genomes').replaceChildren(...options.map((genome) => {
      const option = element('option', genome.name); option.value = genome.id; option.selected = comparedGenomes.has(genome.id); return option;
    }));
  }
  $('gene-add-inspected').disabled = !selectedDetail;
  const champions = new Map((state.championGenomes ?? []).map((genome) => [genome.id, genome]));
  champions.set(state.championGenome.id, state.championGenome);
  const history = [...state.history.map((step) => ({ generation: step.generation, genome: champions.get(step.champion) })), { generation: state.generation, genome: state.championGenome }];
  const series = [];
  for (const gene of genes.filter((gene) => selectedGenes.has(gene))) {
    const color = geneColors[genes.indexOf(gene)];
    if ($('gene-show-champion').checked) series.push({ name: `Champion · ${gene}`, color, points: history.map(({ generation, genome }) => ({ x: generation, y: genome?.weights[gene] ?? null, label: genome?.name })) });
    for (const genome of comparedGenomes.values()) series.push({ name: `${genome.name} · ${gene}`, color, dashed: true, points: history.map(({ generation }) => ({ x: generation, y: generation >= genome.generation ? genome.weights[gene] : null })) });
  }
  const values = series.flatMap((entry) => entry.points.map((point) => point.y)).filter((value) => value != null);
  const min = values.reduce((minimum, value) => Math.min(minimum, value), 0);
  const max = values.reduce((maximum, value) => Math.max(maximum, value), 1);
  chart('champion-gene-chart', series, { min, max: max === min ? min + 1 : max, suffix: ' gene', precision: 5, steps: true, events: state.trainingEvents ?? [], empty: 'Select genes and either the champion history or comparison genomes.' });
  $('training-changes').replaceChildren(...(state.trainingEvents ?? []).map((event) => element('p', `G${event.generation}: ${event.description}`, 'caption')));
}

async function selectGenome(id) {
  if ($('genome-view').value === 'champion' && id !== state.championGenome.id) $('genome-view').value = 'current';
  if (selectedDetail?.id !== id) { selectedDetail = null; $('genome-detail').replaceChildren(element('p', 'Loading genome…', 'muted')); }
  selectedId = id; $('genome-select').value = id;
  try {
    const response = await fetch(`/api/genome?id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error('Genome details are not ready yet.');
    const detail = await response.json();
    if (selectedId !== id) return;
    selectedDetail = detail; selectedAtGeneration = state.generation; renderDetail(); renderPopulation(); renderCharts();
  } catch (error) { if (selectedId === id) $('genome-detail').replaceChildren(element('p', error.message, 'muted')); }
}

function genomeButton(genome) {
  const button = element('button', genome.name, 'genome-link'); button.title = genome.id;
  button.addEventListener('click', () => selectGenome(genome.id)); return button;
}

function renderDetail() {
  if (!selectedDetail) return;
  const detail = selectedDetail, panel = $('genome-detail'); panel.replaceChildren();
  panel.append(element('h3', detail.name), element('code', detail.id));
  panel.append(element('p', detail.generation < 0 ? 'Fixed reference bot' : `Born in generation ${detail.generation} · weights remain immutable`, 'caption'));
  if (detail.id === state.championGenome.id) {
    const benchmark = state.championBenchmark;
    panel.append(element('p', 'CURRENT CHAMPION', 'caption'));
    panel.append(element('p', benchmark
      ? `Baseline benchmark: ${percent(benchmark.score)} · ${benchmark.games} games · W ${benchmark.wins} · L ${benchmark.losses} · D ${benchmark.draws} · U ${benchmark.unfinished}`
      : 'Baseline benchmark pending.', 'muted'));
  }
  const parents = element('div', null, 'parents');
  if (!detail.ancestry.length) parents.append(element('small', 'Founder · no parents'));
  for (const parent of detail.ancestry) if (parent) parents.append(genomeButton(parent));
  panel.append(element('p', 'PARENTS · click to follow the lineage', 'caption'), parents);
  const ranges = { pawn: [0.4, 2.5], knight: [1, 7], bishop: [1, 7], rook: [2, 11], queen: [4, 20], center: [-0.5, 1], advance: [-0.4, 1.5], pursuit: [-1, 4], frozen: [0, 4], kingThreat: [0, 14], shelter: [-0.5, 2] };
  for (const [name, value] of Object.entries(detail.weights)) {
    const row = element('div', null, 'gene-row'), track = element('div', null, 'gene-track'), bar = element('span');
    const [min, max] = ranges[name]; bar.style.width = `${100 * (value - min) / (max - min)}%`; track.append(bar);
    row.append(element('span', name), track, element('strong', value.toFixed(5))); panel.append(row);
  }
}

function renderPopulation() {
  const presence = genomePresence(), byId = new Map(presence.map((genome) => [genome.id, genome]));
  const mostPresent = $('genome-view').value === 'presence';
  const championView = $('genome-view').value === 'champion';
  const championEntry = byId.get(state.championGenome.id);
  const champion = { ...state.championGenome, stats: championEntry?.stats ?? { games: 0, wins: 0, losses: 0, draws: 0, unfinished: 0, score: null, avgWinRounds: null } };
  const rows = championView ? [champion] : mostPresent ? presence.slice(0, 25) : state.population;
  $('presence-caption').textContent = championView
    ? 'Following the current training champion, including when it has left the population. The table shows its latest league results; its baseline benchmark and exact weights appear alongside.'
    : mostPresent
    ? `Top ${rows.length} of ${presence.length} genomes by distinct generations present, including the current generation. Scores are from each genome’s latest generation. Choose any genome in the dropdown.`
    : 'Presence counts distinct generations across the full run, including the current generation. Scores below are for the current population.';
  const body = $('population-body'); body.replaceChildren();
  for (const genome of rows) {
    const entry = byId.get(genome.id), row = element('tr'); if (genome.id === selectedId) row.className = 'selected';
    const name = element('td');
    const context = championView
      ? genome.generation < 0 ? 'Fixed reference bot · no population league results' : `Born G${genome.generation} · latest league: ${entry ? `G${entry.last}` : 'pending'}`
      : mostPresent ? `G${entry.first}–G${entry.last} · latest: G${entry.last}` : `Born G${genome.generation} · ${genome.stats.games}/${state.benchmarkGamesPerModel ?? 3} baseline games`;
    name.append(genomeButton(genome), element('small', context));
    const stats = genome.stats;
    row.append(name, element('td', entry?.presence ?? 0), element('td', percent(stats.score), 'score-cell'), element('td', `${stats.wins} · ${stats.losses} · ${stats.draws} · ${stats.unfinished}`), element('td', decimal(stats.avgWinRounds)));
    body.append(row);
  }
  let all = [...new Map([...state.history.flatMap((g) => g.genomes), ...state.population, state.championGenome, selectedDetail].filter(Boolean).map((g) => [g.id, g])).values()];
  if (mostPresent) all.sort((a, b) => (byId.get(b.id)?.presence ?? 0) - (byId.get(a.id)?.presence ?? 0) || (byId.get(a.id)?.first ?? Infinity) - (byId.get(b.id)?.first ?? Infinity) || a.id.localeCompare(b.id));
  const labels = all.map((g) => `${g.name}${g.id === state.championGenome.id ? ' · Champion' : ''}${mostPresent ? ` · ${byId.get(g.id)?.presence ?? 0} generations` : ''}`);
  const key = `${mostPresent}|${all.map((g, index) => `${g.id}:${labels[index]}`).join('|')}`;
  if (key !== optionKey) {
    optionKey = key;
    $('genome-select').replaceChildren(...all.map((g, index) => { const option = element('option', labels[index]); option.value = g.id; return option; }));
  }
  $('genome-select').value = selectedId;
}

const symbols = { white: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }, black: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' } };
function renderLive() {
  const live = state.live; if (!live) return;
  $('live-round').textContent = `Round ${live.round} / 50`;
  $('live-start').textContent = live.start;
  $('white-name').textContent = live.white; $('black-name').textContent = live.black;
  $('last-moves').textContent = live.moves.map((move) => `${move.color === 'white' ? 'W' : 'B'}: ${move.san}`).join(' · ');
  const squares = [];
  for (let rank = 8; rank >= 1; rank--) for (let file = 0; file < 8; file++) {
    const square = `${String.fromCharCode(97 + file)}${rank}`;
    const piece = live.position.board.find((p) => p.square === square);
    const cell = element('div', null, `square ${(rank + file) % 2 ? 'dark' : ''}`); cell.title = square;
    if (piece) {
      cell.append(element('span', symbols[piece.color][piece.type], `${piece.color}-piece`));
      cell.title = `${square}: ${piece.color} ${piece.type}`;
      if (piece.frozenUntil >= live.position.round) cell.classList.add('frozen');
    }
    if (live.moves.some((move) => !move.pass && move.to === square)) cell.classList.add('last');
    squares.push(cell);
  }
  $('board').replaceChildren(...squares);
}

// Defenses are already in the resolved round history; never infer private choices.
function renderReplayDefenses(frame, before) {
  const board = $('replay-board'), text = $('replay-defenses');
  text.replaceChildren();
  if (!frame.moves.length) {
    text.append(element('p', 'Defense choices appear with each completed round.', 'caption'));
    return;
  }
  const overlay = svgNode('svg', { viewBox: '0 0 8 8', class: 'replay-guards', 'aria-hidden': 'true' });
  const defs = svgNode('defs'); overlay.append(defs);
  for (const move of frame.moves.filter((attack) => !attack.pass)) {
    const frozen = move.outcome === 'cancelled';
    const color = frozen ? '#80dcff' : move.color === 'white' ? '#e5a528' : '#209dbd';
    const marker = svgNode('marker', { id: `attack-arrow-${move.color}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 3, markerHeight: 3, orient: 'auto-start-reverse' });
    marker.append(svgNode('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: color })); defs.append(marker);
    const x1 = move.from.charCodeAt(0) - 96.5, y1 = 8.5 - Number(move.from[1]);
    const x2 = move.to.charCodeAt(0) - 96.5, y2 = 8.5 - Number(move.to[1]);
    const arrow = svgNode('g', { class: frozen ? 'replay-attack frozen-arrow' : 'replay-attack', 'data-from': move.from, 'data-to': move.to });
    const title = svgNode('title'); title.textContent = `${move.color}: ${move.from}–${move.to}${frozen ? ' · failed attack; attacker freezes next round' : ' · executed attack'}`; arrow.append(title);
    arrow.append(svgNode('line', { x1, y1, x2, y2, stroke: '#0d1117', 'stroke-width': 0.16, opacity: 0.6 }));
    arrow.append(svgNode('line', { x1, y1, x2, y2, stroke: color, 'stroke-width': 0.1, 'stroke-dasharray': frozen ? '0.2 0.13' : 'none', 'marker-end': `url(#attack-arrow-${move.color})`, opacity: 0.85 }));
    if (frozen) {
      const ice = svgNode('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 0.4, fill: '#b7f4ff', stroke: '#163341', 'stroke-width': 0.04, 'paint-order': 'stroke' }); ice.textContent = '❄'; arrow.append(ice);
    }
    overlay.append(arrow);
  }
  for (const move of frame.moves) {
    const side = move.color === 'white' ? 'White' : 'Black', guard = move.defense;
    const line = element('p', null, `defense-choice ${move.color}`);
    if (!guard) { line.textContent = `${side}: defense was not recorded`; text.append(line); continue; }
    if (guard.pass) { line.textContent = `${side}: skipped defense`; text.append(line); continue; }
    const defender = before?.board.find((piece) => piece.id === guard.defenderId);
    const target = before?.board.find((piece) => piece.id === guard.protectedId);
    const survivor = frame.position.board.find((piece) => piece.id === guard.protectedId);
    const names = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
    const cancelled = guard.status === 'cancelled';
    const stopped = !cancelled && frame.moves.some((attack) => attack.color !== move.color && /^Protected (target|square):/.test(attack.reason ?? ''));
    line.textContent = `${side}: ${names[guard.defenderType ?? defender?.type] ?? 'piece'} ${guard.from} protects ${guard.targetKind === 'square' ? 'square' : names[guard.protectedType ?? target?.type] ?? 'piece'} ${guard.to}${survivor && survivor.square !== guard.to ? ` (now ${survivor.square})` : ''}${cancelled ? ` · ${guard.reason ?? 'guard cancelled'}` : stopped ? ' · attack blocked' : ''}`;
    text.append(line);
    const color = cancelled ? '#f58d9b' : move.color === 'white' ? '#8ce5b5' : '#c1afff';
    const marker = svgNode('marker', { id: `guard-arrow-${move.color}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 3, markerHeight: 3, orient: 'auto-start-reverse' });
    marker.append(svgNode('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: color })); defs.append(marker);
    const point = (square) => [square.charCodeAt(0) - 97 + 0.5, 8 - Number(square[1]) + 0.5];
    const [x1, y1] = point(guard.from), [x2, y2] = point(guard.to);
    overlay.append(svgNode('line', { x1, y1, x2, y2, stroke: '#0d1117', 'stroke-width': 0.13, opacity: 0.8 }));
    overlay.append(svgNode('line', { x1, y1, x2, y2, stroke: color, 'stroke-width': 0.07, 'stroke-dasharray': '0.14 0.09', 'marker-end': `url(#guard-arrow-${move.color})` }));
    overlay.append(svgNode('circle', { cx: x1, cy: y1, r: 0.1, fill: color, stroke: '#0d1117', 'stroke-width': 0.04 }));
    const shieldSquare=guard.targetKind === 'square' ? guard.to : survivor?.square;
    if (shieldSquare && !cancelled) {
      const cell = board.children[(8 - Number(shieldSquare[1])) * 8 + shieldSquare.charCodeAt(0) - 97];
      cell.classList.add('guard-protected', `guard-${move.color}`);
      const shield = svgNode('svg', { viewBox: '0 0 20 24', class: 'guard-shield', role: 'img', 'aria-label': `${side} guarded ${guard.targetKind === 'square' ? 'square' : 'piece'}${stopped ? ' · attack blocked' : ''}` });
      shield.append(svgNode('path', { d: 'M2 3 L10 1 L18 3 V11 C18 17 10 23 10 23 S2 17 2 11 Z', fill: color, stroke: '#0d1117', 'stroke-width': 1.5 }));
      const initial = svgNode('text', { x: 10, y: 13, 'text-anchor': 'middle', 'font-size': 9, 'font-weight': 700, fill: '#0d1117' }); initial.textContent = side[0]; shield.append(initial); cell.append(shield);
    }
  }
  board.append(overlay);
}

function renderReplayBoard(frame, animate, speed) {
  const board = $('replay-board'), position = frame.position;
  for (const animation of board.getAnimations({ subtree: true })) animation.cancel();
  const nodes = [], moving = [];
  for (let rank = 8; rank >= 1; rank--) for (let file = 0; file < 8; file++) {
    const square = `${String.fromCharCode(97 + file)}${rank}`;
    const piece = position.board.find((p) => p.square === square);
    const cell = element('div', null, `square ${(rank + file) % 2 ? 'dark' : ''}`); cell.title = square;
    if (piece) {
      const glyph = element('span', symbols[piece.color][piece.type], `${piece.color}-piece`); cell.append(glyph);
      const before = previousReplayFrame?.position.board.find((p) => p.id === piece.id);
      if (before && before.square !== square) moving.push({ glyph, from: before.square, to: square });
      if (piece.frozenUntil >= position.round) cell.classList.add('frozen');
      cell.title = `${square}: ${piece.color} ${piece.type}`;
    }
    if (frame.moves.some((move) => !move.pass && move.to === square)) cell.classList.add('last');
    nodes.push(cell);
  }
  board.replaceChildren(...nodes);
  const frameIndex = replayPlayer.replay?.frames.indexOf(frame) ?? -1;
  renderReplayDefenses(frame, replayPlayer.replay?.frames[frameIndex - 1]?.position);
  if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const unit = board.clientWidth / 8, duration = Math.min(500, 800 / speed);
    const offset = (from, to) => [(from.charCodeAt(0) - to.charCodeAt(0)) * unit, (Number(to[1]) - Number(from[1])) * unit];
    for (const { glyph, from, to } of moving) {
      const [x, y] = offset(from, to);
      glyph.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }], { duration, easing: 'ease-in-out' });
    }
    for (const lost of previousReplayFrame?.position.board.filter((p) => !position.board.some((piece) => piece.id === p.id)) ?? []) {
      const move = frame.moves.find((m) => m.color === lost.color && m.from === lost.square && m.outcome === 'captured');
      const target = move?.to ?? lost.square;
      const ghost = element('div', symbols[lost.color][lost.type], `replay-ghost ${lost.color}-piece`);
      ghost.style.left = `${(lost.square.charCodeAt(0) - 97) * unit}px`; ghost.style.top = `${(8 - Number(lost.square[1])) * unit}px`;
      ghost.style.width = `${unit}px`; ghost.style.height = `${unit}px`; board.append(ghost);
      const [x, y] = offset(target, lost.square);
      ghost.animate([{ opacity: 1, transform: 'translate(0, 0)' }, { opacity: 0, transform: `translate(${x}px, ${y}px)` }], { duration, easing: 'ease-in-out' }).finished.then(() => ghost.remove()).catch(() => ghost.remove());
    }
  }
  previousReplayFrame = frame;
}

const replayPlayer = new ReplayPlayer({ onFrame: (frame, { index, playing, animate, replay }) => {
  renderReplayBoard(frame, animate, replayPlayer.speed);
  $('replay-name').textContent = replay.genome.name;
  $('replay-id').textContent = replay.genome.id;
  $('replay-context').textContent = `${replay.exhibitionKind === 'champion' ? 'Champion after mini league' : 'Best league genome'} at G${replay.generation} · ${replay.start.name} · seed ${replay.seed}`;
  $('replay-round-label').textContent = `Round ${index} / ${replay.rounds}`;
  $('replay-scrub').max = replay.rounds; $('replay-scrub').value = index;
  $('replay-scrub').disabled = replayLoading;
  $('replay-prev').disabled = replayLoading || index === 0;
  $('replay-next').disabled = replayLoading || index === replay.rounds;
  $('replay-play').disabled = replayLoading;
  $('replay-play').textContent = playing ? 'Pause replay' : index === replay.rounds ? 'Replay game' : 'Play';
  const end = index === replay.rounds;
  $('replay-status').textContent = end ? replay.kind === 'unfinished' ? `Unfinished · ${replay.maxRounds}-round limit reached` : replay.kind === 'threefold-repetition' ? 'Draw · threefold repetition' : replay.kind === 'double-capture' ? 'Draw · both kings captured' : `${replay.winner === 'white' ? 'White' : 'Black'} wins · king captured` : playing ? 'Playing both moves simultaneously' : 'Playback paused';
  $('replay-moves').replaceChildren(...frame.moves.map((move) => element('p', `${move.color === 'white' ? 'White' : 'Black'}: ${move.san} · ${/^Protected (target|square):/.test(move.reason ?? '') ? 'blocked by defense · frozen next round' : move.outcome}`)));
} });

async function loadReplay() {
  if (replayLoading || !$('replay-generation').value) return;
  const seed = Number($('replay-seed').value);
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) { $('replay-loading').textContent = 'Choose a seed from 0 to 4294967295.'; return; }
  replayPlayer.pause(); replayLoading = true;
  $('replay-load').disabled = true; $('replay-generation').disabled = true;
  for (const id of ['replay-play', 'replay-prev', 'replay-next', 'replay-scrub']) $(id).disabled = true;
  $('replay-loading').textContent = 'Preparing a 50-round exhibition…';
  try {
    const response = await fetch(`/api/replay?generation=${encodeURIComponent($('replay-generation').value)}&seed=${seed}`);
    const replay = await response.json();
    if (!response.ok) throw new Error(replay.error);
    previousReplayFrame = null; replayLoading = false; replayPlayer.load(replay); replayPlayer.play();
    $('replay-loading').textContent = '';
  } catch (error) { $('replay-loading').textContent = error.message; }
  finally {
    replayLoading = false; $('replay-load').disabled = false; $('replay-generation').disabled = false;
    if (replayPlayer.replay) replayPlayer.emit(false);
  }
}

function renderReplayChoices() {
  if (state.history.length === replayHistoryCount) return;
  replayHistoryCount = state.history.length;
  const selected = $('replay-generation').value;
  $('replay-generation').replaceChildren(...state.history.slice().reverse().map((entry) => {
    const option = element('option', `G${entry.generation} · ${entry.bestGenomeName ?? entry.genomes[0].name}`); option.value = entry.generation; return option;
  }));
  if (state.history.some((entry) => String(entry.generation) === selected)) $('replay-generation').value = selected;
  $('replay-generation').disabled = replayLoading || !state.history.length;
  $('replay-load').disabled = replayLoading || !state.history.length;
  if (state.status !== 'archived' && !replayPlayer.replay && !replayLoading && state.history.length) loadReplay();
}

function renderRecent() {
  const names = new Map([...state.population, ...state.history.flatMap((g) => g.genomes), state.championGenome].map((g) => [g.id, g.name]));
  for(const g of [...(state.baselinePool??[]),...(state.championPool??[]),...(state.possibleChampionPool??[])])names.set(g.id,g.name);
  $('recent-matches').replaceChildren(...state.recentMatches.slice(0, 12).map((match) => {
    const row = element('div', null, 'recent-row'), info = element('div');
    info.append(element('strong', `${names.get(match.white) ?? match.white.split('/').pop()} vs ${names.get(match.black) ?? match.black.split('/').pop()}`), element('small', `G${match.generation} · ${match.phase} · ${match.rounds} rounds`));
    const text = match.kind === 'unfinished' ? '50-round limit' : match.kind === 'threefold-repetition' ? 'Threefold · draw' : match.kind === 'double-capture' ? 'Double capture · draw' : `${match.winner === 'white' ? 'White' : 'Black'} captures king`;
    row.append(info, element('span', text, `outcome ${match.winner ? 'capture' : ''}`)); return row;
  }));
}

function renderLeague() {
  const list=(id,models,baseline=false)=>$(id).replaceChildren(...models.map(g=>{
    const row=element('p','', 'caption');const button=element('button',g.name,'genome-link');button.addEventListener('click',()=>selectGenome(g.id));row.append(button,document.createTextNode(` · ${baseline ? `fixed depth ${g.searchDepth ?? 3}` : `baseline ${percent(g.benchmark?.score)}`} · ${g.id}`));return row;
  }));
  list('champion-pool',state.championPool??[]);list('possible-pool',state.cyclePhase==='mini-league'?state.activeChallengers??[]:state.possibleChampionPool??[]);list('baseline-pool',state.baselinePool??[],true);
  $('queue-count').textContent=state.cyclePhase==='mini-league'?'Five challengers competing in the mini league':`Possible champions · ${state.possibleChampions?.length??0} / 5`;
  $('tournament-status').textContent=`${state.tournaments?.length??0} mini leagues completed · ${state.qualificationHistory?.length??0} candidates tested · current phase: ${state.evaluation?.phase??state.status}`;
  const latest=state.tournaments?.at(-1), host=$('tournament-results');host.replaceChildren();
  if(latest){
    const names=new Map([...(state.championGenomes??[]),...(state.possibleChampionPool??[]),...state.population].map(g=>[g.id,g.name]));
    const table=element('table'),head=element('thead'),header=element('tr');
    for(const text of ['Model','Score','W · L · D · U','Next champion'])header.append(element('th',text));head.append(header);table.append(head);
    const body=element('tbody');
    for(const entry of latest.standings){const row=element('tr');for(const text of [names.get(entry.id)??entry.id,percent(entry.stats.score),`${entry.stats.wins} · ${entry.stats.losses} · ${entry.stats.draws} · ${entry.stats.unfinished}`,latest.selected.includes(entry.id)?'✓':'—'])row.append(element('td',text));body.append(row);}
    table.append(body);host.append(table);
  }

}
function render() {
  const total = state.total;
  $('connection').textContent = state.status === 'paused' ? 'Paused · saved' : state.status === 'running' ? 'Live · on this PC' : state.status;
  $('connection').className = 'online';
  $('pause').disabled = !['running', 'paused'].includes(state.status);
  $('pause').textContent = state.status === 'paused' ? 'Resume training' : 'Pause training';
  $('games').textContent = format(total.matches); $('rounds').textContent = `${format(total.rounds)} simultaneous rounds`;
  $('benchmark').textContent = percent(state.championBenchmark?.score);
  $('champion-name').textContent = `${state.championGenome.name} · ${state.championBenchmark?.games ?? 0} benchmark games`;
  $('capture-rounds').textContent = total.kingCaptures ? decimal(total.captureRounds / total.kingCaptures) : '—';
  $('capture-count').textContent = `${format(total.kingCaptures)} single-king captures · ${format(total.doubleCaptures)} double captures · ${format(total.repetitionDraws ?? 0)} repetition draws`;
  $('defense-blocks').textContent = format(total.defenseBlocks ?? 0);
  $('guard-cancellations').textContent = format(total.defenseCancellations ?? 0);
  $('guard-count').textContent = `${format(total.defensesUsed ?? 0)} guards chosen`;
  $('guard-block-rate').textContent = total.decisions ? percent((total.defenseBlocks ?? 0) / total.decisions) : '—';
  $('unfinished').textContent = total.matches ? percent(total.unfinished / total.matches) : '—';
  $('generation-label').textContent = `Generation ${state.generation} · ${state.cyclePhase === 'mini-league' ? 'MINI LEAGUE' : state.cyclePhase === 'calibration' ? 'Champion calibration' : 'Searching for five candidates'}`;
  $('run-config').textContent = state.status === 'archived' ? `${state.config.population} genomes · training stopped · ${state.config.maxRounds}-round historical cap` : `${state.config.family ?? 'SENKU'} · ${state.config.population} genomes · depth ${state.config.depth ?? 1} · ${state.config.maxRounds}-round cap · ${state.config.parallelGames ?? 3} parallel games · root ${state.config.candidates}, continuations ${state.config.continuationCandidates ?? 2}`;
  const progress = state.evaluation, mini=progress?.phase==='tournament', calibration=progress?.phase==='calibration';
  const done=mini||calibration?progress.phaseDone:progress?.done??0;
  const scheduled=mini||calibration?progress.phaseTotal:progress?.scheduled??0;
  $('games-progress-heading').textContent=mini?'Mini-league games':calibration?'Champion calibration games':'Candidate-search games';
  $('progress').style.width=`${scheduled?100*done/scheduled:0}%`;
  $('progress-label').textContent=mini?`${done} / 90 games · all ${state.config.parallelGames} workers dedicated to the mini league`
    :calibration?`${done} / ${scheduled} calibration games`
    :`${done} / ${scheduled} scheduled candidate games · ${progress?.completedModels??0} models processed · batch ${(progress?.candidateBatch??0)+1}`;
  $('games-progress-bar').setAttribute('aria-valuemax',String(Math.max(1,scheduled)));
  $('games-progress-bar').setAttribute('aria-valuenow',String(done));
  const possibleCount=mini?5:state.possibleChampions?.length??0;
  $('possible-champions-count').textContent=`${possibleCount} / 5`;
  $('possible-champions-progress').style.width=`${Math.min(5,possibleCount)*20}%`;
  $('possible-champions-bar').setAttribute('aria-valuenow',String(Math.min(5,possibleCount)));
  $('possible-champions-hint').textContent=mini?'Five admitted candidates are competing · candidate games are stopped':'Five candidates trigger the mini league; the next generation starts with an empty queue';
  $('generation-count').textContent = state.history.length ? `Full history · G${state.history[0].generation}–G${state.history.at(-1).generation}` : '0 generations evaluated';
  $('run-id').textContent = `Run ${state.runId}`; $('save-info').textContent = `Saved locally · ${state.dataDir}`;
  const now = Date.now(); rates.push({ now, matches: total.matches }); rates = rates.filter((entry) => now - entry.now < 60000);
  const first = rates[0], elapsed = (now - first.now) / 1000;
  $('throughput').textContent = state.status === 'archived' ? 'Training stopped' : elapsed > 1 ? `${((total.matches - first.matches) / elapsed * 60).toFixed(0)} games / min` : 'Warming up';
  if ($('genome-view').value === 'champion') selectedId = state.championGenome.id;
  if (!selectedId) selectedId = state.population[0]?.id;
  renderPopulation(); renderLive(); renderRecent(); renderCharts(); renderReplayChoices(); renderLeague();
  if (selectedId && (selectedDetail?.id !== selectedId || selectedAtGeneration !== state.generation)) selectGenome(selectedId);
  else renderDetail();
}

$('gene-show-champion').addEventListener('change', () => { if (state) renderChampionGenes(); });
$('gene-genomes').addEventListener('change', () => {
  const catalog = new Map([...(state.championGenomes ?? []), ...state.population, state.championGenome, selectedDetail, ...comparedGenomes.values()].filter(Boolean).map((genome) => [genome.id, genome]));
  const selected = [...$('gene-genomes').selectedOptions].map((option) => catalog.get(option.value)).filter(Boolean);
  comparedGenomes.clear(); for (const genome of selected) comparedGenomes.set(genome.id, genome);
  renderChampionGenes();
});
$('gene-add-inspected').addEventListener('click', () => {
  if (!selectedDetail) return;
  comparedGenomes.set(selectedDetail.id, selectedDetail); geneOptionsKey = ''; renderChampionGenes();
});
$('inspect-champion').addEventListener('click', () => {
  if (!state) return;
  $('genome-view').value = 'champion';
  selectGenome(state.championGenome.id);
  $('genome-view').closest('section').scrollIntoView({ block: 'start' });
});
$('genome-view').addEventListener('change', () => {
  if (!state) return;
  if ($('genome-view').value === 'champion') selectGenome(state.championGenome.id);
  else if ($('genome-view').value === 'presence') {
    const first = genomePresence()[0];
    if (first) selectGenome(first.id);
  }
  renderPopulation(); renderCharts();
});
$('genome-select').addEventListener('change', (event) => selectGenome(event.target.value));
$('replay-generation').addEventListener('change', () => loadReplay());
$('replay-load').addEventListener('click', () => loadReplay());
$('replay-play').addEventListener('click', () => replayPlayer.playing ? replayPlayer.pause() : replayPlayer.play());
$('replay-prev').addEventListener('click', () => replayPlayer.seek(replayPlayer.index - 1));
$('replay-next').addEventListener('click', () => replayPlayer.seek(replayPlayer.index + 1));
$('replay-scrub').addEventListener('input', (event) => replayPlayer.seek(Number(event.target.value)));
$('replay-speed').addEventListener('change', (event) => replayPlayer.setSpeed(Number(event.target.value)));
$('pause').addEventListener('click', async () => {
  $('pause').disabled = true;
  try {
    const response = await fetch('/api/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: state.status === 'paused' ? 'resume' : 'pause' }) });
    if (!response.ok) throw new Error((await response.json()).error);
  } catch (error) { $('error').hidden = false; $('error').textContent = error.message; }
});
async function poll() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error('Monitor unavailable');
    const next = await response.json();
    if (next.error) { $('error').hidden = false; $('error').textContent = next.error; }
    else $('error').hidden = true;
    if (next.total) { state = next; render(); }
  } catch { $('connection').textContent = 'Disconnected · retrying'; $('connection').className = ''; }
  setTimeout(poll, 1000);
}
new ResizeObserver(() => renderCharts()).observe($('fitness-chart'));
poll();

function genomeColor(id){let n=2166136261;for(const c of id)n=Math.imul(n^c.charCodeAt(0),16777619);return `hsl(${(n>>>0)%360} 65% 65%)`;}
function renderChampionSurvival(){
 const host=$('champion-survival');host.replaceChildren();const steps=[...state.history.map(h=>({g:h.generation,ids:h.champions??[h.champion]})),{g:state.generation,ids:state.champions}];
 const names=new Map([...(state.championGenomes??[]),...(state.championPool??[]),...state.history.flatMap(h=>h.genomes)].map(g=>[g.id,g.name]));
 const width=Math.max(300,host.clientWidth),height=320,left=36,right=18,top=30,bottom=35,max=Math.max(1,...steps.map(s=>s.g));
 const x=g=>left+(width-left-right)*g/max,y=p=>top+(height-top-bottom)*(p-1)/4;
 const svg=svgNode('svg',{viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':'Champion positions across generations'});
 for(let rank=1;rank<=5;rank++){svg.append(svgNode('line',{x1:left,x2:width-right,y1:y(rank),y2:y(rank),stroke:'#26323e'}));const label=svgNode('text',{x:8,y:y(rank)+4,fill:'#8d9baa','font-size':11});label.textContent=rank;svg.append(label);}
 const previous=new Map(),ids=new Set();
 for(const step of steps){step.ids.forEach((id,index)=>{ids.add(id);const color=genomeColor(id),prior=previous.get(id);if(prior&&prior.g===step.g-1)svg.append(svgNode('line',{x1:x(prior.g),y1:y(prior.rank),x2:x(step.g),y2:y(index+1),stroke:color,'stroke-width':2,'data-genome':id}));const dot=svgNode('circle',{cx:x(step.g),cy:y(index+1),r:5,fill:color,'data-genome':id});const title=svgNode('title');title.textContent=`${names.get(id)??id} · G${step.g} · position ${index+1}`;dot.append(title);svg.append(dot);previous.set(id,{g:step.g,rank:index+1});});}
 const stride=Math.max(1,Math.ceil(max/8));for(let g=0;g<=max;g+=stride){const label=svgNode('text',{x:x(g),y:height-10,fill:'#8d9baa','font-size':10,'text-anchor':'middle'});label.textContent=`G${g}`;svg.append(label);}host.append(svg);
 const key=element('div','','champion-key');for(const id of ids){const label=element('span',names.get(id)??id);label.style.color=genomeColor(id);label.title=id;key.append(label);}host.append(key);
}
let miniKey='',miniLoaded='',miniRequest=0;
function renderMiniChoices(){const options=state.tournaments??[],key=options.map(t=>`${t.id}:${t.generation}`).join('|');if(key===miniKey)return;miniKey=key;const chosen=$('mini-generation').value;$('mini-generation').replaceChildren();for(const t of options){const option=element('option',`G${t.generation}`);option.value=String(t.generation);$('mini-generation').append(option);}if(!options.length){const option=element('option','No completed mini leagues');option.value='';$('mini-generation').append(option);}else{if(options.some(t=>String(t.generation)===chosen))$('mini-generation').value=chosen;loadMiniMatrix();}}
async function loadMiniMatrix(){const generation=$('mini-generation').value;if(generation==='')return;const key=`${state.runId}/${generation}`;if(key===miniLoaded)return;const request=++miniRequest;$('mini-matrix').textContent='Loading results…';try{const response=await fetch(`/api/mini-league?generation=${encodeURIComponent(generation)}`);if(!response.ok)throw new Error('Could not load mini-league results.');const data=await response.json();if(request!==miniRequest)return;const table=element('table','','mini-table'),head=element('thead'),row=element('tr');row.append(element('th','Row vs column'));for(const g of data.models){const th=element('th',g.name);th.title=g.id;row.append(th);}head.append(row);table.append(head);const body=element('tbody');for(const a of data.models){const tr=element('tr');tr.append(element('th',a.name));for(const b of data.models){const td=element('td');if(a.id===b.id)td.textContent='—';else{const games=data.matches.filter(m=>(m.white===a.id&&m.black===b.id)||(m.white===b.id&&m.black===a.id));for(const m of games){const color=m.white===a.id?'white':'black',result=m.kind==='unfinished'?'U':!m.winner?'D':m.winner===color?'W':'L';const badge=element('span',result,`mini-result mini-${result}`);badge.title=`${a.name} as ${color}: ${result} · ${m.rounds} rounds`;td.append(badge);}}tr.append(td);}body.append(tr);}table.append(body);$('mini-matrix').replaceChildren(table);miniLoaded=key;}catch(error){if(request===miniRequest)$('mini-matrix').textContent=error.message;}}
$('mini-generation').addEventListener('change',()=>{miniLoaded='';loadMiniMatrix();});
