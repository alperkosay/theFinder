// Regression tests for the issues found by the second security and performance review.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localDriver } from "../src/drivers/local";
import { s3Driver } from "../src/drivers/s3";
import { createTheFinder, type TheFinder, type TheFinderOptions, type VolumeOptions } from "../src/index";
import { sharpImages, sharpThumbnailer } from "../src/sharp";
import { toNodeHandler } from "../src/adapters/node";
import { crc32, crc32Table } from "../src/zip/crc32";
import { fakeS3 } from "./fake-s3";
import { api, bytes, id, tempDir } from "./helpers";

let dir: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ dir, cleanup } = await tempDir());
});
afterEach(() => cleanup());

const put = async (path: string, content = "x") => {
  const abs = join(dir, path);
  await mkdir(join(abs, ".."), { recursive: true });
  await writeFile(abs, content);
};
const has = (path: string) => existsSync(join(dir, path));

describe("moving a folder to another volume never loses files", () => {
  const two = (options: Partial<VolumeOptions> = {}) =>
    api(
      createTheFinder({
        volumes: [
          { id: "a", driver: localDriver({ root: join(dir, "a") }), ...options },
          { id: "b", driver: localDriver({ root: join(dir, "b") }) },
        ],
      }),
    );

  it("refuses the move when hidden files would be left out", async () => {
    await put("a/site/index.html");
    await put("a/site/sub/.env", "SECRET=1");
    const a = two();
    expect(await a.fail("paste", { ids: [id("a", "/site")], dst: id("b", "/"), cut: true })).toBe("HIDDEN_ITEMS");
    expect(await readFile(join(dir, "a/site/sub/.env"), "utf8")).toBe("SECRET=1");
    expect(has("b/site")).toBe(false);
    await a.ok("paste", { ids: [id("a", "/site")], dst: id("b", "/") });
    expect(has("b/site/index.html")).toBe(true);
  });

  it("refuses the move when an item is not readable", async () => {
    await put("a/site/locked.txt");
    const a = two({ permission: (action, path) => !(action === "read" && path === "/site/locked.txt") });
    expect(await a.fail("paste", { ids: [id("a", "/site")], dst: id("b", "/"), cut: true })).toBe("FORBIDDEN");
    expect(has("a/site/locked.txt")).toBe(true);
  });

  it("still moves a folder that is fully visible", async () => {
    await put("a/site/sub/index.html");
    await two().ok("paste", { ids: [id("a", "/site")], dst: id("b", "/"), cut: true });
    expect(has("b/site/sub/index.html")).toBe(true);
    expect(has("a/site")).toBe(false);
  });
});

const one = (options: Partial<VolumeOptions> = {}, engine: Partial<TheFinderOptions> = {}) =>
  api(createTheFinder({ volumes: [{ id: "v", driver: localDriver({ root: dir }), ...options }], ...engine }));
const root = id("v", "/");

describe("permission rules cannot be shaken off by moving things around", () => {
  const noRead = (action: string, path: string) => !(action === "read" && path.startsWith("/docs/secret"));

  it("rename and cut need read access on everything inside", async () => {
    await put("docs/secret/s.txt", "top secret");
    await put("out/keep.txt");
    const a = one({ permission: noRead });
    expect(await a.fail("rename", { id: id("v", "/docs"), name: "docs2" })).toBe("FORBIDDEN");
    expect(await a.fail("paste", { ids: [id("v", "/docs")], dst: id("v", "/out"), cut: true })).toBe("FORBIDDEN");
    expect(has("docs/secret/s.txt")).toBe(true);
  });

  it("restore under another name needs read access on the original paths", async () => {
    await put("docs/secret/s.txt", "top secret");
    const a = one({ permission: noRead });
    const { trashed } = await a.ok("rm", { ids: [id("v", "/docs")] });
    await a.ok("mkdir", { id: root, name: "docs" });
    expect(await a.fail("restore", { ids: [trashed[0].id] })).toBe("FORBIDDEN");
    expect(has("docs (2)")).toBe(false);
  });

  it("every command that creates a file checks the path it creates", async () => {
    await put("src/config.json", "{}");
    await put("other.json", "{}");
    const a = one({ permission: (action, path) => !(action === "write" && path === "/config.json") });
    expect(await a.fail("mkfile", { id: root, name: "config.json" })).toBe("FORBIDDEN");
    expect(await a.fail("mkdir", { id: root, name: "config.json" })).toBe("FORBIDDEN");
    expect(await a.fail("put", { dst: root, name: "config.json", content: "x" })).toBe("FORBIDDEN");
    expect(await a.fail("rename", { id: id("v", "/other.json"), name: "config.json" })).toBe("FORBIDDEN");
    expect(await a.fail("paste", { ids: [id("v", "/src/config.json")], dst: root })).toBe("FORBIDDEN");
    await expect(a.upload(root, "config.json", new Uint8Array(3), 1024)).rejects.toThrow("FORBIDDEN");
    expect(has("config.json")).toBe(false);
  });

  it("pasting a folder checks the rules of the destination for its children", async () => {
    await put("src/app/config.json", "{}");
    await put("dst/keep.txt");
    const a = one({ permission: (action, path) => !(action === "write" && path === "/dst/app/config.json") });
    for (const cut of [false, true]) expect(await a.fail("paste", { ids: [id("v", "/src/app")], dst: id("v", "/dst"), cut })).toBe("FORBIDDEN");
    expect(has("dst/app")).toBe(false);
    expect(has("src/app/config.json")).toBe(true);
  });
});

