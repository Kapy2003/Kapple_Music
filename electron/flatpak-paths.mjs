import path from 'path';
import { realpathSync } from 'fs';

export function isWithinAllowedRoots(candidate, roots) {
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
