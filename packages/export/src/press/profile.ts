import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface PrintProfile {
  name: string;
  label: string;
  standard: "PDF/X-1a:2001" | "PDF/X-4";
  icc: { name: string; file: string; sha256: string; condition: string; registry: string };
  max_ink_pct: number;
  image_ppi: number;
  min_image_ppi: number;
  min_hairline_pt: number;
  neutral_chroma: number;
  full_black_lum: number;
  bleed_mm: number;
  marks: { crop: boolean; registration: boolean };
  ink_check_dpi: number;
}

export const DEFAULT_PRINT_PROFILE = "newsprint-coldset";

const templatesRoot = () => process.env.TEMPLATES_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "../../../../templates");

/** A print profile is a settings file (templates/print-profiles/<name>.json), never code. */
export function loadPrintProfile(name: string = DEFAULT_PRINT_PROFILE, root = templatesRoot()): PrintProfile {
  const file = join(root, "print-profiles", `${name}.json`);
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(file)) throw new Error(`There is no print profile called "${name}".`);
  const p = JSON.parse(readFileSync(file, "utf8")) as PrintProfile;
  if (p.standard !== "PDF/X-1a:2001" && p.standard !== "PDF/X-4") throw new Error(`The print profile "${name}" asks for an unknown standard: ${p.standard}`);
  return p;
}

/** Where the profile's ICC file is: PRINT_ICC_DIR, templates/icc, then the system folder (Ubuntu package icc-profiles). */
export function findIcc(p: PrintProfile, root = templatesRoot()): { path: string; bytes: Buffer } {
  const dirs = [process.env.PRINT_ICC_DIR, join(root, "icc"), "/usr/share/color/icc"].filter(Boolean) as string[];
  for (const d of dirs) {
    const path = join(d, p.icc.file);
    if (!existsSync(path)) continue;
    const bytes = readFileSync(path);
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (p.icc.sha256 && sha !== p.icc.sha256) throw new Error(`The colour profile ${path} is not the expected file (checksum differs). Print PDF stopped.`);
    return { path, bytes };
  }
  throw new Error(`The newspaper colour profile ${p.icc.file} is not on this server, so a print PDF cannot be made. See templates/icc/README.md.`);
}