describe("links inside the root", () => {
  it("are followed under their own name only, whatever the case", async () => {
    await put("store/s.txt", "top secret");
    await put("Open/o.txt", "open");
    await symlink(join(dir, "store"), join(dir, "secret"), "junction");
    await symlink(join(dir, "Open"), join(dir, "link"), "junction");
    const a = one({ permission: (_action, path) => !/^\/(secret|store)(\/|$)/.test(path) });
    expect(await a.fail("get", { id: id("v", "/secret/s.txt") })).toBe("FORBIDDEN");
    expect(await a.fail("get", { id: id("v", "/SECRET/s.txt") })).toBe("NOT_FOUND");
    expect((await a.ok("get", { id: id("v", "/link/o.txt") })).content).toBe("open");
    expect(await a.fail("get", { id: id("v", "/link/O.txt") })).toBe("NOT_FOUND");
    expect((await a.ok("ls", { id: root })).entries.map((e: { name: string }) => e.name).sort()).toEqual(["Open", "link", "secret", "store"]);
  });
});

describe("small requests cannot use up the server", () => {
  const chunk = async (finder: TheFinder, fields: Record<string, string>, data: Uint8Array) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ cmd: "upload", dst: root, name: "big.bin", ...fields })) form.set(k, v);
    form.set("chunk", new Blob([data as BlobPart]), "big.bin");
    const res = await finder.handler(new Request("http://localhost/", { method: "POST", headers: { "x-thefinder": "1" }, body: form }));
    return (await res.json()) as { ok: boolean; data: { session: string }; error: { code: string } };
  };

  it("an upload chunk cannot leave a hole in the file", async () => {
    const finder = createTheFinder({ volumes: [{ id: "v", driver: localDriver({ root: dir }) }] });
    const size = 2 ** 30;
    const first = await chunk(finder, { size: String(size), index: "0", total: "1", offset: String(size - 4) }, new Uint8Array(4));
    expect(first.error.code).toBe("BAD_REQUEST");
    expect(await readdir(dir)).toEqual([]);
    const { data } = await chunk(finder, { size: String(size), index: "0", total: "3", offset: "0" }, new Uint8Array(4));
    const second = await chunk(finder, { size: String(size), index: "1", total: "3", offset: String(size - 8), session: data.session }, new Uint8Array(4));
    expect(second.error.code).toBe("BAD_REQUEST");
  });

  it("extract limits the number of entries and the size of each file, and cleans up after itself", async () => {
    for (const n of [1, 2, 3]) await put(`src/${n}.txt`, "x".repeat(5000));
    const { entry } = await one().ok("archive", { ids: [id("v", "/src")], name: "a.zip" });
    expect(await one({}, { maxExtractEntries: 2 }).fail("extract", { id: entry.id })).toBe("TOO_LARGE");
    const limited = await one({ maxUploadSize: 1000 }).ok("extract", { id: entry.id });
    expect(limited.skipped).toBe(3);

    // Same archive, lying about the sizes in its central directory.
    const zip = await readFile(join(dir, "a.zip"));
    for (let i = zip.indexOf("PK\x01\x02", 0, "latin1"); i >= 0; i = zip.indexOf("PK\x01\x02", i + 4, "latin1")) zip.writeUInt32LE(10, i + 24);
    await writeFile(join(dir, "lie.zip"), zip);
    expect(await one({ maxUploadSize: 1000 }).fail("extract", { id: id("v", "/lie.zip") })).toBe("TOO_LARGE");
    expect(has("lie")).toBe(false);
  });
});

