// Regression tests for the issues found by the second security and performance review.
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localDriver } from "../src/drivers/local";
import { createTheFinder, type TheFinderOptions, type VolumeOptions } from "../src/index";
import { api, id, tempDir } from "./helpers";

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
