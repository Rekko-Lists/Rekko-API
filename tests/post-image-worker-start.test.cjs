const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('worker schedules another review pass after a database failure', async () => {
    const source = fs.readFileSync('src/infraestructure/services/storage/post-image-cleanup-worker.ts', 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
    let scheduled = false;
    const exports = {};
    vm.runInNewContext(compiled, {
        exports,
        require: (name) => {
            if (name.endsWith('prisma.client')) return { prisma: { postImageCleanup: { updateMany: async () => { throw new Error('unavailable'); } } } };
            throw new Error(`Unexpected import: ${name}`);
        },
        process: { env: {} },
        console: { error() {} },
        setTimeout: () => { scheduled = true; return { unref() {} }; }
    });
    exports.startPostImageCleanupWorker();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(scheduled, true);
});
