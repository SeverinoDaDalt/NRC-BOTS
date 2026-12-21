/** Playback state is independent of polling, training, and rule execution. */
export class ReplayPlayer {
  constructor({ onFrame, schedule = (callback, delay) => setTimeout(callback, delay), cancel = (handle) => clearTimeout(handle), interval = 1400 }) {
    this.onFrame = onFrame; this.schedule = schedule; this.cancel = cancel; this.interval = interval;
    this.replay = null; this.index = 0; this.playing = false; this.speed = 1; this.timer = null;
  }
  load(replay) { this.pause(); this.replay = replay; this.index = 0; this.emit(false); }
  emit(animate) { if (this.replay) this.onFrame(this.replay.frames[this.index], { index: this.index, playing: this.playing, animate, replay: this.replay }); }
  pause() { this.playing = false; if (this.timer !== null) this.cancel(this.timer); this.timer = null; this.emit(false); }
  seek(index) {
    this.pause();
    if (!this.replay) return;
    this.index = Math.max(0, Math.min(this.replay.frames.length - 1, index)); this.emit(false);
  }
  play() {
    if (!this.replay) return;
    if (this.index === this.replay.frames.length - 1) this.index = 0;
    this.playing = true; this.emit(false); this.queue();
  }
  setSpeed(speed) {
    if (![0.5, 1, 2, 4].includes(speed)) throw new Error('Unsupported playback speed.');
    this.speed = speed; if (this.playing) this.queue();
  }
  queue() {
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = this.schedule(() => {
      this.timer = null;
      if (!this.playing) return;
      this.index++;
      if (this.index === this.replay.frames.length - 1) this.playing = false;
      this.emit(true);
      if (this.playing) this.queue();
    }, this.interval / this.speed);
  }
}
