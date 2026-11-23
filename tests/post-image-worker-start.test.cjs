const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('worker requests invalidation when deleting a post image', async () => {
    const source = fs.readFileSync('src/infraestructure/services/storage/post-image-cleanup-worker.ts', 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    let options;
    const exports = {};
    vm.runInNewContext(compiled, {
        exports,
        require: (name) => {
            if (name === 'cloudinary') return { v2: { uploader: { destroy: async (_id, value) => { options = value; return { result: 'ok' }; } } } };
            if (name.endsWith('prisma.client')) return { prisma: {} };
            return { processPostImageCleanup: async (_db, destroy) => { await destroy('posts/42/postImage/abcdef12345'); } };
        },
        process: { env: {} },
        console,
        setTimeout: () => ({ unref() {} })
    });
    exports.startPostImageCleanupWorker();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(options.invalidate, true);
    assert.equal(options.resource_type, 'image');
    assert.equal(options.type, 'upload');
});
