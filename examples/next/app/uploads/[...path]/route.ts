import { createUploadsRoute } from "@thefinder/next";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Serves `<project root>/uploads/**` at `/uploads/**`, including files uploaded after the build.
 * Public: the finder's `authorize` does not apply here. Pass an `authorize` of its own for private files. */
export const { GET, HEAD } = createUploadsRoute();