describe("uploads with the same name at the same time", () => {
  it("are all kept, small and chunked ones", async () => {
    const a = one();
    for (const [name, length] of [
      ["small.txt", 5],
      ["large.txt", 50],
    ] as const) {
      const contents = ["a", "b", "c", "d"].map((c) => c.repeat(length));
      await Promise.all(contents.map((c) => a.upload(root, name, new TextEncoder().encode(c), 10)));
      const files = (await readdir(dir)).filter((n) => n.startsWith(name.slice(0, 5)));
      expect((await Promise.all(files.map((n) => readFile(join(dir, n), "utf8")))).sort()).toEqual(contents);
    }
    expect((await readdir(dir)).filter((n) => n.startsWith("."))).toEqual([]);
  });
});

describe("image decoders", () => {
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>');

  it("never see an SVG that is named like a photo", async () => {
    await expect(sharpThumbnailer().generate(svg, 128)).rejects.toThrow("not a supported image");
    await expect(sharpImages().transform(svg, { format: "png" })).rejects.toThrow("not a supported image");
  });

  it("still accept every format sharp writes here", async () => {
    const image = sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } });
    for (const format of ["jpeg", "png", "webp", "gif", "avif", "tiff"] as const) {
      expect((await sharpThumbnailer().generate(await image.clone().toFormat(format).toBuffer(), 128)).length).toBeGreaterThan(0);
    }
  });
});

describe("smaller leaks", () => {
  it("denyExtensions covers dot files named like the extension", async () => {
    const a = one({ showHidden: true, denyExtensions: ["php", "htaccess"] });
    for (const name of [".php", ".HTACCESS", "a.php"]) expect(await a.fail("mkfile", { id: root, name })).toBe("EXTENSION_DENIED");
    await a.ok("mkfile", { id: root, name: ".gitignore" });
  });

  it("S3 error details stay on the server", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const denied = async () => new Response("<Error><Code>AccessDenied</Code><Message>arn:aws:iam::123456789012:user/bob</Message></Error>", { status: 403 });
    const driver = s3Driver({ bucket: "b", accessKeyId: "k", secretAccessKey: "s", fetch: denied as typeof fetch });
    const { body } = await api(createTheFinder({ volumes: [{ id: "v", driver }] })).post("ls", { id: root });
    expect(body.error.code).toBe("FORBIDDEN");
    expect(JSON.stringify(body)).not.toContain("123456789012");
    expect(log.mock.calls.flat().join(" ")).toContain("123456789012");
    log.mockRestore();
  });
});

describe("version histories", () => {
  it("are scanned once per command, and still follow every folder", async () => {
    const driver = localDriver({ root: dir });
    const a = api(createTheFinder({ volumes: [{ id: "v", driver }], maxEditSize: 1000 }));
    for (const f of ["a", "b", "c"]) {
      await put(`${f}/note.txt`, "old");
      await a.ok("put", { id: id("v", `/${f}/note.txt`), content: "new" });
    }
    await put("out/keep.txt");
    const reads = vi.spyOn(driver, "read");
    await a.ok("paste", { ids: ["a", "b", "c"].map((f) => id("v", `/${f}`)), dst: id("v", "/out"), cut: true });
    expect(reads.mock.calls.filter(([path]) => path.endsWith("file.json"))).toHaveLength(3);
    for (const f of ["a", "b", "c"]) expect((await a.ok("versions", { id: id("v", `/out/${f}/note.txt`) })).versions).toHaveLength(1);

    reads.mockClear();
    await a.ok("rm", { ids: ["a", "b", "c"].map((f) => id("v", `/out/${f}`)), permanent: true });
    expect(reads.mock.calls.filter(([path]) => path.endsWith("file.json"))).toHaveLength(3);
    expect(await readdir(join(dir, ".tf-versions"))).toEqual([]);
  });
});

