import { constants, promises as fs, type Dirent } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import * as nodePath from "node:path";
import { TheFinderError } from "../errors";
import { mapLimit } from "../stream";
import type { ByteRange, DriverStat, StorageDriver, UploadChunk, UploadChunkResult, VolumePath, WriteData } from "../types";

export interface LocalDriverOptions {
  /** Absolute (or cwd-relative) folder that becomes the volume root. */
  root: string;
  /** Create the root folder when it does not exist. Default: true. */
  create?: boolean;
  /**
   * Follow symbolic links. Links that resolve outside the root are always hidden, even when this is
   * true. Default: true.
   */
  followSymlinks?: boolean;
}

const UPLOAD_SUFFIX = ".tf-upload";
const TEMP_SUFFIX = ".tf-tmp";
const READ_CHUNK = 64 * 1024;

const isInternal = (name: string) => name.endsWith(UPLOAD_SUFFIX) || name.endsWith(TEMP_SUFFIX);
/** Unguessable, so nobody can write into another user's upload in progress. */
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

const WINDOWS = process.platform === "win32";
/**
 * Names Windows does not store as written: "a.txt:x" is an alternate data stream of "a.txt",
 * "shell.php." and "shell.php " both open "shell.php", and device names open devices in any folder.
 * Such names cannot exist on an NTFS volume, so refusing them hides nothing.
 */
