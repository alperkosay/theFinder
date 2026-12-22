import { createTheFinder, createFileServer } from "@thefinder/core";
import { localDriver } from "@thefinder/core/local";
import { sharpImages, sharpThumbnailer } from "@thefinder/core/sharp";
import { join } from "node:path";
import index from "./index.html";

const driver = localDriver({ root: join(import.meta.dir, "uploads") });

const finder = createTheFinder({
  volumes: [{ id: "files", name: "Files", driver, url: "/uploads" }],
  thumbnails: { generator: sharpThumbnailer() },
  // Bulk resize / compress / convert (WebP, AVIF...) from the "Optimize images" dialog.
  images: sharpImages(),
});

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3300),
  routes: {
    // Bun bundles the React UI (TSX + CSS) on the fly.
    "/": index,
    "/api/files": finder.handler,
    // Public: the finder's `authorize` does not apply here. Pass an `authorize` of its own for private files.
    "/uploads/*": createFileServer({ driver, prefix: "/uploads" }),
  },
  development: process.env.NODE_ENV !== "production",
});

console.log(`theFinder on Bun → ${server.url}`);