describe("scans", () => {
  const s3 = () => {
    const fake = fakeS3("b");
    const driver = s3Driver({ bucket: "b", endpoint: "http://s3.test", accessKeyId: "k", secretAccessKey: "s", fetch: fake.fetch });
    const add = (key: string) => fake.objects.set(key, { body: new Uint8Array(1), mtime: 1, type: "" });
    return { ...fake, driver, add, a: api(createTheFinder({ volumes: [{ id: "v", driver }] })) };
  };

  it("S3 search says when it stopped early", async () => {
    const { driver, add } = s3();
    for (let i = 0; i < 2500; i++) add(`f${String(i).padStart(5, "0")}`);
    const onTruncated = vi.fn();
    expect(await driver.search("/", (n) => n === "f02400", 10, { maxScanned: 1000, onTruncated })).toEqual([]);
    expect(onTruncated).toHaveBeenCalledOnce();
    onTruncated.mockClear();
    expect(await driver.search("/", (n) => n === "f02400", 10, { onTruncated })).toHaveLength(1);
    expect(onTruncated).not.toHaveBeenCalled();
  });

  it("S3 search skips the internal folders instead of listing them", async () => {
    const { add, a, requests } = s3();
    for (let i = 0; i < 5000; i++) add(`.tf-trash/t/report-${i}`);
    add("-first/report.txt");
    add("docs/report.txt");
    const { entries, truncated } = await a.ok("search", { id: root, q: "report" });
    expect(entries.map((e: { path: string }) => e.path).sort()).toEqual(["/-first/report.txt", "/docs/report.txt"]);
    expect(truncated).toBe(false);
    expect(requests.length).toBeLessThanOrEqual(2);
  });

  it("moving files to the trash on S3 takes a bounded number of requests", async () => {
    const { add, requests, driver } = s3();
    const a = api(createTheFinder({ volumes: [{ id: "v", driver }], thumbnails: { generator: sharpThumbnailer() } }));
    const ids = Array.from({ length: 10 }, (_, i) => (add(`f${i}.jpg`), id("v", `/f${i}.jpg`)));
    await a.ok("rm", { ids });
    expect(requests.length).toBeLessThanOrEqual(10 * 11 + 3);
  });

  it("stop when the client cancels the request", async () => {
    for (let i = 0; i < 20; i++) await put(`d${i}/x.txt`);
    const driver = localDriver({ root: dir });
    const finder = createTheFinder({ volumes: [{ id: "v", driver }] });
    const controller = new AbortController();
    const list = driver.list.bind(driver);
    const lists = vi.spyOn(driver, "list").mockImplementation(async (path) => {
      if (path === "/d3") controller.abort();
      return list(path);
    });
    const url = `http://localhost/?${new URLSearchParams({ cmd: "search", id: root, q: "zzz" })}`;
    expect((await finder.handler(new Request(url, { signal: controller.signal }))).ok).toBe(false);
    expect(lists.mock.calls.length).toBeLessThan(20);
  });

  it("the Node adapter passes the cancellation on", async () => {
    let aborted!: () => void;
    const done = new Promise<void>((resolve) => (aborted = resolve));
    const server = createServer(
      toNodeHandler(async (request) => {
        await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
        aborted();
        return new Response("late");
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const controller = new AbortController();
    const call = fetch(`http://localhost:${(server.address() as { port: number }).port}/`, { signal: controller.signal }).catch(() => {});
    setTimeout(() => controller.abort(), 50);
    await Promise.all([call, done]);
    server.close();
  });

  it("native and table CRC-32 agree", () => {
    const data = bytes(10_000);
    expect(crc32(data.subarray(5000), crc32(data.subarray(0, 5000)))).toBe(crc32Table(data));
  });
});

describe("images without a thumbnail", () => {
  it("do not send a large original, and are not tried again until they change", async () => {
    const generate = vi.fn(async () => {
      throw new Error("corrupt");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const finder = createTheFinder({
      volumes: [{ id: "v", driver: localDriver({ root: dir }) }],
      thumbnails: { generator: { extensions: ["jpg"], generate }, maxInputSize: 3 * 1024 * 1024 },
    });
    await writeFile(join(dir, "big.jpg"), new Uint8Array(2 * 1024 * 1024));
    await writeFile(join(dir, "huge.jpg"), new Uint8Array(4 * 1024 * 1024));
    await writeFile(join(dir, "small.jpg"), new Uint8Array(10));
    const thumb = async (name: string) => (await api(finder).get({ cmd: "thumb", id: id("v", `/${name}`), size: "128" })).status;
    expect([await thumb("big.jpg"), await thumb("big.jpg"), await thumb("huge.jpg"), await thumb("small.jpg")]).toEqual([400, 400, 413, 200]);
    expect(generate).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });
});
