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
