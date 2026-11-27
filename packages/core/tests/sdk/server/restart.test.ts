import net from 'node:net';
import { RsdoctorSDK } from '@/sdk';
import { describe, expect, it } from 'rstack/test';

const occupy = (port: number) =>
  new Promise<net.Server>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

describe('restarting a server with an OS-assigned port', () => {
  it('rebinds the previous port, or a new one when it is taken', async () => {
    const sdk = new RsdoctorSDK({ name: 'restart', root: process.cwd() });

    try {
      await sdk.bootstrap();
      const port = sdk.server.port;
      expect(port).toBeGreaterThan(0);

      await sdk.dispose();
      await sdk.bootstrap();
      expect(sdk.server.port).toBe(port);

      await sdk.dispose();
      const blocker = await occupy(port);
      try {
        await sdk.bootstrap();
        expect(sdk.server.port).toBeGreaterThan(0);
        expect(sdk.server.port).not.toBe(port);
      } finally {
        blocker.close();
      }
    } finally {
      await sdk.dispose();
    }
  });
});
