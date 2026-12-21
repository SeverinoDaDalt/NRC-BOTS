import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import { MODE, RULES_VERSION } from './mode.js';
import http from 'node:http';
import { Worker } from 'node:worker_threads';
import { readFile, readdir, mkdir, open, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { DEFAULT_CONFIG, validateConfig, publicSnapshot } from './evolution.js';
import { championPage } from '../ui/champion-page.js';

const publicUi = new Set(['styles.css', 'champion-play.css', 'champion-play.js', 'game-controller.js', 'chess-view.js', 'pieces.js', 'piece-drag.js', 'result-overlay.js', 'board-arrows.js', 'board-effects.js', 'board-geometry.js', 'round-presentation.js']);
const publicBot = new Set(['human-game.js', 'champion-file.js', 'decision-worker.js', 'policy.js', 'random.js', 'genomes.js', 'mode.js', 'dogg-policy.js']);
const publicRules = new Set(['simultaneous-chess.js', 'game-rules.js', 'variant-position.js', 'variant-moves.js', 'simultaneous-resolution.js', 'classical-moves.js', 'rule-analysis.js', 'bef-attacks.js', 'defense-moves.js', 'repetition.js']);

export async function rulesFingerprint() {
  const directory = new URL('../game_rules/', import.meta.url);
  const names = (await readdir(directory)).filter((name) => name.endsWith('.js') && !name.endsWith('.test.js')).sort();
  const hash = createHash('sha256');
  for (const name of names) { hash.update(name); hash.update(await readFile(new URL(name, directory))); }
  return hash.digest('hex');
}

/** Local monitor and one compute worker. No game room/service is touched. */
export async function startTrainingServer({ port = 8010, dataDir = fileURLToPath(new URL('./data/local/', import.meta.url)), config = {}, autostart = true } = {}) {
  config = validateConfig({ ...DEFAULT_CONFIG, ...config });
  dataDir = resolve(dataDir);
  await mkdir(dataDir, { recursive: true });
  const lockPath = autostart ? join(dataDir, 'trainer.lock') : null;
  if (autostart) {
  let lock;
  try { lock = await open(lockPath, 'wx'); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(await readFile(lockPath, 'utf8'));
    try { process.kill(pid, 0); throw new Error(`Trainer PID ${pid} already owns ${dataDir}.`); }
    catch (alive) { if (alive.code !== 'ESRCH') throw alive; }
    await unlink(lockPath); lock = await open(lockPath, 'wx');
  }
  await lock.writeFile(String(process.pid)); await lock.close();
  }
  let latest = null, worker = null, workerError = null;
  if (!autostart) {
    const checkpoint = JSON.parse(await readFile(join(dataDir, 'checkpoint.json'), 'utf8'));
    let savedDashboard;
    try { savedDashboard = JSON.parse(await readFile(join(dataDir, 'dashboard-state.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    latest = { ...publicSnapshot(checkpoint, savedDashboard?.live ?? null), status: 'archived' };
  }
  const replayCache = new Map();
  let replayJob = null;
  const json = (res, code, value) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
  const assets = { '/': ['dashboard.html', 'text/html'], '/dashboard.js': ['dashboard.js', 'text/javascript'], '/dashboard.css': ['dashboard.css', 'text/css'], '/replay-player.js': ['replay-player.js', 'text/javascript'], '/replay.css': ['replay.css', 'text/css'] };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, { ...latest, error: workerError, dataDir });
      if (req.method === 'GET' && url.pathname === '/api/play-config') return json(res, 200, { rulesVersion: RULES_VERSION, rulesFingerprint: await rulesFingerprint(), search: { candidates: latest?.config.candidates ?? config.candidates, iterations: latest?.config.iterations ?? config.iterations, depth: latest?.config.depth ?? config.depth, continuationCandidates: latest?.config.continuationCandidates ?? config.continuationCandidates } });
      if (req.method === 'GET' && url.pathname === '/play') {
        const html = championPage(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:" });
        return res.end(html);
      }
      const publicModule = /^\/(ui|bot|game_rules)\/([a-z-]+\.(?:js|css))$/.exec(url.pathname);
      if (req.method === 'GET' && publicModule && ({ ui: publicUi, bot: publicBot, game_rules: publicRules })[publicModule[1]].has(publicModule[2])) {
        const content = await readFile(new URL(`../${publicModule[1]}/${publicModule[2]}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': publicModule[2].endsWith('.css') ? 'text/css' : 'text/javascript', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        return res.end(content);
      }
      if(req.method==='GET'&&url.pathname==='/api/mini-league'){
        const generation=Number(url.searchParams.get('generation'));if(!Number.isSafeInteger(generation)||generation<0)return json(res,400,{error:'Invalid generation.'});
        const saved=JSON.parse(await readFile(join(dataDir,'checkpoint.json'),'utf8')),t=saved.tournaments.find(t=>t.generation===generation);if(!t)return json(res,404,{error:'Mini league not completed.'});
        const matches=[];for await(const line of createInterface({input:createReadStream(join(dataDir,'matches.jsonl')),crlfDelay:Infinity})){if(!line)continue;const m=JSON.parse(line);if(m.phase==='tournament'&&m.tournamentId===t.id&&m.generation===generation){const {trace,...compact}=m;matches.push(compact);}}
        return json(res,200,{generation,models:t.entrants.map(id=>({id,name:saved.genomes.find(g=>g.id===id)?.name??id})),matches});
      }
      if (req.method === 'GET' && url.pathname === '/api/replay') {
        const generationInput = url.searchParams.get('generation'), seedInput = url.searchParams.get('seed') ?? '1';
        if (!/^\d+$/.test(generationInput ?? '') || !/^\d+$/.test(seedInput)) return json(res, 400, { error: 'Choose a completed generation and a nonnegative seed.' });
        const generation = Number(generationInput), seed = Number(seedInput);
        if (!Number.isSafeInteger(generation) || !Number.isInteger(seed) || seed > 4294967295) return json(res, 400, { error: 'Invalid generation or seed.' });
        const key = `${generation}/${seed}`;
        if (replayCache.has(key)) return json(res, 200, replayCache.get(key));
        if (replayJob && replayJob.key !== key) return json(res, 409, { error: 'Another exhibition is being prepared. Try again shortly.' });
        if (!replayJob) {
          const checkpoint = JSON.parse(await readFile(join(dataDir, 'checkpoint.json'), 'utf8'));
          if (checkpoint.rulesFingerprint !== await rulesFingerprint()) return json(res, 409, { error: 'The saved rules differ. Start a compatible training run.' });
          const step = checkpoint.history.find((entry) => entry.generation === generation);
          if (!step) return json(res, 404, { error: 'That generation has not completed yet.' });
          const genome = checkpoint.genomes.find((entry) => entry.id === (step.bestGenome ?? step.genomes[0].id));
          // Check again after asynchronous reads so concurrent requests cannot spawn duplicate workers.
          if (replayJob) return json(res, 409, { error: 'An exhibition is being prepared. Try again shortly.' });
          const replayWorker = new Worker(new URL('./replay-worker.js', import.meta.url), { workerData: { genome, generation, config: checkpoint.config, seed, exhibitionKind: step.exhibitionKind } });
          const promise = new Promise((accept, reject) => {
            replayWorker.once('message', accept); replayWorker.once('error', reject);
            replayWorker.once('exit', (code) => reject(new Error(`Exhibition worker exited (${code}) before returning a replay.`)));
          });
          replayJob = { key, worker: replayWorker, promise };
          promise.then((replay) => {
            replayCache.set(key, replay);
            if (replayCache.size > 8) replayCache.delete(replayCache.keys().next().value);
          }).catch(() => {}).finally(() => { if (replayJob?.promise === promise) replayJob = null; });
        }
        return json(res, 200, await replayJob.promise);
      }
      if (req.method === 'GET' && url.pathname === '/api/genome') {
        const checkpoint = JSON.parse(await readFile(join(dataDir, 'checkpoint.json'), 'utf8'));
        const genome = checkpoint.genomes.find((g) => g.id === url.searchParams.get('id'));
        if (!genome) return json(res, 404, { error: 'Genome not found.' });
        return json(res, 200, { ...genome, ancestry: genome.parents.map((id) => checkpoint.genomes.find((g) => g.id === id)),
          history: checkpoint.history.flatMap((generation) => generation.genomes.filter((g) => g.id === genome.id).map((g) => ({ generation: generation.generation, ...g }))) });
      }
      if (req.method === 'GET' && url.pathname === '/api/champions') return json(res,200,JSON.parse(await readFile(join(dataDir,'champions.json'),'utf8')));
      if (req.method === 'GET' && url.pathname === '/api/champion') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="nrc-champion.json"', 'Cache-Control': 'no-store' });
        return res.end(await readFile(join(dataDir, 'champion.json')));
      }
      if (req.method === 'POST' && url.pathname === '/api/control') {
        const expected = `http://${req.headers.host}`;
        if (req.headers.origin && req.headers.origin !== expected) return json(res, 403, { error: 'Use the local dashboard.' });
        if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, { error: 'Send JSON.' });
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 1024) return json(res, 413, { error: 'Request too large.' }); }
        let input;
        try { input = JSON.parse(body); } catch { return json(res, 400, { error: 'Invalid JSON.' }); }
        if (!['pause', 'resume'].includes(input?.action)) return json(res, 400, { error: 'Choose pause or resume.' });
        if (!worker || ['complete', 'stopped', 'error'].includes(latest?.status)) return json(res, 409, { error: 'Restart the trainer to continue this run.' });
        worker.postMessage(input); return json(res, 202, { accepted: true });
      }
      if (req.method === 'GET' && assets[url.pathname]) {
        const [name, type] = assets[url.pathname];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:" });
        let content = await readFile(new URL(name, import.meta.url));
        if (!autostart && name === 'dashboard.html') content = Buffer.from(content.toString().replace('<body>', '<body data-archived="true">').replace('<h1>', '<p class="eyebrow">ARCHIVED RUN · TRAINING STOPPED</p><h1>'));
        return res.end(content);
      }
      json(res, 404, { error: 'Not found.' });
    } catch (error) { json(res, 500, { error: error.code === 'ENOENT' ? 'Trainer is initializing.' : 'Monitor error.' }); }
  });
  async function release() { if (lockPath) await unlink(lockPath).catch(() => {}); }
  try {
    await new Promise((accept, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', accept); });
    if (autostart) {
      worker = new Worker(new URL('./training-worker.js', import.meta.url), { workerData: { dataDir, config, rulesFingerprint: await rulesFingerprint() } });
      worker.on('message', (message) => { if (message.type === 'state') latest = message.state; });
      worker.on('error', (error) => { workerError = error.message; latest = { ...latest, status: 'error' }; console.error(error); });
      worker.on('exit', (code) => { if (code !== 0 && !workerError) { workerError = `Worker exited (${code}).`; latest = { ...latest, status: 'error' }; } });
    }
  } catch (error) { server.close(); await release(); throw error; }
  let closing = false;
  return { server, worker, dataDir, async close() {
    if (closing) return; closing = true;
    if (replayJob) await replayJob.worker.terminate();
    if (worker && worker.threadId !== -1) { const finished = new Promise((accept) => worker.once('exit', accept)); worker.postMessage({ action: 'stop' }); await finished; }
    await new Promise((accept) => server.close(accept)); await release();
  } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), options = { config: {} };
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index], value = args[index + 1];
    if (key === '--archive') { options.autostart = false; index--; continue; }
    if (!value) throw new Error(`Missing value for ${key}.`);
    if (key === '--port') options.port = Number(value);
    else if (key === '--data-dir') options.dataDir = value;
    else if (['--population', '--seed', '--generations', '--candidates', '--iterations', '--depth', '--continuationCandidates'].includes(key)) options.config[key.slice(2)] = Number(value);
    else throw new Error(`Unknown option ${key}. Games are capped at 50 rounds.`);
  }
  const trainer = await startTrainingServer(options);
  console.log(`NRC evolution: http://localhost:${trainer.server.address().port}\nCheckpoints: ${trainer.dataDir}\n${options.autostart === false ? 'Archived dashboard; no training worker.' : 'One compute worker; 50-round training maximum. Ctrl+C saves and stops.'}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { trainer.close().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); }); });
}
