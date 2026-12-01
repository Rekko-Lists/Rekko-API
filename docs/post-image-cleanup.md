# Post image cleanup: operational limits

The worker moves pending image cleanup jobs to `REVIEW` and never deletes
Cloudinary assets automatically. Preview and production share Cloudinary, so a
lookup in one database cannot establish that an image is unused. Manual review
must check both environments and other possible references before any deletion.

The unused `processPostImageCleanup` function implements the former automatic
deletion logic and must not be called: it cannot protect against references
created concurrently or in a different database. Do not reactivate it without
a design coordinating every writer and external deletion across environments.

The loop starts in the long-running Node server's listen callback (Render);
it does not run on Vercel, where the server does not listen. It also cannot
run while a Render service is sleeping. Persisted pending jobs can be retried
when a Node instance starts again. No external scheduler is provisioned here.

Deployments must replace or stop all older worker instances before relying on
manual-review mode; an already running older worker can still delete images.

The database migration must precede code that expects the table, and the
Prisma client must be generated in an isolated deployment build. Neither was
run against a real environment here. Failed post creation after upload is not
covered by this deletion queue.
