import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const project = resolve(fileURLToPath(new URL('..', import.meta.url)));

export async function assembleSource(destination, mode, dogg) {
  const rules = join(resolve(project, process.env.NRC_ROOT ?? '../NRC'), 'rules');
  const manifest = JSON.parse(await readFile(join(rules, 'manifest.json'), 'utf8'));
  if (!Object.hasOwn(manifest, mode)) throw new Error(`Unknown NRC mode: ${mode}`);
  const version = dogg?.rulesVersion ?? manifest[mode].version;

  await mkdir(destination, {recursive: true});
  const common = join(project, 'research/senku');
  for (const name of ['bot', 'ui', 'index.html', 'package.json']) {
    await cp(join(common, name), join(destination, name), {recursive: true});
  }
  await cp(join(rules, mode, 'game_rules'), join(destination, 'game_rules'), {recursive: true});
  await writeFile(
    join(destination, 'bot/mode.js'),
    `export const MODE = ${JSON.stringify(mode)};\nexport const RULES_VERSION = ${JSON.stringify(version)};\n`,
  );

  if (dogg) {
    await cp(join(dogg.source, 'bot/policy.js'), join(destination, 'bot/dogg-policy.js'));
    if (mode === 'no-defense') {
      await cp(join(dogg.source, 'bot/human-game.js'), join(destination, 'bot/human-game.js'));
      await cp(join(dogg.source, 'ui/champion-play.js'), join(destination, 'ui/champion-play.js'));
    }
  }

  const ui = join(destination, 'ui/champion-play.js');
  await writeFile(ui, (await readFile(ui, 'utf8')).replace('15000', '120000'));
  const html = join(destination, 'bot/dashboard.html');
  await writeFile(html, (await readFile(html, 'utf8')).replace('<span>/</span> SENKU', '<span>/</span> SENKU · ' + mode.toUpperCase()));
}
