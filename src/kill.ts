import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const KILL_FILE = join(homedir(), '.mercari-agent', 'STOP');

export function killSwitchActive(): boolean {
  return existsSync(KILL_FILE);
}

export function assertNotKilled(): void {
  if (killSwitchActive()) {
    throw new Error(`kill switch active: ${KILL_FILE} exists. delete it to resume.`);
  }
}

export function killFilePath(): string {
  return KILL_FILE;
}
