export interface CommandInvocation {
  command: string;
  args: string[];
  shell: boolean;
}

export function ruleVersion(source: string): string | undefined;

export function resolveNpmInvocation(
  args: string[],
  env?: NodeJS.ProcessEnv,
  platform?: NodeJS.Platform,
  execPath?: string,
): CommandInvocation;

export function resolvePythonInvocation(
  args: string[],
  platform?: NodeJS.Platform,
  probe?: (command: string, probeArgs: string[]) => boolean,
): CommandInvocation;
