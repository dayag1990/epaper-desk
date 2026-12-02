/**
 * Ghostscript as the colour engine: RGB colours and photos go in, the newspaper profile's CMYK comes out, read from
 * its raster device. Ghostscript never rewrites our PDF: its PDF writer drops the ActualText that Tamil (and every
 * ligature) needs to stay selectable.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gs } from "./gs.js";

const PS_STRING = (s: string) => `(${s.replace(/[\\()]/g, "\\$&")})`;

export interface Raster { w: number; h: number; data: Buffer }

/** Every page of a multi-page PAM file from Ghostscript's pamcmyk32 device. */
async function readPam(file: string): Promise<Raster> {
  const buf = await readFile(file);
  const end = buf.indexOf("ENDHDR\n");
  const head = buf.subarray(0, end).toString("latin1");
  const w = Number(/WIDTH (\d+)/.exec(head)?.[1]), h = Number(/HEIGHT (\d+)/.exec(head)?.[1]);
  const data = buf.subarray(end + 7);
  if (end < 0 || !/DEPTH 4/.test(head) || data.length !== w * h * 4) throw new Error("Ghostscript did not write the CMYK picture expected.");
  return { w, h, data };
}

/** Convert RGB rasters to CMYK through the ICC profile. One Ghostscript run, one page per input. */
export async function toCmyk(inputs: readonly Raster[], iccPath: string, tmp: string): Promise<Raster[]> {
  if (!inputs.length) return [];
  const ps = ["%!PS"];
  for (const [i, r] of inputs.entries()) {
    const raw = join(tmp, `c${i}.rgb`);
    await writeFile(raw, r.data);
    ps.push(`<< /PageSize [${r.w} ${r.h}] >> setpagedevice /DeviceRGB setcolorspace gsave ${r.w} ${r.h} scale`,
      `<< /ImageType 1 /Width ${r.w} /Height ${r.h} /BitsPerComponent 8 /Decode [0 1 0 1 0 1] /ImageMatrix [${r.w} 0 0 -${r.h} 0 ${r.h}] /DataSource ${PS_STRING(raw)} (r) file >> image`,
      "grestore showpage");
  }
  const job = join(tmp, "convert.ps");
  await writeFile(job, ps.join("\n") + "\n");
  const res = await gs(["-q", "-sDEVICE=pamcmyk32", "-r72", `--permit-file-read=${tmp}/`, `--permit-file-read=${dirname(iccPath)}/`, `-sOutputICCProfile=${iccPath}`, "-o", join(tmp, "out%d.pam"), job]);
  if (res.code !== 0) throw new Error(`Ghostscript could not convert the colours: ${(res.stderr || res.stdout).trim().slice(0, 400)}`);
  const out: Raster[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const f = join(tmp, `out${i + 1}.pam`);
    const r = await readPam(f);
    if (r.w !== inputs[i]!.w || r.h !== inputs[i]!.h) throw new Error("Ghostscript changed a picture's size while converting it.");
    out.push(r);
    await rm(f, { force: true });
    await rm(join(tmp, `c${i}.rgb`), { force: true });
  }
  return out;
}

/** The newsprint CMYK (0-1) of each sRGB colour (0-1). */
export async function cmykOf(colours: readonly [number, number, number][], iccPath: string, tmp: string): Promise<[number, number, number, number][]> {
  if (!colours.length) return [];
  const CELL = 4;
  const w = colours.length * CELL;
  const data = Buffer.alloc(w * CELL * 3);
  colours.forEach((c, i) => { for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) c.forEach((v, k) => (data[(y * w + i * CELL + x) * 3 + k] = Math.round(v * 255))); });
  const [r] = await toCmyk([{ w, h: CELL, data }], iccPath, tmp);
  return colours.map((_, i) => {
    const at = (w + i * CELL + 1) * 4;
    return [0, 1, 2, 3].map((k) => Math.round((r!.data[at + k]! / 255) * 10000) / 10000) as [number, number, number, number];
  });
}

/** A raw CMYK raster as a JPEG (through a minimal TIFF header, so no colour conversion happens on the way). */
export async function cmykJpeg(r: Raster, quality: number): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  const tags: [number, number, number, number][] = [[256, 3, 1, r.w], [257, 3, 1, r.h], [258, 3, 4, 0], [259, 3, 1, 1], [262, 3, 1, 5], [273, 4, 1, 0], [277, 3, 1, 4], [278, 4, 1, r.h], [279, 4, 1, r.data.length], [284, 3, 1, 1], [332, 3, 1, 1]];
  const bits = 8 + 2 + tags.length * 12 + 4, start = bits + 8;
  const head = Buffer.alloc(start);
  head.write("II"); head.writeUInt16LE(42, 2); head.writeUInt32LE(8, 4); head.writeUInt16LE(tags.length, 8);
  tags.forEach(([tag, type, count, value], i) => {
    const o = 10 + i * 12;
    head.writeUInt16LE(tag, o); head.writeUInt16LE(type, o + 2); head.writeUInt32LE(count, o + 4);
    if (tag === 258) head.writeUInt32LE(bits, o + 8);
    else if (tag === 273) head.writeUInt32LE(start, o + 8);
    else if (type === 3) head.writeUInt16LE(value, o + 8);
    else head.writeUInt32LE(value, o + 8);
  });
  for (let i = 0; i < 4; i++) head.writeUInt16LE(8, bits + 2 * i);
  return sharp(Buffer.concat([head, r.data]), { limitInputPixels: false }).pipelineColourspace("cmyk").toColourspace("cmyk").jpeg({ quality, chromaSubsampling: "4:4:4" }).toBuffer();
}
