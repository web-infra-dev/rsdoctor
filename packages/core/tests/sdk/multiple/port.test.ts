import { acquireBuildSession } from '@/rspack-plugin/session';
import { RsdoctorSDKController } from '@/sdk';
import { SDK } from '@rsdoctor/shared/types';
import { describe, expect, it } from 'rstack/test';

const createSlaves = (port?: number) => {
  const controller = new RsdoctorSDKController();
  const extraConfig = { server: { port } };
  const first = controller.createSlave({
    name: 'web',
    extraConfig,
    type: SDK.ToDataType.Normal,
  });
  const second = controller.createSlave({
    name: 'node',
    extraConfig,
    type: SDK.ToDataType.Normal,
  });
  return [first, second];
};

describe('multi-compiler server ports', () => {
  it('gives each compiler its own OS-assigned port by default', async () => {
    const slaves = createSlaves();
    expect(slaves.map((sdk) => sdk.server.port)).toEqual([0, 0]);

    try {
      await Promise.all(slaves.map((sdk) => sdk.bootstrap()));
      const [first, second] = slaves.map((sdk) => sdk.server.port);
      expect(first).toBeGreaterThan(0);
      expect(second).toBeGreaterThan(0);
      expect(first).not.toBe(second);
    } finally {
      await Promise.all(slaves.map((sdk) => sdk.dispose()));
    }
  });

  it('offsets later compilers from an explicit port', () => {
    const slaves = createSlaves(41000);
    expect(slaves.map((sdk) => sdk.server.port)).toEqual([41000, 41001]);
  });

  it('shares a build session between an omitted port and port 0', () => {
    const options = {
      multiCompiler: { enabled: true },
      output: { mode: 'normal', reportDir: '' },
    };
    const omitted = acquireBuildSession({ ...options, server: {} });
    const zero = acquireBuildSession({ ...options, server: { port: 0 } });
    const explicit = acquireBuildSession({ ...options, server: { port: 1 } });

    try {
      expect(zero.controller).toBe(omitted.controller);
      expect(explicit.controller).not.toBe(omitted.controller);
    } finally {
      omitted.release();
      zero.release();
      explicit.release();
    }
  });
});
