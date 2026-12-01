const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('worker sends pending jobs to review without deleting images', async () => {
    const source = fs.readFileSync('src/infraestructure/services/storage/post-image-cleanup-worker.ts', 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    let update;
    let destroys = 0;
    const exports = {};
    vm.runInNewContext(code, {
        exports,
        require: name => {
            if (name === 'cloudinary') return { v2: { uploader: { destroy: async () => { destroys++; } } } };
            if (name.endsWith('prisma.client')) return { prisma: { postImageCleanup: { updateMany: async args => { update = args; } } } };
            return { processPostImageCleanup: async (_db, destroy) => { await destroy('posts/1/postImage/abcdef12345'); } };
        },
        process: { env: {} }, console,
        setTimeout: () => ({ unref() {} })
    });
    exports.startPostImageCleanupWorker();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(destroys, 0);
    assert.equal(update.where.status, 'PENDING');
    assert.equal(update.data.status, 'REVIEW');
});
