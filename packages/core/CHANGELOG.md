# @thefinder/core

## 0.9.0

### Minor Changes

- caf466e: Security and data safety:
  
  - Moving a folder to another volume is refused (`HIDDEN_ITEMS`) when it contains hidden files, which used to be deleted without being copied.
  - `permission` is checked on every path an operation creates, and renaming, moving or restoring a folder needs `read` on everything inside it.
  - A differently cased path no longer gets past `permission` rules through a link inside the root.
  - Files uploaded at the same time under the same name are all kept.
  - Upload chunks cannot leave holes in a file; `extract` limits the number of entries (`maxExtractEntries`, default 50 000), respects `maxUploadSize` per file and removes what it unpacked when it fails.
  - Only real raster images reach the image decoders. The optional `sharp` peer is now `>=0.35.5`, because older versions have known vulnerabilities.
  - S3 error details go to the server log instead of the client, and `denyExtensions` also covers names such as `.php`.
  
  Lighter on the server and the browser:
  
  - Version histories are scanned once per command instead of once per folder.
  - Searches and folder sizes stop when the client cancels the request, also behind `toNodeHandler`.
  - S3 search skips internal folders and reports `truncated` when it stops early; trashing files takes fewer requests.
  - ZIP checksums use the native implementation when there is one.
  - An image that cannot be turned into a thumbnail is not sent in full size any more, and is not tried again until it changes. Bulk image processing handles one image at a time.
  - Uploading thousands of files no longer slows down the page, and the details panel stops loading images the user has moved past.
  
  **Upgrading** (check each line against your project; no code change is needed when none applies):
  
  - `sharp` installed: run `npm i sharp@^0.35.5`. Older versions no longer satisfy the peer range.
  - `permission` callback: it is now also called with `"write"` for the path being created (`/docs/new.txt`, not only `/docs`), and with `"read"` for every item inside a folder that is renamed, moved or restored. Rules that allow `write` on a folder but not on its children now block creating files there.
  - Code that handles API error codes: add `HIDDEN_ITEMS` (409, from `paste` with `cut` between volumes). Copy the folder instead.
  - Code that calls `cmd=thumb` directly: it can answer 400 or 413 for an image over 1 MiB that has no thumbnail. Show an icon on `<img onError>`; the React UI already does.
  - Archives with more than 50 000 entries: raise `maxExtractEntries`.
  - Code that parses S3 error messages from API responses: the details are only in the server log now.
  - Custom `StorageDriver`: nothing is required. Optional additions are `remove(path, kind?)`, `search(path, match, limit, options?)` with `maxScanned`, `exclude`, `signal` and `onTruncated`, and `UploadChunk.overwrite` (when `false`, throw `EXISTS` on the last chunk instead of replacing a file).
  - Private files under `/uploads`: `authorize` and `permission` never applied to `createUploadsRoute` and `createFileServer`. Pass them their own `authorize`.
  - Small or shared server, recommended: set `maxRequestSize` (at least `chunkSize` plus 1 MiB; larger if big images are saved from the editor), `maxExtractSize`, `maxUploadSize` per volume and `thumbnails.concurrency: 1`.

## 0.8.0

### Patch Changes

- a09529f: Security fixes from an audit of the engine and drivers:
  
  - `parents` and `stats` no longer reveal files the `permission` callback hides.
  - Folder uploads (`relativePath`) need write access on every folder they create or fill.
  - `paste` with `conflict: "overwrite"` checks the target name and delete access on everything it replaces before deleting anything.
  - On case-insensitive disks, a differently cased path ("/SECRET") no longer gets past `permission` rules or the reserved-folder check; a case-only rename no longer replaces another file on case-sensitive disks.
  - `put` (new file) and `mkfile` respect `maxUploadSize` and `maxEditSize`, and S3 chunked uploads must add up to their declared size.
  - New opt-in `maxRequestSize` option caps POST bodies (no limit by default), and the CSRF header is now checked before the body is read.
  - Presigned S3 URLs serve files with the type of their current name, so a renamed HTML file is not served as HTML.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.1

### Patch Changes

- ba10ec0: Fix the homepage, docs, demo and logo links on npm: GitHub Pages paths are case-sensitive, so they now point to `alperkosay.github.io/theFinder`.

## 0.5.0

### Minor Changes

- f547cb5: Show how much each image would shrink before running "Optimize images". The dialog lists the estimated size and change of every image (e.g. `18 KB → ≈ 5.7 KB −68%`), marks the ones that would be skipped, and sums them up in the footer. Estimates follow the size, format and quality settings and are worked out again a moment after each change.
  
  `transform` takes a `dryRun` option: the images are encoded and their sizes reported, but nothing is written.
- 9e460d4: Add the `onEntriesChanged` option. It is called after storage changes that move, remove, restore or replace existing entries, with structured events (`moved`, `trashed`, `restored`, `deleted`, `purged`, `replaced`), so an application that refers to files by its own id (for example a CMS with a `uuid → path` table) can keep up when a path changes. One call per command, before `onAfterCommand`; a folder is a single event; paths are the real outcome (a clash rename, a restore to another name); a command that fails half way still reports what it did. Items removed by the trash retention period are reported as `purged`. `EntryChange` is exported. Nothing changes when the option is not set.

## 0.4.0

### Minor Changes

- 9277aa9: Quicker editing and more size information:
  
  - The context menu has "Edit" right under "Open": the image editor for pictures, the code editor for text files. "Open with" now only lists custom editors.
  - The image editor shows the estimated size of the result (e.g. `21 KB → 2.6 KB −88%`) and updates it a moment after each crop, resize, format or quality change.
  - The details panel works out folder sizes on its own, without a "Calculate" click: for a selected folder, for a selection with folders, and for the open folder when nothing is selected. Results are remembered until the files change.
  - The bulk image optimizer shows a growth as `+12%` instead of `12%`.
  - `client.size()` takes an optional `AbortSignal`.

## 0.3.1

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

### Minor Changes

- ffefa5f: ciFinder is now theFinder. The packages moved from `@ci-finder/*` to `@thefinder/*`; the old packages are deprecated.
  
  | Before | After |
  |---|---|
  | `@ci-finder/core`, `/next`, `/react`, `/ckeditor` | `@thefinder/core`, `/next`, `/react`, `/ckeditor` |
  | `<CiFinder />`, `CiFinderProps` | `<TheFinder />`, `TheFinderProps` |
  | `createCiFinder`, `CiFinderOptions`, `CiFinderError`, `isCiFinderError` | `createTheFinder`, `TheFinderOptions`, `TheFinderError`, `isTheFinderError` |
  | `CiFinderClient` | `TheFinderClient` |
  | `registerCiFinder`, CKEditor toolbar button and config key `ciFinder` | `registerTheFinder`, toolbar button and config key `theFinder` |
  | CSS classes and variables `.cf-*`, `--cf-*` | `.tf-*`, `--tf-*` |
  | request header `x-ci-finder` | `x-thefinder` |
  | hidden folders `.cf-trash`, `.cf-versions`, `.cf-thumbs` | `.tf-trash`, `.tf-versions`, `.tf-thumbs` |
  | default `persistKey` `"ci-finder"` | `"thefinder"` |
  
  To keep the trash and version history of an existing volume, rename its three hidden folders (for example `mv uploads/.cf-trash uploads/.tf-trash`); `.cf-thumbs` can simply be deleted.

## 0.1.1

### Patch Changes

- d1ac763: Richer npm pages: package READMEs with badges, quick starts and links to the English and Turkish docs; better descriptions, keywords and homepage links.
