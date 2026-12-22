---
"@thefinder/core": minor
"@thefinder/react": minor
"@thefinder/next": patch
---

Security and data safety:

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
