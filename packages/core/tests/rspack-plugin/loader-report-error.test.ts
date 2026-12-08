import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { rspack } from '@rspack/core';
import { afterEach, expect, it, rs } from 'rstack/test';
import { RsdoctorRspackPlugin } from '@/rspack-plugin';

afterEach(() => {
  rs.restoreAllMocks();
});

it.each(['callback', 'async'])(
  'completes a loader using %s when reporting its result fails',
  async (completion) => {
    const root = fs.mkdtempSync(
      path.join(fs.realpathSync(tmpdir()), 'rsdoctor-report-error-'),
    );
    const entry = path.join(root, 'entry.js');
    const loader = path.resolve(
      __dirname,
      '../fixtures/loaders/completion.cjs',
    );
    const plugin = new RsdoctorRspackPlugin({
      disableClientServer: true,
      features: ['loader'],
      output: { mode: 'brief', reportDir: root, options: { type: ['json'] } },
    });
    rs.spyOn(plugin.sdk, 'reportLoader').mockImplementation(() => {
      throw new Error('report failed');
    });

    try {
      fs.writeFileSync(entry, 'export default 1;');
      const stats = await promisify(rspack)({
        mode: 'development',
        context: root,
        entry,
        output: { path: path.join(root, 'dist') },
        module: {
          rules: [
            { test: /\.js$/, use: [{ loader, options: { completion } }] },
          ],
        },
        plugins: [plugin],
      });
      expect(stats?.toJson({ all: false, errors: true }).errors).toEqual([]);
    } finally {
      await plugin.sdk.dispose();
      delete globalThis.__rsdoctor_sdk__;
      delete globalThis.__rsdoctor_sdks__;
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
