// THE PICTURES COPIED BESIDE A REPORT. A report is dated, and the directory it is written to serves again
// for the next one: a picture is therefore named by what it shows. Another picture never takes its place,
// and the same one is written once, however many reports show it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** `<id>.<digest>.png`, or `<digest>.png` for a picture that belongs to no page or component. */
export const pictureName = (png: Uint8Array, id?: string): string =>
  `${id === undefined ? "" : `${id}.`}${createHash("sha256").update(png).digest("hex").slice(0, 12)}.png`;

/** The same, of a picture on disk. */
export const pictureNameOf = (file: string, id: string): string => pictureName(readFileSync(file), id);

/** Write a picture under `dir`, unless it is there already. Returns its name. */
export function keepPicture(png: Uint8Array, dir: string, id?: string): string {
  const name = pictureName(png, id);
  if (!existsSync(join(dir, name))) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), png);
  }
  return name;
}

/** The copies of the picture of one page or component, among the names of a directory. */
export const picturesOf = (names: readonly string[], id: string): string[] =>
  names.filter((n) => n.startsWith(`${id}.`) && /^[0-9a-f]{12}\.png$/.test(n.slice(id.length + 1)));
