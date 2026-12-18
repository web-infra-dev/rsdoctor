import { connect } from 'connect-next';
import http from 'http';
import os from 'os';
import gp from 'get-port';
import type { AddressInfo } from 'net';
import { execFileSync } from 'child_process';
import { Thirdparty } from '@rsdoctor/shared/types';

const MAX_PORT_ATTEMPTS = 20;
const FETCH_BLOCKED_PORTS = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77,
  79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135,
  137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531,
  532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720,
  1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6679, 6697, 10080,
]);

export const defaultHost = '127.0.0.1';
export const defaultPort = 0;

export function getNextPort(port: number) {
  if (port === 65_535) return defaultPort;

  let next = port + 1;
  while (FETCH_BLOCKED_PORTS.has(next)) {
    next++;
  }
  return next;
}

function validatePort(port: unknown): number {
  if (
    typeof port !== 'number' ||
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65_535
  ) {
    throw new RangeError(`Invalid port: ${String(port)}`);
  }

  return port;
}

export async function getPort(expectPort: number, host = defaultHost) {
  return gp({ port: expectPort, host });
}

export const createGetPortSyncFunctionString = (
  expectPort: number,
  host = defaultHost,
) => {
  const ports: number[] = [];
  let port = validatePort(expectPort);
  while (port !== 0 && ports.length < MAX_PORT_ATTEMPTS) {
    ports.push(port);
    port = getNextPort(port);
  }

  return `
(() => {
const net = require('net');

function getPort(expectPort, host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(expectPort, host, () => {
      const { port } = server.address();
      server.close(() => {
        resolve(port);
      });
    });
  });
}

async function getAvailablePort() {
  for (const port of ${JSON.stringify(ports)}) {
    try {
      return await getPort(port, ${JSON.stringify(host)});
    } catch (error) {
      if (error.code === 'EACCES') break;
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  return getPort(0, ${JSON.stringify(host)});
}

getAvailablePort().then(
  port => process.stdout.write(port.toString()),
  error => {
    process.stderr.write(String(error.code || error.message));
    process.exit(1);
  },
);
})();
`.trim();
};

export function getPortSync(
  expectPort: number,
  host = defaultHost,
): number | never {
  const statement =
    os.EOL === '\n'
      ? createGetPortSyncFunctionString(expectPort, host)
      : createGetPortSyncFunctionString(expectPort, host).replace(/\n/g, '');

  const port = execFileSync(process.execPath, ['-e', statement], {
    encoding: 'utf-8',
  });

  return Number(port);
}

export function createApp() {
  return connect();
}

export async function createServer(
  port: number,
  host = defaultHost,
): Promise<{
  app: Thirdparty.connect.Server;
  server: http.Server;
  port: number;
  close(): Promise<void> | never;
}> {
  const app = createApp();
  const server = http.createServer(app);

  const res = {
    app,
    server,
    port,
    close() {
      return new Promise<void>((resolve, reject) => {
        if ('closeAllConnections' in server) {
          (server as any).closeAllConnections();
        }
        if ('closeIdleConnections' in server) {
          (server as any).closeIdleConnections();
        }

        server.close((err) => {
          if (err) reject(err);
          resolve();
        });
      });
    },
  };

  return new Promise<typeof res>((resolve, reject) => {
    const onError = (error: Error) => {
      reject(error);
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      res.port = (server.address() as AddressInfo).port;
      resolve(res);
    });
  });
}
