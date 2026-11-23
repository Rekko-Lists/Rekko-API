const test = require('node:test');
const assert = require('node:assert/strict');
require('tsx/cjs');
const { postImagePublicId, processPostImageCleanup } = require('../src/infraestructure/services/storage/post-image-cleanup');
const { PostPrismaRepository } = require('../src/infraestructure/persistence/prisma/publication/Post.prisma.repository');

test('accepts only a canonical image owned by the post user', () => {
    assert.equal(postImagePublicId('https://res.cloudinary.com/example/image/upload/v123/posts/42/postImage/abcdef12345.webp', 'example', 42), 'posts/42/postImage/abcdef12345');
});

function fakeWorker(job, destroyResult = { result: 'ok' }) {
    const calls = [];
    const cleanup = {
        findMany: async () => [job],
        updateMany: async (args) => {
            calls.push(args);
            if (args.data.lockToken) return { count: 1 };
            return { count: 1 };
        }
    };
    const db = { postImageCleanup: cleanup, post: { findFirst: async () => null } };
    const destroy = async (id) => {
        calls.push(id);
        if (destroyResult instanceof Error) throw destroyResult;
        return destroyResult;
    };
    return { db, destroy, calls };
}

const job = {
    id: 1, userId: 42, photo: 'https://res.cloudinary.com/example/image/upload/v123/posts/42/postImage/abcdef12345.webp',
    attempts: 0
};

test('worker completes ok and not found results, and retries failed destroys', async () => {
    for (const result of [{ result: 'ok' }, { result: 'not found' }, { result: 'error' }, new Error('secret')]) {
        const { db, destroy, calls } = fakeWorker(job, result);
        await processPostImageCleanup(db, destroy, 'example', new Date('2026-01-01T00:00:00Z'));
        assert.equal(calls[2], 'posts/42/postImage/abcdef12345');
        assert.equal(calls[3].data.status, result.result === 'ok' || result.result === 'not found' ? 'DONE' : 'PENDING');
        assert.ok(!JSON.stringify(calls[3]).includes('secret'));
    }
});

test('worker never destroys unknown URLs and records them for review', async () => {
    const { db, destroy, calls } = fakeWorker({ ...job, userId: 43 });
    await processPostImageCleanup(db, destroy, 'example', new Date());
    assert.equal(calls.length, 2);
    assert.equal(calls[1].data.status, 'REVIEW');
});

test('a deleted post with no owner is retained for manual review', async () => {
    const { db, destroy, calls } = fakeWorker({ ...job, userId: null });
    await processPostImageCleanup(db, destroy, 'example');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].data.status, 'REVIEW');
});

test('worker does not destroy after losing its lease during reference lookup', async () => {
    let destroyed = false;
    let updates = 0;
    const { db } = fakeWorker(job);
    db.postImageCleanup.updateMany = async ({ data }) => {
        updates++;
        if (data.lockToken) return { count: 1 };
        return { count: 0 };
    };
    await processPostImageCleanup(db, async () => { destroyed = true; return { result: 'ok' }; }, 'example');
    assert.equal(destroyed, false);
    assert.equal(updates, 2);
});

test('worker skips an already claimed job', async () => {
    const { db, destroy, calls } = fakeWorker(job);
    db.postImageCleanup.updateMany = async (args) => { calls.push(args); return { count: 0 }; };
    await processPostImageCleanup(db, destroy, 'example', new Date());
    assert.equal(calls.length, 1);
});

test('a referenced image is retained and retried', async () => {
    const { db, destroy, calls } = fakeWorker(job);
    db.post.findFirst = async () => ({ postId: 99 });
    await processPostImageCleanup(db, destroy, 'example');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].data.status, 'PENDING');
    assert.equal(calls[1].data.attempts.increment, 1);
});

test('an ambiguous reference containing the image identifier blocks deletion', async () => {
    const { db, destroy, calls } = fakeWorker(job);
    db.post.findFirst = async ({ where }) => {
        const ambiguous = 'https://example.invalid/posts%2F42%2FpostImage%2Fabcdef12345.webp';
        return ambiguous.includes(where.photo.contains) ? { postId: 99 } : null;
    };
    await processPostImageCleanup(db, destroy, 'example');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].data.status, 'PENDING');
});

test('missing cloud configuration retries rather than rejecting a job', async () => {
    const { db, destroy, calls } = fakeWorker(job);
    await processPostImageCleanup(db, destroy, undefined);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].data.status, 'PENDING');
});

test('failed destroy remains pending and a later attempt completes it', async () => {
    const state = { ...job, status: 'PENDING', attempts: 0 };
    const db = {
        post: { findFirst: async () => null },
        postImageCleanup: {
            findMany: async () => state.status === 'PENDING' ? [{ ...state }] : [],
            updateMany: async ({ data }) => {
                if (data.status) {
                    state.status = data.status;
                    state.attempts += data.attempts.increment;
                    state.nextAttemptAt = data.nextAttemptAt;
                }
                return { count: 1 };
            }
        }
    };
    await processPostImageCleanup(db, async () => { throw new Error('temporary'); }, 'example');
    assert.equal(state.status, 'PENDING');
    assert.equal(state.attempts, 1);
    assert.ok(state.nextAttemptAt > new Date());
    await processPostImageCleanup(db, async () => ({ result: 'not found' }), 'example');
    assert.equal(state.status, 'DONE');
    assert.equal(state.attempts, 2);
});

