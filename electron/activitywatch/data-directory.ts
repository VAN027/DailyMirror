import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  readdirSync,
  rmSync,
} from 'fs';
import { cp } from 'fs/promises';
import { basename, isAbsolute, join, resolve } from 'path';
import { isPathInsideDir } from '../file-path-guard';

export const ACTIVITY_DIRECTORY_NAME = 'activity-recording-data';
const MARKER = '.dailymirror-activity-data';
const OWNER = 'DailyMirror activity data\n';
const samePath = (left: string, right: string): boolean =>
  resolve(left).toLowerCase() === resolve(right).toLowerCase();

export const assertActivityDirectory = (
  directory: string,
  defaultDirectory: string,
): void => {
  if (!isAbsolute(directory) || basename(directory) !== ACTIVITY_DIRECTORY_NAME)
    throw new Error('ACTIVITY_PATH');
  if (!existsSync(directory)) {
    if (!samePath(directory, defaultDirectory))
      throw new Error('ACTIVITY_DIRECTORY_MISSING');
    return;
  }
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
    throw new Error('ACTIVITY_PATH');
  if (!samePath(directory, defaultDirectory)) {
    const marker = join(directory, MARKER);
    if (
      !existsSync(marker) ||
      lstatSync(marker).isSymbolicLink() ||
      readFileSync(marker, 'utf8') !== OWNER
    )
      throw new Error('ACTIVITY_PATH');
  }
};

export const activityDirectoryTarget = (
  source: string,
  selectedParent: string,
): string => {
  const target = join(realpathSync(selectedParent), ACTIVITY_DIRECTORY_NAME);
  if (samePath(source, target)) return source;
  if (
    isPathInsideDir(source, target) ||
    isPathInsideDir(target, source) ||
    existsSync(target)
  )
    throw new Error('ACTIVITY_DIRECTORY_OCCUPIED');
  return target;
};

export const copyActivityDirectory = async (
  source: string,
  target: string,
): Promise<void> => {
  // Reserve a new app-owned child folder; never merge into a user's directory.
  mkdirSync(target);
  if (existsSync(source)) {
    for (const entry of readdirSync(source))
      await cp(join(source, entry), join(target, entry), {
        recursive: true,
        force: false,
        errorOnExist: true,
        filter: (candidate) => {
          if (lstatSync(candidate).isSymbolicLink()) throw new Error('ACTIVITY_PATH');
          return true;
        },
      });
  }
  const marker = join(target, MARKER);
  if (existsSync(marker)) {
    if (readFileSync(marker, 'utf8') !== OWNER) throw new Error('ACTIVITY_PATH');
  } else writeFileSync(marker, OWNER, { flag: 'wx', mode: 0o600 });
};

export const clearActivityDirectory = (
  directory: string,
  defaultDirectory: string,
): void => {
  assertActivityDirectory(directory, defaultDirectory);
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory)) {
    if (entry !== MARKER)
      rmSync(join(directory, entry), { recursive: true, force: true });
  }
};
