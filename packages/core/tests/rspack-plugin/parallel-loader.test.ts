import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Manifest } from '@rsdoctor/shared/types';
import { rspack } from '@rspack/core';
import { expect, it } from 'rstack/test';
import { RsdoctorRspackPlugin } from '@/rspack-plugin';

it.each(['return', 'callback', 'async'])(
  'reports a parallel loader using %s with the default server port',
  async (completion) => {
    const root = fs.mkdtempSync(
      path.join(fs.realpathSync(tmpdir()), 'rsdoctor-worker-'),
    );
    const entry = path.join(root, 'entry.js');
    const loader = path.resolve(__dirname, '../fixtures/loaders/simple.cjs');
    const plugin = new RsdoctorRspackPlugin({
      disableClientServer: true,
      features: ['loader'],
      output: { mode: 'brief', reportDir: root, options: { type: ['json'] } },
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
            {
              test: /\.js$/,
              use: [
                {
                  loader,
                  options: { completion },
                  parallel: { maxWorkers: 1 },
                },
              ],
            },
          ],
        },
        plugins: [plugin],
      });
      expect(stats?.toJson({ all: false, errors: true }).errors).toEqual([]);

      const report: Manifest.RsdoctorBriefData = JSON.parse(
        fs.readFileSync(path.join(root, 'rsdoctor-data.json'), 'utf8'),
      );
      expect(report.data.loader).toMatchObject([
        {
          resource: { path: entry },
          loaders: [
            {
              path: loader,
              startAt: expect.any(Number),
              endAt: expect.any(Number),
            },
          ],
        },
      ]);
    } finally {
      await plugin.sdk.dispose();
      delete globalThis.__rsdoctor_sdk__;
      delete globalThis.__rsdoctor_sdks__;
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