const WINDOWS_UNSAFE = /[:<>"|?*]|[. ]$|^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

export class LocalDriver implements StorageDriver {
  readonly kind = "local";
  readonly root: string;
  private readonly create: boolean;
  private readonly followSymlinks: boolean;
  private realRoot: Promise<string> | null = null;

  constructor(options: LocalDriverOptions) {
    if (!options?.root) throw new Error("theFinder localDriver: `root` is required");
    this.root = nodePath.resolve(options.root);
    this.create = options.create ?? true;
    this.followSymlinks = options.followSymlinks ?? true;
  }

  private getRealRoot(): Promise<string> {
    this.realRoot ??= (async () => {
      if (this.create) await fs.mkdir(this.root, { recursive: true });
      return fs.realpath(this.root);
    })().catch((e) => {
      this.realRoot = null;
      throw e;
    });
    return this.realRoot;
  }

  /** Maps a volume path to an absolute OS path. Volume paths are already normalized (no ".."). */
  abs(path: VolumePath): string {
    return path === "/" ? this.root : nodePath.join(this.root, ...path.slice(1).split("/"));
  }

  /**
   * Resolves symlinks and verifies the real location is still inside the root, under the name that
   * was asked for. `alias` is a real path the item may resolve to under another spelling (the source
   * of a case-only rename).
   */
  private async contained(abs: string, alias?: string): Promise<boolean> {
    const realRoot = await this.getRealRoot();
    let real: string;
    try {
      real = await fs.realpath(abs);
    } catch {
      return true; // does not exist yet; its parent is checked by the caller
    }
    if (!isWithin(realRoot, real)) return false;
    // Permissions, reserved names and hidden-path rules all look at the path as the client spelled
    // it. A case-insensitive file system opens "/SECRET" for "/secret", and Windows 8.3 short names
    // ("TF-TRA~1") reach ".tf-trash": anything that resolves under another spelling is refused.
    const rel = abs.slice(this.root.length);
    const realRel = real.slice(realRoot.length);
    if (realRel === rel || real === alias) return true;
    return this.spelledAsStored(realRoot, rel);
  }

  /**
   * Called when a path resolves somewhere else than written: fine when a link inside the root is the
   * reason, not when a segment is merely another spelling (case, Unicode form, short name) of what
   * is on disk. Follows the path one segment at a time to tell the two apart.
   */
  private async spelledAsStored(realRoot: string, rel: string): Promise<boolean> {
    let dir = realRoot;
    for (const segment of rel.split(nodePath.sep).filter(Boolean)) {
      const child = nodePath.join(dir, segment);
      try {
        const real = await fs.realpath(child);
        // A link resolves to its target, so only the folder listing knows how its own name is spelled.
        if (real !== child && !((await fs.lstat(child)).isSymbolicLink() && (await fs.readdir(dir)).includes(segment))) return false;
        dir = real;
      } catch {
        return false;
      }
    }
    return true;
  }

  /** Containment only, for names that come from a folder listing and so are spelled as stored. */
  private async resolvesInside(abs: string): Promise<boolean> {
    const realRoot = await this.getRealRoot();
    return fs.realpath(abs).then(
      (real) => isWithin(realRoot, real),
      () => true,
    );
  }

  private async safe(path: VolumePath, alias?: string): Promise<string> {
    await this.getRealRoot();
    if (WINDOWS && path.split("/").some((segment) => WINDOWS_UNSAFE.test(segment))) {
      throw new TheFinderError("FORBIDDEN", "This path is not valid on this system");
    }
    const abs = this.abs(path);
    const parentOk = path === "/" || (await this.contained(nodePath.dirname(abs)));
    if (!parentOk || !(await this.contained(abs, alias))) {
      throw new TheFinderError("FORBIDDEN", "Path resolves outside of the volume");
    }
    return abs;
  }

  private toStat(path: VolumePath, s: { isDirectory(): boolean; size: number; mtimeMs: number }): DriverStat {
    return {
      name: path === "/" ? "" : path.slice(path.lastIndexOf("/") + 1),
      path,
      kind: s.isDirectory() ? "dir" : "file",
      size: s.isDirectory() ? 0 : s.size,
      mtime: Math.floor(s.mtimeMs),
    };
  }

  async stat(path: VolumePath): Promise<DriverStat | null> {
    try {
      const abs = await this.safe(path);
      const l = await fs.lstat(abs);
      if (l.isSymbolicLink() && !this.followSymlinks) return null;
      return this.toStat(path, l.isSymbolicLink() ? await fs.stat(abs) : l);
    } catch (e) {
      if (isMissing(e) || (e as TheFinderError).code === "FORBIDDEN") return null;
      throw e;
    }
  }

  async list(path: VolumePath): Promise<DriverStat[]> {
    const abs = await this.safe(path);
    const dirents = await fs.readdir(abs, { withFileTypes: true });
    const base = path === "/" ? "" : path;
    const results = await mapLimit(dirents, 32, async (d: Dirent) => {
      if (isInternal(d.name)) return null;
      const childAbs = nodePath.join(abs, d.name);
      const childPath = `${base}/${d.name}`;
      try {
        if (d.isSymbolicLink()) {
          if (!this.followSymlinks || !(await this.resolvesInside(childAbs))) return null;
          return this.toStat(childPath, await fs.stat(childAbs));
        }
        if (!d.isFile() && !d.isDirectory()) return null; // sockets, fifos, devices
        return this.toStat(childPath, await fs.stat(childAbs));
      } catch {
        return null; // vanished or unreadable while listing
      }
    });
    return results.filter((s): s is DriverStat => s !== null);
  }

  async hasSubdirs(path: VolumePath): Promise<boolean> {
    const abs = await this.safe(path);
    for (const d of await fs.readdir(abs, { withFileTypes: true })) {
      if (d.name.startsWith(".")) continue;
      if (d.isDirectory()) return true;
      if (d.isSymbolicLink() && this.followSymlinks) {
        const child = nodePath.join(abs, d.name);
        if ((await this.resolvesInside(child)) && (await fs.stat(child).catch(() => null))?.isDirectory()) return true;
      }
    }
    return false;
  }

  async mkdir(path: VolumePath): Promise<void> {
    if (path === "/") {
      await fs.mkdir(this.root, { recursive: true });
      return;
    }
    await fs.mkdir(await this.safe(path));
  }

  /**
   * The file is opened on the first read, not here: a stream that is never consumed (a dropped
   * Response, an unread body) then holds no file handle. Missing files still fail right away.
   */
  async read(path: VolumePath, range?: ByteRange): Promise<ReadableStream<Uint8Array>> {
    const abs = await this.safe(path);
    await fs.stat(abs);
    let handle: FileHandle | null = null;
    let position = range?.start ?? 0;
    const end = range ? range.end + 1 : Infinity;
    let closed = false;
    const close = async () => {
      closed = true;
      const h = handle;
      handle = null;
      await h?.close().catch(() => {});
    };
    return new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            if (!handle) {
              const opened = await fs.open(abs, "r");
              // Cancelled while opening: nobody will read it.
              if (closed) return void (await opened.close().catch(() => {}));
              handle = opened;
            }
            const want = Math.min(READ_CHUNK, end - position);
            if (want <= 0) {
              await close();
              controller.close();
              return;
            }
            const buffer = new Uint8Array(want);
            const { bytesRead } = await handle.read(buffer, 0, want, position);
            if (bytesRead === 0) {
              await close();
              controller.close();
              return;
            }
            position += bytesRead;
            controller.enqueue(bytesRead === want ? buffer : buffer.subarray(0, bytesRead));
          } catch (e) {
            await close();
            controller.error(e);
          }
        },
        cancel: close,
      },
      // Pull only when the consumer asks, so nothing is opened ahead of the first read.
      { highWaterMark: 0 },
    );
  }

  /** Writes to a temporary sibling first and renames, so readers never see a half-written file. */
  async write(path: VolumePath, data: WriteData): Promise<void> {
    const abs = await this.safe(path);
    const tmp = nodePath.join(nodePath.dirname(abs), `.${nodePath.basename(abs)}.${random()}${TEMP_SUFFIX}`);
    try {
      if (data instanceof ReadableStream) {
        const handle = await fs.open(tmp, "wx");
        try {
          const reader = data.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            await handle.write(value);
          }
        } finally {
          await handle.close();
        }
      } else {
        await fs.writeFile(tmp, typeof data === "string" ? data : data instanceof Uint8Array ? data : new Uint8Array(data), { flag: "wx" });
      }
      await replaceFile(tmp, abs);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }

  async remove(path: VolumePath): Promise<void> {
    if (path === "/") throw new TheFinderError("LOCKED", "The root folder cannot be removed");
    await fs.rm(await this.safe(path), { recursive: true });
  }

  async copy(from: VolumePath, to: VolumePath): Promise<void> {
    await this.copyRecursive(await this.safe(from), await this.safe(to));
  }

  /** Recursive copy that never follows a symlink out of the root. */
  private async copyRecursive(src: string, dst: string): Promise<void> {
    const l = await fs.lstat(src);
    if (l.isSymbolicLink() && (!this.followSymlinks || !(await this.resolvesInside(src)))) return;
    const s = l.isSymbolicLink() ? await fs.stat(src) : l;
    if (!s.isDirectory()) {
      await fs.copyFile(src, dst, constants.COPYFILE_EXCL);
      return;
    }
    await fs.mkdir(dst);
    for (const d of await fs.readdir(src, { withFileTypes: true })) {
      if (isInternal(d.name)) continue;
      await this.copyRecursive(nodePath.join(src, d.name), nodePath.join(dst, d.name));
    }
  }

  async move(from: VolumePath, to: VolumePath): Promise<void> {
    const src = await this.safe(from);
    const caseOnly = sameIgnoringCase(from, to);
    // A case-only rename's target is the source itself on a case-insensitive file system.
    const dst = await this.safe(to, caseOnly ? await fs.realpath(src) : undefined);
    // On a case-sensitive one it can be a different file, which rename() would silently replace.
    if ((await exists(dst)) && !(caseOnly && (await sameFile(src, dst)))) throw new TheFinderError("EXISTS", "Target already exists");
    try {
      await fs.rename(src, dst);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
      await this.copyRecursive(src, dst);
      await fs.rm(src, { recursive: true });
    }
  }

  async uploadChunk(chunk: UploadChunk): Promise<UploadChunkResult> {
    const dst = await this.safe(chunk.path);
    const dir = nodePath.dirname(dst);
    let session = chunk.session;
    if (!session) {
      session = `.${nodePath.basename(dst)}.${random()}${UPLOAD_SUFFIX}`;
    } else if (session.includes("/") || session.includes("\\") || session.includes(":") || !session.startsWith(".") || !session.endsWith(UPLOAD_SUFFIX)) {
      throw new TheFinderError("BAD_REQUEST", "Invalid upload session");
    }
    if (!chunk.session && chunk.offset !== 0) throw new TheFinderError("BAD_REQUEST", "Invalid chunk offset");
    const tmp = nodePath.join(dir, session);
    const handle = await fs.open(tmp, chunk.session ? "r+" : "wx").catch((e) => {
      if (isMissing(e)) throw new TheFinderError("BAD_REQUEST", "Upload session expired");
      throw e;
    });
    try {
      // Chunks arrive in order. Writing past the end would let a tiny request claim the whole
      // declared size on disk, filled with zeros.
      if (chunk.offset > (await handle.stat()).size) throw new TheFinderError("BAD_REQUEST", "Invalid chunk offset");
      await handle.write(chunk.data, 0, chunk.data.byteLength, chunk.offset);
    } finally {
      await handle.close();
    }

    const done = chunk.index === chunk.total - 1;
    if (done) {
      const { size } = await fs.stat(tmp);
      if (size !== chunk.size) {
        await fs.rm(tmp, { force: true });
        throw new TheFinderError("BAD_REQUEST", `Upload incomplete: received ${size} of ${chunk.size} bytes`);
      }
      try {
        await (chunk.overwrite === false ? placeNew(tmp, dst) : replaceFile(tmp, dst));
      } catch (e) {
        // The engine tries again under another name; without a session it sends the data again too.
        if (!chunk.session) await fs.rm(tmp, { force: true });
        throw e;
      }
    }
    return { session, done };
  }

  async abortUpload(path: VolumePath, session: string): Promise<void> {
    if (session.includes("/") || session.includes("\\") || session.includes(":") || !session.endsWith(UPLOAD_SUFFIX)) return;
    const dir = nodePath.dirname(await this.safe(path));
    await fs.rm(nodePath.join(dir, session), { force: true });
  }

  /** Size and free space of the disk holding the root (Node >= 18.15 and Bun). */
  async capacity(): Promise<{ total: number; free: number } | null> {
    if (typeof fs.statfs !== "function") return null;
    const s = await fs.statfs(await this.getRealRoot());
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Atomically replaces `dst` with `tmp`. On Windows a rename over a file that is currently open
 * (e.g. being streamed to a browser) fails with EPERM/EACCES/EBUSY: retry briefly, then fall back
 * to copying the content over the destination, which shared-mode handles allow.
 */
async function replaceFile(tmp: string, dst: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tmp, dst);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") throw e;
      if (attempt < 3) {
        await sleep(40 * (attempt + 1));
        continue;
      }
      await fs.copyFile(tmp, dst);
      await fs.rm(tmp, { force: true });
      return;
    }
  }
}

/** Puts `tmp` at `dst` unless something is there: an empty file claims the name first, atomically. */
async function placeNew(tmp: string, dst: string): Promise<void> {
  try {
    await (await fs.open(dst, "wx")).close();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new TheFinderError("EXISTS", "Target already exists");
    throw e;
  }
  try {
    await replaceFile(tmp, dst);
  } catch (e) {
    await fs.rm(dst, { force: true });
    throw e;
  }
}

const isWithin = (root: string, real: string) => real === root || real.startsWith(root + nodePath.sep);

function isMissing(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

async function exists(abs: string): Promise<boolean> {
  try {
    await fs.lstat(abs);
    return true;
  } catch {
    return false;
  }
}

/** Two spellings of one name; both case mappings, so "ſ" (long s) still matches "s". */
function sameIgnoringCase(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase() || a.toUpperCase() === b.toUpperCase();
}

async function sameFile(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([fs.lstat(a, { bigint: true }), fs.lstat(b, { bigint: true })]);
  return x.dev === y.dev && x.ino === y.ino;
}

/** Stores files on the local disk. Works on Node.js and Bun. */
export function localDriver(options: LocalDriverOptions): LocalDriver {
  return new LocalDriver(options);
}
