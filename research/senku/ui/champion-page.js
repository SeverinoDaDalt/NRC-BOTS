/** Keep the existing chess view's board/dialog markup in one owning template. */
export function championPage(template) {
  const lobby = `<section class="network-lobby champion-lobby" aria-label="Champion opponent">
    <div class="champion-controls"><strong>Play the evolved champion</strong><label class="champion-file">Load champion JSON<input id="champion-file" type="file" aria-label="Load champion JSON" accept=".json,application/json"></label><button class="button secondary" id="current-champion" type="button">Use current champion</button><label for="human-color">You play<select id="human-color"><option value="white">White</option><option value="black">Black</option></select></label><button class="button primary" id="start-champion" type="button" disabled>Start game</button></div>
    <p id="champion-name">Loading the current champion…</p><p id="champion-help" role="status" aria-live="polite">Load the JSON you exported, choose your color, then start. Human-versus-bot games have no round limit.</p>
    <button id="rematch-button" type="button" hidden>Rematch</button><p id="rematch-status" hidden></p>
  </section>`;
  if (!template.includes('src="./ui/app.js"') || !template.includes('class="network-lobby"')) throw new Error('Chess page template changed. Update the champion page mount.');
  return template.replace('<title>NRC · Local chess</title>', '<title>NRC · Play the champion</title>')
    .replace('href="./ui/styles.css"', 'href="/ui/styles.css"><link rel="stylesheet" href="/ui/champion-play.css"')
    .replace('src="./ui/app.js"', 'src="/ui/champion-play.js"')
    .replace('href="./" aria-label="NRC home"', 'href="/" aria-label="NRC evolution dashboard"')
    .replace(/<section class="network-lobby"[\s\S]*?<\/section>/, lobby)
    .replace('id="play-mode-name">Local play', 'id="play-mode-name">Against the champion')
    .replace('id="mode-title">Pass &amp; play', 'id="mode-title">Human vs champion')
    .replace('id="mode-title">Pass & play', 'id="mode-title">Human vs champion');
}
