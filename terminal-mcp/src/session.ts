import { EventEmitter } from "node:events";
import { statSync } from "node:fs";
import { constants } from "node:os";
import * as pty from "node-pty";
import { OutputBuffer, incompleteEscapeAt, render, scrubRunNoise } from "./buffer.js";

export type SessionState =
  | { status: "running"; pid: number }
  | { status: "exited"; pid: number; exitCode: number; signal: string | null; terminatedByRequest: boolean };

export type Wake = "immediate" | "pattern" | "settled" | "exited" | "timeout";

export interface StartOptions {
  command?: string;
  shell?: string;
  cwd?: string;
  env?: Record<string, string>;
  cols: number;
  rows: number;
  name?: string;
}

export interface WaitOptions {
  from: number;
  timeoutMs: number;
  /** Omit to wake only on pattern, exit, or timeout. */
  settleMs?: number;
  pattern?: RegExp;
}

export interface ReadResult {
  state: SessionState;
  output: string;
  from: number;
  cursor: number;
  dropped: number;
  more: boolean;
  wake: Wake;
}

export class ToolError extends Error {}

const signalName = (n: number | undefined): string | null => {
  if (!n) return null;
  const hit = Object.entries(constants.signals).find(([, v]) => v === n);
  return hit ? hit[0] : `SIG${n}`;
};

export class Session extends EventEmitter {
  readonly buffer: OutputBuffer;
  readonly startedAt = Date.now();
  lastOutputAt = Date.now();
  /** Implicit read position: where the next argument-less terminal_read begins. */
  readCursor = 0;
  state: SessionState;
  /** True when started without a command, so terminal_run can use a shell sentinel. */
  readonly isShell: boolean;
  private terminateRequested = false;
  private readonly term: pty.IPty;

