import { LocalGameController } from './game-controller.js';
import { ChessView } from './chess-view.js';
import { HumanBotGame } from '../bot/human-game.js';
import { readChampionExport } from '../bot/champion-file.js';
import { BASELINE } from '../bot/genomes.js';

const get = (id) => document.getElementById(id), view = new ChessView(document);
let controller, game, genome, configuration;
const choose = (input) => new Promise((accept, reject) => {
  const worker = new Worker('/bot/decision-worker.js', { type: 'module' });
  const finish = (action, value) => { clearTimeout(timeout); worker.terminate(); action(value); };
  const timeout = setTimeout(() => finish(reject, new Error('Champion thinking timed out. Start a new game to retry.')), 15000);
  worker.onmessage = ({ data }) => data.error ? finish(reject, new Error(data.error)) : finish(accept, data.move);
  worker.onerror = () => finish(reject, new Error('Could not load the champion. Reload this page.'));
  worker.postMessage(input);
});

view.bind(Object.fromEntries(['selectSquare','beginDrag','dropPiece','clearSelection','undo','declineUndo','flip','newGame','rematch','lockMove','pass','setRequireLock'].map((method) => [method, (...args) => controller?.[method](...args)])));

function begin(opponent) {
  game?.stop();
  game = new HumanBotGame({ genome: opponent, humanColor: get('human-color').value, choose, search: configuration?.search });
  controller = new LocalGameController(game, view, { requireLock: get('require-lock').checked });
  game.onChange = (message) => controller.render(message);
  controller.render();
  get('mode-title').textContent = `You vs ${opponent.name}`;
}

function acceptExport(data) {
  const accepted = readChampionExport(data, configuration.rulesFingerprint);
  genome = accepted;
  get('champion-name').textContent = `${genome.name} · born G${genome.generation} · ${genome.id}`;
  get('champion-help').textContent = 'Champion loaded. Choose White or Black and press Start game. Your imported file stays in this browser.';
  get('start-champion').disabled = false;
}

async function loadCurrent() {
  get('current-champion').disabled = true;
  try {
    const response = await fetch('/api/champion'); if (!response.ok) throw new Error('Could not read the current champion.');
    acceptExport(await response.json());
  } catch (error) { get('champion-help').textContent = error.message; }
  finally { get('current-champion').disabled = false; }
}

get('champion-file').addEventListener('change', async (event) => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (!configuration) throw new Error('Wait for the game to connect, then choose the file again.');
    if (file.size > 65536) throw new Error('Choose an NRC champion JSON file smaller than 64 KB.');
    acceptExport(JSON.parse(await file.text()));
  } catch (error) { get('champion-help').textContent = `Could not load champion: ${error.message}`; }
  finally { event.target.value = ''; }
});
get('current-champion').addEventListener('click', () => loadCurrent());
get('start-champion').addEventListener('click', async () => {
  if (!genome) return;
  if (game?.getState().canUndo && !await view.confirmNewGame()) return;
  begin(genome);
    get('champion-help').textContent = `Playing ${genome.name}. Choose an attack, then guard from your private expected board or skip defense. Attacks resolve only after both defenses. Human-versus-bot games have no round limit.`;
});
window.addEventListener('pagehide', () => game?.stop());

try {
  const response = await fetch('/api/play-config'); if (!response.ok) throw new Error('Could not connect to the champion server.');
  configuration = await response.json(); await loadCurrent();
  begin(genome ?? BASELINE);
  if (genome) get('champion-help').textContent = 'Defense rules: submit your attack, then choose a defender and friendly piece or empty square on its private preview or Skip defense. Change attack stays available until you confirm defense. V5 supports empty-square guards and hypothetical defense lines. Previous V4 champions remain playable on port 8014.';
} catch (error) { get('champion-help').textContent = error.message; }
