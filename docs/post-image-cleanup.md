# Post image cleanup: operational limits

This implementation is **not ready for deployment as a safety guarantee**.
The reference lookup, lease renewal and Cloudinary request are separate
operations. A new reference may appear after the lookup, or a process may
pause after renewal until its lease expires and then still issue the request.
Another worker can take over in the meantime. The token prevents stale queue
updates, not stale Cloudinary requests. Safe deployment requires a design
coordinating every reference writer and external deletion, including crash
recovery and protection against reuse of a public ID.

The current post creation route uploads a newly generated 11-hex-character
random ID before inserting the post; it does not expose a photo URL in the
create input. This reduces normal application-level reuse but is not a
uniqueness guarantee and does not constrain other writers or legacy data.
References containing the raw random suffix block deletion; encoded suffixes
and references created concurrently may not be detected. Unknown URLs and
null owners remain in `REVIEW` for manual investigation.

The loop starts in the long-running Node server's listen callback (Render);
it does not run on Vercel, where the server does not listen. It also cannot
run while a Render service is sleeping. Persisted pending jobs can be retried
when a Node instance starts again. No external scheduler is provisioned here.

Destroy requests ask Cloudinary to invalidate CDN copies. Propagation is
asynchronous, generally seconds to minutes, and browser caches and Cloudinary
invalidation limitations can retain copies beyond the request.

The database migration must precede code that expects the table, and the
Prisma client must be generated in an isolated deployment build. Neither was
run against a real environment here. Failed post creation after upload is not
covered by this deletion queue.
