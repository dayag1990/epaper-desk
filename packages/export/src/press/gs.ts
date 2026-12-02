import { execFile } from "node:child_process";

export interface Run { code: number; stdout: string; stderr: string }

export function run(cmd: string, args: string[], opts: { timeout_ms?: number; cwd?: string } = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeout_ms ?? 180_000, maxBuffer: 32 * 1024 * 1024, cwd: opts.cwd }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
      if (e?.code === "ENOENT") return reject(new Error(`The program "${cmd}" is not installed on this server.`));
      if (e?.killed) return reject(new Error(`"${cmd}" took too long and was stopped.`));
      resolve({ code: e ? Number(e.code) || 1 : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** Ghostscript: `gs` on PATH, or GS_BIN. */
export const gsBin = () => process.env.GS_BIN || "gs";

export async function gs(args: string[], opts: { timeout_ms?: number } = {}): Promise<Run> {
  return run(gsBin(), ["-dBATCH", "-dNOPAUSE", "-dSAFER", ...args], opts);
}

