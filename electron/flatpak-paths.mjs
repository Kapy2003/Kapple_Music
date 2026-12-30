import path from 'path';
import { accessSync, constants, realpathSync, statSync } from 'fs';

// Flatpak exposes only existing XDG directories and skips any configured as
// the user's home. Electron also returns fallbacks for missing directories.
export function availableDownloadRoots(directories, home) {
    const realHome = realpathSync(home);
    const roots = new Set();
    for (const directory of directories) {
        if (!directory || !path.isAbsolute(directory)) continue;
        try {
            const resolved = realpathSync(directory);
            if (resolved === realHome || resolved === path.parse(resolved).root) continue;
            // The engine receives KAPPLE_EXPORT_ROOTS as a path list.
            if (resolved.includes(path.delimiter) || !statSync(resolved).isDirectory()) continue;
            accessSync(resolved, constants.W_OK | constants.X_OK);
            roots.add(resolved);
        } catch { /* unavailable in this sandbox */ }
    }
    return [...roots];
}

export function isWithinAllowedRoots(candidate, roots) {
    if (!path.isAbsolute(candidate)) return false;
    let resolvedCandidate;
    try {
        resolvedCandidate = realpathSync(candidate);
    } catch {
        return false;
    }

    return roots.some(root => {
        let resolvedRoot;
        try {
            resolvedRoot = realpathSync(root);
        } catch {
            return false;
        }
        const relative = path.relative(resolvedRoot, resolvedCandidate);
        return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
    });
}