  constructor(
    readonly id: string,
    readonly opts: StartOptions,
    bufferCap: number,
  ) {
    super();
    this.buffer = new OutputBuffer(bufferCap);
    this.isShell = opts.command === undefined;
    if (opts.cwd !== undefined && !statSync(opts.cwd, { throwIfNoEntry: false })?.isDirectory()) {
      throw new ToolError(`Failed to start: cwd "${opts.cwd}" is not an existing directory.`);
    }
    const shell = opts.shell ?? (opts.command === undefined ? "/bin/bash" : process.env.SHELL || "/bin/bash");
    const args =
      opts.command !== undefined ? ["-c", opts.command] : shell.endsWith("bash") ? ["--noprofile", "--norc", "-i"] : ["-i"];
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      TERM: "xterm-256color",
      BASH_SILENCE_DEPRECATION_WARNING: "1",
      ...(this.isShell ? { PS1: "$ ", PS2: "" } : {}),
      ...opts.env,
    };
    try {
      this.term = pty.spawn(shell, args, { name: "xterm-256color", cols: opts.cols, rows: opts.rows, cwd: opts.cwd, env });
    } catch (e) {
      throw new ToolError(`Failed to start "${shell}" in ${opts.cwd ?? process.cwd()}: ${(e as Error).message}`);
    }
    this.state = { status: "running", pid: this.term.pid };
    this.term.onData((d) => {
      this.lastOutputAt = Date.now();
      this.buffer.append(d);
      this.emit("change");
    });
    this.term.onExit(({ exitCode, signal }) => {
      // Let the final data event land before publishing the exit.
      setTimeout(() => {
        this.state = {
          status: "exited",
          pid: this.term.pid,
          exitCode,
          signal: signalName(signal),
          terminatedByRequest: this.terminateRequested,
        };
        this.emit("change");
      }, 25);
    });
  }

  get running(): boolean {
    return this.state.status === "running";
  }

  write(data: string): void {
    if (this.state.status === "exited") {
      throw new ToolError(`Session ${this.id} has exited (code ${this.state.exitCode}); start a new session.`);
    }
    this.term.write(data);
  }

  resize(cols: number, rows: number): void {
    if (!this.running) throw new ToolError(`Session ${this.id} has exited.`);
    this.term.resize(cols, rows);
  }

  /** Signal the whole process group, which the PTY child leads. */
  signal(sig: NodeJS.Signals): void {
    if (!this.running) return;
    try {
      process.kill(-this.term.pid, sig);
    } catch {
      try {
        process.kill(this.term.pid, sig);
      } catch {
        /* already gone */
      }
    }
  }

  /** Idempotent: ask politely, escalate to SIGKILL if the process ignores the request. */
  async terminate(sig: NodeJS.Signals, graceMs: number): Promise<{ escalated: boolean }> {
    if (!this.running) return { escalated: false };
    this.terminateRequested = true;
    this.signal(sig);
    if (await this.waitForExit(graceMs)) return { escalated: false };
    this.signal("SIGKILL");
    await this.waitForExit(3000);
    return { escalated: true };
  }

  waitForExit(ms: number): Promise<boolean> {
    if (!this.running) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(timer);
        this.off("change", onChange);
        resolve(ok);
      };
      const onChange = () => !this.running && done(true);
      const timer = setTimeout(() => done(false), ms);
      this.on("change", onChange);
    });
  }

  /** Resolve when new output matches, output goes quiet, the process exits, or time runs out. */
  waitForOutput(o: WaitOptions): Promise<Wake> {
    return new Promise((resolve) => {
      let settleTimer: NodeJS.Timeout | undefined;
      const finish = (w: Wake) => {
        clearTimeout(settleTimer);
        clearTimeout(deadline);
        this.off("change", check);
        resolve(w);
      };
      const check = () => {
        const unread = this.buffer.end > Math.max(o.from, this.buffer.start);
        if (!this.running) return finish("exited");
        if (!unread) return;
        if (o.pattern) {
          const tail = this.buffer.slice(o.from, 400_000).text;
          if (o.pattern.test(render(tail, true))) return finish("pattern");
        }
        if (o.settleMs === undefined) return;
        clearTimeout(settleTimer);
        const quietFor = Date.now() - this.lastOutputAt;
        settleTimer = setTimeout(() => finish("settled"), Math.max(0, o.settleMs - quietFor));
      };
      const deadline = setTimeout(() => finish("timeout"), o.timeoutMs);
      this.on("change", check);
      check();
    });
  }

  /** Read from `cursor`, never returning half an escape sequence unless the process has exited. */
  readFrom(cursor: number, maxChars: number, plain: boolean, wake: Wake, keepRunMarkers = false): ReadResult {
    const s = this.buffer.slice(cursor, maxChars);
    let text = s.text;
    let to = s.to;
    if (this.running) {
      const cut = incompleteEscapeAt(text);
      if (cut !== -1) {
        text = text.slice(0, cut);
        to = s.from + cut;
      }
    }
    return {
      state: this.state,
      output: this.isShell && plain && !keepRunMarkers ? scrubRunNoise(render(text, plain)) : render(text, plain),
      from: s.from,
      cursor: to,
      dropped: s.dropped,
      more: this.buffer.end > to,
      wake,
    };
  }

  dispose(): void {
    this.signal("SIGKILL");
  }
}

export interface ManagerLimits {
  maxRunning: number;
  maxRetained: number;
  bufferCap: number;
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private counter = 0;

  constructor(
    private readonly limits: ManagerLimits = { maxRunning: 16, maxRetained: 64, bufferCap: 1_000_000 },
  ) {}

  start(opts: StartOptions): Session {
    const running = [...this.sessions.values()].filter((s) => s.running).length;
    if (running >= this.limits.maxRunning) {
      throw new ToolError(
        `Too many running sessions (${running}/${this.limits.maxRunning}). Kill one with terminal_kill first.`,
      );
    }
    this.evictExited();
    const session = new Session(`s${++this.counter}`, opts, this.limits.bufferCap);
    this.sessions.set(session.id, session);
    return session;
  }

  get(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) {
      const known = [...this.sessions.keys()].join(", ") || "none";
      throw new ToolError(`No session "${id}". Known sessions: ${known}.`);
    }
    return s;
  }

  list(): Session[] {
    return [...this.sessions.values()];
  }

  remove(id: string): void {
    this.sessions.delete(id);
  }

  /** Exited sessions stay readable, but only the newest `maxRetained` are kept. */
  private evictExited(): void {
    const exited = [...this.sessions.values()].filter((s) => !s.running);
    for (const s of exited.slice(0, Math.max(0, this.sessions.size - this.limits.maxRetained + 1))) {
      this.sessions.delete(s.id);
    }
  }

  shutdown(): void {
    for (const s of this.sessions.values()) s.dispose();
  }
}
