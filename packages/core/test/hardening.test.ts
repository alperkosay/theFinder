// Regression tests for the issues found by the second security and performance review.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localDriver } from "../src/drivers/local";
import { createTheFinder, type VolumeOptions } from "../src/index";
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
