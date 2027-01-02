import { createHash } from "node:crypto";
import { createReadStream, existsSync, lstatSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export function localPath(file: string, input: boolean | "review" | "destination") {
  const root = tmpdir();
  const remote = (s: string) => /^[\\/]{2}/.test(s) || /[:\x00-\x1f]/.test(s.replace(/^[a-z]:[\\/]/i, ""));
  const suffix = input === true || input === "destination" ? /\.copy\.(sqlite|db)$/i : /\.json$/i;
  if (remote(root) || remote(file) || !isAbsolute(file) || !suffix.test(file)) {
    throw new Error("Use absolute local *.copy.sqlite and *.json paths");
  }
  const parts = relative(root, file).split(sep);
  if (parts[0] === ".." || isAbsolute(parts.join(sep)) || parts.some(p => !p || /[ .]$/.test(p))) {
    throw new Error("Use an isolated directory under the local OS temp directory");
  }
  let dir = realpathSync.native(root);
  if (remote(dir)) throw new Error("Remote temp directory");
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    if (!lstatSync(dir).isDirectory()) throw new Error("No links or junctions allowed");
  }
  const path = join(dir, parts.at(-1)!);
  if (!input) {
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error("Output already exists");
    return path;
  }
  const configured = process.env.DATABASE_URL;
  if (configured) {
    const api = fileURLToPath(new URL("../../", import.meta.url));
    const local = configured.startsWith("file:///") ? fileURLToPath(configured)
      : resolve(api, configured.replace(/^file:/, "").split(/[?#]/)[0]);
    if ([path, resolve(file)].some(p => local.toLowerCase() === p.toLowerCase())) {
      throw new Error("Configured database is forbidden");
    }
  }
  if (["-wal", "-shm", "-journal"].some(suffix => existsSync(path + suffix))) {
    throw new Error("Refusing a copy with SQLite sidecars");
  }
  if (input === "destination") {
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error("Output already exists");
    return path;
  }
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1) throw new Error("A standalone regular copy is required");
  return path;
}

export async function digest(file: string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}
