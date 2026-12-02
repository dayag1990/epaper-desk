// ops/frozen-edition.conf: the edition that must never change. KEY=value lines, # comments.
export interface FrozenConf { paper: string | null; edition: string | null; epaper: string | null }

export function parseFrozenConf(text: string): FrozenConf {
  const get = (k: string) => new RegExp(`^\\s*${k}\\s*=\\s*([^\\s#]+)`, "m").exec(text)?.[1] ?? null;
  return { paper: get("FROZEN_PAPER"), edition: get("FROZEN_EDITION"), epaper: get("FROZEN_EPAPER") };
}