test('expired locks can be reclaimed but stale completion cannot overwrite a new owner', async () => {
    const state = { ...job, status: 'PENDING', lockToken: 'old', lockedUntil: new Date(0), nextAttemptAt: new Date(0) };
    const db = {
        post: { findFirst: async () => null },
        postImageCleanup: {
            findMany: async () => [{ ...state }],
            updateMany: async ({ where, data }) => {
                if (data.lockToken) {
                    if (state.status !== 'PENDING' || (state.lockedUntil && state.lockedUntil > new Date())) return { count: 0 };
                    Object.assign(state, data);
                    return { count: 1 };
                }
                if (!data.status) {
                    return { count: where.lockToken === state.lockToken && state.lockedUntil > new Date() ? 1 : 0 };
                }
                if (where.lockToken !== state.lockToken || state.status !== 'PENDING') return { count: 0 };
                state.status = data.status;
                return { count: 1 };
            }
        }
    };
    await processPostImageCleanup(db, async () => {
        state.lockToken = 'new-owner';
        return { result: 'ok' };
    }, 'example');
    assert.equal(state.status, 'PENDING');
    assert.equal(state.lockToken, 'new-owner');
});

test('concurrent workers claim only once while a lock is live', async () => {
    let locked = false;
    let release;
    const wait = new Promise((resolve) => { release = resolve; });
    let destroys = 0;
    const db = {
        post: { findFirst: async () => null },
        postImageCleanup: {
            findMany: async () => [job],
            updateMany: async ({ data }) => {
                if (data.lockToken) {
                    if (locked) return { count: 0 };
                    locked = true;
                }
                return { count: 1 };
            }
        }
    };
    const destroy = async () => { destroys++; await wait; return { result: 'ok' }; };
    const first = processPostImageCleanup(db, destroy, 'example');
    const second = processPostImageCleanup(db, destroy, 'example');
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await Promise.all([first, second]);
    assert.equal(destroys, 1);
});

test('deleting post creates cleanup within the same transaction', async () => {
    const calls = [];
    const tx = {
        post: {
            findUnique: async () => ({ createdAt: new Date() }),
            delete: async () => ({ postId: 7, userId: 42, photo: job.photo })
        },
        animePost: { findMany: async () => [] },
        animePostRecommendation: { deleteMany: async () => {} },
        postImageCleanup: { create: async (data) => calls.push(data) }
    };
    const db = { $transaction: async (fn) => { calls.push('begin'); await fn(tx); calls.push('commit'); } };
    assert.equal(await new PostPrismaRepository(db).delete({ postId: 7 }), true);
    assert.equal(calls[0], 'begin');
    assert.deepEqual(calls[1].data, { postId: 7, userId: 42, photo: job.photo });
    assert.equal(calls[2], 'commit');
});

test('queue insertion failure prevents transaction commit', async () => {
    let committed = false;
    const tx = {
        post: { findUnique: async () => null, delete: async () => ({ postId: 7, userId: 42, photo: job.photo }) },
        animePost: { findMany: async () => [] },
        animePostRecommendation: { deleteMany: async () => {} },
        postImageCleanup: { create: async () => { throw new Error('queue failed'); } }
    };
    const db = { $transaction: async (fn) => { await fn(tx); committed = true; } };
    await assert.rejects(() => new PostPrismaRepository(db).delete({ postId: 7 }));
    assert.equal(committed, false);
});

test('duplicate deletion cannot enqueue the same post twice', async () => {
    let exists = true;
    const queued = [];
    const tx = {
        post: {
            findUnique: async () => exists ? { createdAt: new Date() } : null,
            delete: async () => {
                if (!exists) throw new Error('missing');
                exists = false;
                return { postId: 7, userId: 42, photo: job.photo };
            }
        },
        animePost: { findMany: async () => [] },
        animePostRecommendation: { deleteMany: async () => {} },
        postImageCleanup: { create: async ({ data }) => queued.push(data) }
    };
    const repo = new PostPrismaRepository({ $transaction: async (fn) => fn(tx) });
    await repo.delete({ postId: 7 });
    await assert.rejects(() => repo.delete({ postId: 7 }));
    assert.equal(queued.length, 1);
});

test('rejects foreign, transformed and ambiguous URLs', () => {
    const paths = [
        'http://res.cloudinary.com/example/image/upload/v123/posts/42/postImage/abcdef12345.webp',
        'https://res.cloudinary.com/other/image/upload/v123/posts/42/postImage/abcdef12345.webp',
        'https://res.cloudinary.com/example/image/upload/c_fill/v123/posts/42/postImage/abcdef12345.webp',
        'https://res.cloudinary.com/example/image/upload/v123/posts/43/postImage/abcdef12345.webp',
        'https://res.cloudinary.com/example/image/upload/v123/posts/42/postImage/abcdef12345.webp?x=1',
        'https://res.cloudinary.com@example.com/example/image/upload/v123/posts/42/postImage/abcdef12345.webp',
        'https://res.cloudinary.com/example/image/upload/v123/posts/42/postImage/abcdef12345.jpg'
    ];
    for (const path of paths) assert.equal(postImagePublicId(path, 'example', 42), null);
});
