import { KEY } from '/shared/sim.js';

// P1: A/D roll, W jump, S slam/brake. P2: arrows. Solo merges both sets into one hamster.
const MAP = {
  KeyA: [0, KEY.LEFT], KeyD: [0, KEY.RIGHT], KeyW: [0, KEY.JUMP], KeyS: [0, KEY.DOWN], Space: [0, KEY.JUMP],
  ArrowLeft: [1, KEY.LEFT], ArrowRight: [1, KEY.RIGHT], ArrowUp: [1, KEY.JUMP], ArrowDown: [1, KEY.DOWN],
};

export class Input {
  constructor(onPress) {
    this.held = [0, 0]; // per key set, not per seat
    this.onPress = onPress;
    this.enabled = false;
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => { this.held = [0, 0]; });
  }

  key(e, down) {
    const hit = MAP[e.code];
    if (!hit || !this.enabled) return;
    e.preventDefault();
    const [set, bit] = hit;
    const before = this.held[set];
    this.held[set] = down ? before | bit : before & ~bit;
    if (down && !(before & bit)) this.onPress?.(set, bit);
  }

  clear() { this.held = [0, 0]; }

  // Held key bits per seat for the current mode.
  seatKeys(players) {
    return players === 1 ? [this.held[0] | this.held[1]] : [this.held[0], this.held[1]];
  }
}
