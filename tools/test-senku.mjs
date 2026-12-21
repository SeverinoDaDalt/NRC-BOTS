import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {assembleSource} from './senku-source.mjs';

for (const mode of ['defense', 'no-defense']) {
  const directory = await mkdtemp(join(tmpdir(), 'senku-tests-'));
  try {
    await assembleSource(directory, mode);
    console.log(`Testing SENKU ${mode}`);
    const status = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--test', join(directory, 'bot/senku.test.js')], {
        stdio: 'inherit',
      });
      child.once('error', reject);
      child.once('exit', (code) => resolve(code ?? 1));
    });
    if (status !== 0) process.exitCode = status;
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}
