// Names that a file system can take for the same: macOS and Windows do not tell .github and .GitHub apart, nor two ways
// to write the same accent. On GitHub and on Linux they are two files.

/** The same text for all names that are one file somewhere. Upper case first: it joins more letters. */
export const sameName = (name: string): string => name.normalize('NFD').replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, '').toUpperCase().toLowerCase().normalize('NFC');

/** Each folder of a path, and the path itself. */
const steps = (file: string): string[] => file.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'));
/** The new paths of a change that are, on such a file system, a file or folder with another name: [new, there].
 *  AFTER: all files with the change; BEFORE: without it, whose own clashes are not the change's; TAKEN: names that
 *  are in use though git does not have them. */
export function clashes(added: readonly string[], before: readonly string[], after: readonly string[], taken: readonly string[] = []): [string, string][] {
  const known = new Set(before.flatMap(steps));
  const spelled = new Map<string, Set<string>>();
  for (const p of [...taken, ...new Set(after.flatMap(steps))]) {
    const key = sameName(p);
    spelled.set(key, (spelled.get(key) ?? new Set()).add(p));
  }
  return added.flatMap((file) => {
    for (const p of steps(file)) {
      const other = known.has(p) ? undefined : [...spelled.get(sameName(p)) ?? []].find((q) => q !== p);
      if (other !== undefined) return [[file, other] as [string, string]];
    }
    return [];
  });
}
