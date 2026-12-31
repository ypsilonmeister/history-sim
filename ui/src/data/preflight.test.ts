import { describe, expect, it } from 'vitest';
import {
  resolveNpmInvocation,
  resolvePythonInvocation,
  ruleVersion,
} from '../../scripts/preflight.mjs';

describe('preflight helpers', () => {
  describe('ruleVersion', () => {
    it('extracts RULE_VERSION string literal', () => {
      expect(ruleVersion("export const RULE_VERSION = 'e4-0.49';\n")).toBe('e4-0.49');
    });

    it('returns undefined when RULE_VERSION is absent', () => {
      expect(ruleVersion('export const OTHER = 1;')).toBeUndefined();
    });
  });

  describe('resolveNpmInvocation', () => {
    it.each([
      ['win32', 'C:\\Program Files\\nodejs\\node.exe', 'C:\\npm\\bin\\npm-cli.js'],
      ['win32', 'C:\\node.exe', 'C:\\npm\\bin\\npm-cli.cjs'],
      ['linux', '/usr/bin/node', '/usr/lib/node_modules/npm/bin/npm-cli.mjs'],
    ] as const)('uses execPath directly when npm_execpath is a JS entry (%s, %s)', (platform, execPath, npmExecPath) => {
      expect(resolveNpmInvocation(['run', '-s', 'typecheck'], { npm_execpath: npmExecPath }, platform, execPath)).toEqual({
        command: execPath,
        args: [npmExecPath, 'run', '-s', 'typecheck'],
        shell: false,
      });
    });

    it('falls back to npm.cmd with shell on win32 when npm_execpath is unset or non-JS', () => {
      expect(resolveNpmInvocation(['test', '--silent'], {}, 'win32', 'C:\\node.exe')).toEqual({
        command: 'npm.cmd',
        args: ['test', '--silent'],
        shell: true,
      });
      expect(resolveNpmInvocation(['test', '--silent'], { npm_execpath: 'C:\\tools\\npm.cmd' }, 'win32', 'C:\\node.exe')).toEqual({
        command: 'npm.cmd',
        args: ['test', '--silent'],
        shell: true,
      });
    });

    it('falls back to npm without shell on non-win32 when npm_execpath is unset or non-JS', () => {
      expect(resolveNpmInvocation(['test', '--silent'], {}, 'linux', '/usr/bin/node')).toEqual({
        command: 'npm',
        args: ['test', '--silent'],
        shell: false,
      });
      expect(resolveNpmInvocation(['test', '--silent'], { npm_execpath: '/usr/bin/npm' }, 'darwin', '/usr/local/bin/node')).toEqual({
        command: 'npm',
        args: ['test', '--silent'],
        shell: false,
      });
    });
  });

  describe('resolvePythonInvocation', () => {
    it('probes python -> py -3 -> python3 on win32 and selects the first working candidate', () => {
      const seen: Array<[string, string[]]> = [];
      const result = resolvePythonInvocation(['data/pilot/validate.py'], 'win32', (command, probeArgs) => {
        seen.push([command, probeArgs]);
        return command === 'py' && probeArgs[0] === '-3';
      });
      expect(seen).toEqual([
        ['python', ['--version']],
        ['py', ['-3', '--version']],
      ]);
      expect(result).toEqual({
        command: 'py',
        args: ['-3', 'data/pilot/validate.py'],
        shell: false,
      });
    });

    it('probes python3 -> python on non-win32 and falls back to python', () => {
      const seen: Array<[string, string[]]> = [];
      const result = resolvePythonInvocation(['-m', 'unittest'], 'linux', (command, probeArgs) => {
        seen.push([command, probeArgs]);
        return command === 'python';
      });
      expect(seen).toEqual([
        ['python3', ['--version']],
        ['python', ['--version']],
      ]);
      expect(result).toEqual({
        command: 'python',
        args: ['-m', 'unittest'],
        shell: false,
      });
    });

    it('falls back to the first platform candidate when all probes fail', () => {
      expect(resolvePythonInvocation(['script.py'], 'win32', () => false)).toEqual({
        command: 'python',
        args: ['script.py'],
        shell: false,
      });
      expect(resolvePythonInvocation(['script.py'], 'linux', () => false)).toEqual({
        command: 'python3',
        args: ['script.py'],
        shell: false,
      });
    });
  });
});
