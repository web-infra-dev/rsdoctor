import fs from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SDK } from '@rsdoctor/shared/types';
import { rspack } from '@rspack/core';
import { afterEach, describe, expect, it, rs } from 'rstack/test';
import { RsdoctorRspackPlugin } from '@/rspack-plugin';
import { RsdoctorSDK } from '@/sdk';
import { SDKCore } from '@/sdk/sdk/core';

afterEach(() => {
  rs.restoreAllMocks();
  delete globalThis.__rsdoctor_sdk__;
  delete globalThis.__rsdoctor_sdks__;
});

function occupyPort() {
  return new Promise<{ port: number; close(): Promise<void> }>(
    (resolve, reject) => {
      const server = net.createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as net.AddressInfo;
        resolve({
          port,
          close: () =>
            new Promise<void>((res, rej) =>
              server.close((err) => (err ? rej(err) : res())),
            ),
        });
      });
    },
  );
}

describe('parallel loader server origin', () => {
  it.each(['default', 'occupied'])('reports with %s port', async (mode) => {
    const blocker = mode === 'occupied' ? await occupyPort() : undefined;
    const root = fs.mkdtempSync(
      path.join(fs.realpathSync(tmpdir()), 'rsdoctor-worker-'),
    );
    const entry = path.join(root, 'entry.js');
    const loader = path.resolve(__dirname, '../fixtures/loaders/simple.cjs');
    const plugin = new RsdoctorRspackPlugin({
      autoOpenBrowser: false,
      disableClientServer: false,
      features: ['loader'],
      output: { reportDir: root },
      printLog: { serverUrls: false },
      server: blocker && { port: blocker.port },
    });

    let resolveReport!: (data: SDK.LoaderData) => void;
    const reported = new Promise<SDK.LoaderData>((resolve) => {
      resolveReport = resolve;
    });
    const reportLoader = plugin.sdk.reportLoader.bind(plugin.sdk);
    rs.spyOn(plugin.sdk, 'reportLoader').mockImplementation((data) => {
      reportLoader(data);
      if (data.some((item) => item.loaders.some((l) => l.path === loader))) {
        resolveReport(data);
      }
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
              use: [{ loader, options: {}, parallel: { maxWorkers: 1 } }],
            },
          ],
        },
        plugins: [plugin],
      });
      expect(stats?.toJson({ all: false, errors: true }).errors).toEqual([]);
      expect(plugin.sdk.server.port).toBeGreaterThan(0);
      if (blocker) {
        expect(plugin.sdk.server.port).not.toBe(blocker.port);
      }

      await expect(reported).resolves.toMatchObject([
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
      await blocker?.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('waits for serverReady in beforeCompile only when a parallel loader is configured', async () => {
    const runCase = async (parallel: boolean) => {
      const sdk = new RsdoctorSDK({
        name: parallel ? 'parallel' : 'serial',
        root: process.cwd(),
        config: { noServer: true },
      });
      let resolveServer!: () => void;
      let resolveCore!: () => void;
      rs.spyOn(sdk.server, 'bootstrap').mockReturnValue(
        new Promise<void>((resolve) => {
          resolveServer = resolve;
        }),
      );
      rs.spyOn(SDKCore.prototype, 'bootstrap').mockReturnValue(
        new Promise<void>((resolve) => {
          resolveCore = resolve;
        }),
      );

      const plugin = new RsdoctorRspackPlugin({
        disableClientServer: true,
        features: ['loader'],
        sdkInstance: sdk,
      });
      const loader = path.resolve(__dirname, '../fixtures/loaders/simple.cjs');
      const compiler = rspack({
        module: {
          rules: [
            {
              test: /\.js$/,
              use: [
                parallel ? { loader, options: {}, parallel: true } : loader,
              ],
            },
          ],
        },
        plugins: [plugin],
      });

      let beforeCompileDone = false;
      const beforeCompile = compiler.hooks.beforeCompile
        .promise({} as never)
        .then(() => {
          beforeCompileDone = true;
        });

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(beforeCompileDone).toBe(!parallel);

      resolveServer();
      await beforeCompile;
      expect(beforeCompileDone).toBe(true);

      resolveCore();
      await plugin._bootstrapTask;
      await sdk.dispose();
    };

    await runCase(true);
    await runCase(false);
  });
});
