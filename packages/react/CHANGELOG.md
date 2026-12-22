# @thefinder/react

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

### Patch Changes

- Updated dependencies [caf466e]
  - @thefinder/core@0.9.0

## 0.8.0

### Minor Changes

- b122a37: New `dashboard` prop: `dashboard={false}` hides the storage dashboard button in the header and its entry in the "More" menu.

### Patch Changes

- Updated dependencies [a09529f]
  - @thefinder/core@0.8.0

## 0.7.0

### Minor Changes

- 01cccc6: Freshly uploaded files (and the top-level folders of folder uploads) now come up selected, as long as you haven't picked something else while they were uploading.

### Patch Changes

- @thefinder/core@0.7.0

## 0.6.0

### Minor Changes

- 3d5005e: theFinder can run in its own browser window, like elFinder: `openFilePicker({ popup: true })` (or `useFilePicker`, or the CKEditor connector's `picker` option) opens the picker in a popup and resolves the same way, and `openFinderWindow(props)` opens the whole file manager. The window renders from the opening page with its stylesheets, so there is no extra page to serve. If the browser blocks the popup, the picker falls back to the dialog.

### Patch Changes

- 3d5005e: Dialogs stay centered under CSS resets that zero every margin (Tailwind v4 preflight, shadcn/ui) instead of sticking to the top left corner. Window-like dialogs (storage, version history, image optimization, Quick Look, code and image editors) can now be moved by their title bar, like the file picker; double click the title bar to center again. Confirmation and prompt dialogs stay put.
- @thefinder/core@0.6.0

## 0.5.1

### Patch Changes

- ba10ec0: Fix the homepage, docs, demo and logo links on npm: GitHub Pages paths are case-sensitive, so they now point to `alperkosay.github.io/theFinder`.
- Updated dependencies [ba10ec0]
  - @thefinder/core@0.5.1

## 0.5.0

### Minor Changes

- f547cb5: Show how much each image would shrink before running "Optimize images". The dialog lists the estimated size and change of every image (e.g. `18 KB → ≈ 5.7 KB −68%`), marks the ones that would be skipped, and sums them up in the footer. Estimates follow the size, format and quality settings and are worked out again a moment after each change.
  
  `transform` takes a `dryRun` option: the images are encoded and their sizes reported, but nothing is written.

### Patch Changes

- Updated dependencies [f547cb5]
- Updated dependencies [9e460d4]
  - @thefinder/core@0.5.0

## 0.4.0

### Minor Changes

- 9277aa9: Quicker editing and more size information:
  
  - The context menu has "Edit" right under "Open": the image editor for pictures, the code editor for text files. "Open with" now only lists custom editors.
  - The image editor shows the estimated size of the result (e.g. `21 KB → 2.6 KB −88%`) and updates it a moment after each crop, resize, format or quality change.
  - The details panel works out folder sizes on its own, without a "Calculate" click: for a selected folder, for a selection with folders, and for the open folder when nothing is selected. Results are remembered until the files change.
  - The bulk image optimizer shows a growth as `+12%` instead of `12%`.
  - `client.size()` takes an optional `AbortSignal`.

### Patch Changes

- Updated dependencies [9277aa9]
  - @thefinder/core@0.4.0

## 0.3.1

### Patch Changes

- 69df986: Fix context menus near the bottom and in a moved picker. A menu with no room below the pointer now opens above it, or ends at the bottom edge when it does not fit there either, instead of jumping to the top of the screen. The picker is now moved with its position instead of a transform, so context menus, Quick Look and the editors inside a dragged picker stay where they belong.
- 41017eb: Open context menus at the pointer on pages that style `<dialog>` themselves. A host rule such as `dialog { transform: translate(-50%, -50%) }` made the picker the containing block of its menus, so they opened shifted, e.g. in the picker launched from CKEditor. Menus now render in the top layer (popover) and are placed against the viewport whatever their ancestors do, and moving the picker no longer jumps when the page centers dialogs with a transform.
- @thefinder/core@0.3.1

## 0.3.0

### Minor Changes

- 0d26513: Move the picker by dragging its header, like a window, from `openFilePicker`, `useFilePicker` and the CKEditor plugins alike. It always opens centered, cannot be dragged off screen, and a double click on the header puts it back in the middle. Full-screen pickers on small screens stay put.
- 0d26513: Reopen the folder the user was last in. The folder is kept in localStorage next to the view preferences (`persistKey`), so the file manager and the picker (CKEditor included) each come back where they were left. A deleted or no longer allowed folder falls back to the root. `initialFolder` still wins; `rememberFolder={false}` turns it off.

### Patch Changes

- @thefinder/core@0.3.0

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

### Patch Changes

- 416329c: Show the new image right after saving it in the image editor. On volumes with a public `url`, previews, Quick Look and the details panel used the bare file URL, so the browser kept showing the copy it had already loaded. Display URLs now carry the modification time; "Copy link" and the details panel still give the clean public URL.
- d325b48: Fix submenus ("Open with", "View", "Sort by") opening in the wrong place, clipped and blanking their parent menu in the macOS skin. Submenus now render next to their parent menu and open to the left when there is no room on the right.
- Updated dependencies [ffefa5f]
  - @thefinder/core@0.2.0

## 0.1.1

### Patch Changes

- d1ac763: Richer npm pages: package READMEs with badges, quick starts and links to the English and Turkish docs; better descriptions, keywords and homepage links.
- Updated dependencies [d1ac763]
  - @ci-finder/core@0.1.1
