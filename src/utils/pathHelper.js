const fs = require('fs');
const path = require('path');

/**
 * Sanitizes client name for folder naming in CAPITAL LETTERS.
 */
function sanitizeClientFolderNamePart(clientName) {
    const cleaned = String(clientName || 'UNKNOWN_CLIENT')
        .trim()
        .replace(/[<>:"/\\|?*]+/g, '_')
        .replace(/\s+/g, ' ')
        .toUpperCase();
    return cleaned || 'UNKNOWN_CLIENT';
}

/**
 * Builds canonical client folder name: "<clientId>-<CAPITAL CLIENT NAME>"
 */
function buildClientFolderName(clientId, clientName) {
    const idStr = String(clientId || '').trim();
    const namePart = sanitizeClientFolderNamePart(clientName);
    return idStr ? `${idStr}-${namePart}` : namePart;
}

/**
 * Sanitizes employee name for folder naming in CAPITAL LETTERS.
 */
function sanitizeEmployeeFolderNamePart(empName) {
    const cleaned = String(empName || 'UNKNOWN_EMPLOYEE')
        .trim()
        .replace(/[<>:"/\\|?*]+/g, '_')
        .replace(/\s+/g, ' ')
        .toUpperCase();
    return cleaned || 'UNKNOWN_EMPLOYEE';
}

/**
 * Builds canonical employee folder name: "<empId>-<CAPITAL EMPLOYEE NAME>"
 */
function buildEmployeeFolderName(empId, empName) {
    const idStr = String(empId || '').trim();
    const namePart = sanitizeEmployeeFolderNamePart(empName);
    return idStr ? `${idStr}-${namePart}` : namePart;
}

/**
 * Sanitizes site name for folder naming in CAPITAL LETTERS.
 */
function sanitizeSiteFolderNamePart(siteName) {
    const cleaned = String(siteName || 'UNKNOWN_SITE')
        .trim()
        .replace(/[<>:"/\\|?*]+/g, '_')
        .replace(/\s+/g, ' ')
        .toUpperCase();
    return cleaned || 'UNKNOWN_SITE';
}

/**
 * Builds canonical site folder name: "<siteId>-<CAPITAL SITE NAME>"
 */
function buildSiteFolderName(siteId, siteName) {
    const idStr = String(siteId || '').trim();
    const namePart = sanitizeSiteFolderNamePart(siteName);
    return idStr ? `${idStr}-${namePart}` : namePart;
}

/**
 * Formats a numeric client ID to at least 6 digits (e.g. 0 -> "000000", 200000 -> "200000").
 */
function formatClientId(num) {
    return String(num).padStart(6, '0');
}

/**
 * Returns the numeric ID range { base, max } for a client name's starting letter:
 * A -> 000001..099999 (100000..199999 skipped), B -> 200001..299999, C -> 300001..399999, ..., Z -> 2600001..2699999.
 * Non-A-Z fallback -> 2700001..2799999.
 */
function getClientIdRangeForName(clientName) {
    const trimmed = String(clientName || '').trim().toUpperCase();
    const firstChar = trimmed.charAt(0);
    const code = firstChar ? firstChar.charCodeAt(0) : 0;
    if (code === 65) {
        return { base: 1, max: 99999, letter: 'A' };
    }
    if (code >= 66 && code <= 90) {
        const letterIndex = code - 64; // B=2, C=3, ..., Z=26
        const prefix = letterIndex * 100000;
        return { base: prefix + 1, max: prefix + 99999, letter: firstChar };
    }
    return { base: 2700001, max: 2799999, letter: 'OTHER' };
}

/**
 * Resolves an existing folder inside parentDir using case-insensitive matching.
 * Falls back to returning the desired path if no match is found.
 */
function resolveExistingFolder(parentDir, desiredName) {
    if (!parentDir || !desiredName) return path.join(parentDir || '', desiredName || '');
    try {
        if (fs.existsSync(parentDir)) {
            const entries = fs.readdirSync(parentDir);
            const lowerDesired = desiredName.toLowerCase().trim();
            const match = entries.find(e => e.toLowerCase().trim() === lowerDesired);
            if (match) {
                return path.join(parentDir, match);
            }
        }
    } catch (e) {}
    return path.join(parentDir, desiredName);
}

function escapeRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeFolderMatchKey(str) {
    return String(str || '')
        .trim()
        .replace(/[<>:"/\\|?*]+/g, '_')
        .replace(/[-_\s]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

/**
 * Resolves an existing client folder inside client_master using:
 * 1. Exact/case-insensitive match on preferredFolderName (e.g. "100000-ACME INFRA")
 * 2. Prefix match on "<clientId>-" / "<clientId> " / "<clientId>_" (e.g. "100000-...")
 * 3. Legacy exact match on "<clientId>" (e.g. "00001")
 */
function resolveExistingClientFolder(clientMasterRoot, clientShortId, preferredFolderName = '') {
    const rawId = String(clientShortId || '').trim();
    const idPrefix = rawId.includes('-') ? rawId.split('-')[0].trim() : rawId;
    const desired = String(preferredFolderName || rawId || 'unknown_client').trim();
    if (!clientMasterRoot || !desired) return path.join(clientMasterRoot || '', desired || '');
    try {
        if (fs.existsSync(clientMasterRoot)) {
            const entries = fs.readdirSync(clientMasterRoot);
            if (entries.includes(desired)) {
                return path.join(clientMasterRoot, desired);
            }
            const lowerDesired = desired.toLowerCase();
            const caseMatch = entries.find(e => e.toLowerCase().trim() === lowerDesired);
            if (caseMatch) {
                return path.join(clientMasterRoot, caseMatch);
            }
            if (idPrefix && idPrefix !== 'unknown_client') {
                const delimRegex = new RegExp(`^${escapeRegExp(idPrefix)}[-_\\s]+`, 'i');
                const prefixMatch = entries.find(e => delimRegex.test(e));
                if (prefixMatch) {
                    return path.join(clientMasterRoot, prefixMatch);
                }
                const lowerId = idPrefix.toLowerCase();
                const legacyMatch = entries.find(e => e.toLowerCase().trim() === lowerId);
                if (legacyMatch) {
                    return path.join(clientMasterRoot, legacyMatch);
                }
            }
        }
    } catch (e) {}
    return path.join(clientMasterRoot, desired);
}

/**
 * Finds all directories inside clientMasterRoot belonging to a deleted client record.
 * Handles "{id}-{name}", "{id} - {name}", "{id} {name}", "{id}_{name}", "{id}" only,
 * exact record.folderName / storagePath basename, or exact clientName-only folders (safely).
 */
function findMatchingClientFoldersForDeletion(clientMasterRoot, record, otherClients = []) {
    if (!clientMasterRoot || !record || !fs.existsSync(clientMasterRoot)) return [];
    const resolvedRoot = path.resolve(clientMasterRoot);

    const rawId = String(record.clientId || '').trim();
    const idPrefix = rawId.includes('-') ? rawId.split('-')[0].trim() : rawId;
    const rawName = String(record.clientName || '').trim();
    const sanitizedName = rawName ? sanitizeClientFolderNamePart(rawName) : '';
    const storedFolder = String(record.folderName || '').trim();
    const storageBase = record.storagePath && path.basename(path.dirname(record.storagePath)).toLowerCase() === 'client_master'
        ? path.basename(record.storagePath).trim()
        : '';

    const exactCandidates = new Set(
        [
            storedFolder,
            storageBase,
            rawId && rawName ? buildClientFolderName(rawId, rawName) : '',
            rawId && rawName ? `${rawId}-${rawName}` : '',
            rawId && rawName ? `${rawId} - ${rawName}` : '',
            rawId && rawName ? `${rawId} ${rawName}` : '',
            rawId && rawName ? `${rawId}_${rawName}` : '',
            rawId
        ]
            .filter(Boolean)
            .map(s => s.toLowerCase())
    );

    const normalizedCandidates = new Set(
        [
            storedFolder,
            storageBase,
            rawId && rawName ? `${rawId} ${sanitizedName}` : '',
            rawId && rawName ? `${rawId} ${rawName}` : ''
        ]
            .filter(Boolean)
            .map(normalizeFolderMatchKey)
            .filter(Boolean)
    );

    const nameOnlyNormalized = new Set(
        [rawName, sanitizedName]
            .filter(Boolean)
            .map(normalizeFolderMatchKey)
            .filter(Boolean)
    );

    const otherNormalizedNames = new Set();
    const otherClientIds = new Set();
    for (const oc of (otherClients || [])) {
        if (!oc) continue;
        if (oc.clientId) otherClientIds.add(String(oc.clientId).trim().toLowerCase());
        if (oc.clientName) otherNormalizedNames.add(normalizeFolderMatchKey(oc.clientName));
        if (oc.folderName) otherNormalizedNames.add(normalizeFolderMatchKey(oc.folderName));
    }

    const idBoundaryRegex = idPrefix && idPrefix.toLowerCase() !== 'unknown_client'
        ? new RegExp(`^${escapeRegExp(idPrefix)}(?:$|[-_\\s]+)`, 'i')
        : null;

    const matchedPaths = [];
    try {
        const dirents = fs.readdirSync(resolvedRoot, { withFileTypes: true });
        for (const dirent of dirents) {
            if (!dirent.isDirectory()) continue;
            const entryName = dirent.name;
            if (!entryName || entryName === '.' || entryName === '..') continue;

            const entryLower = entryName.toLowerCase().trim();
            const entryNorm = normalizeFolderMatchKey(entryName);

            let isMatch = false;
            if (exactCandidates.has(entryLower) || normalizedCandidates.has(entryNorm)) {
                isMatch = true;
            } else if (idBoundaryRegex && idBoundaryRegex.test(entryName)) {
                isMatch = true;
            } else if (nameOnlyNormalized.has(entryNorm) && !otherNormalizedNames.has(entryNorm)) {
                // Only match a name-only folder (without ID) if its name doesn't match another client
                // and doesn't start with another client's ID prefix
                const startsWithOtherId = Array.from(otherClientIds).some(oid =>
                    oid && new RegExp(`^${escapeRegExp(oid)}(?:$|[-_\\s]+)`, 'i').test(entryName)
                );
                if (!startsWithOtherId) {
                    isMatch = true;
                }
            }

            if (isMatch) {
                const fullPath = path.resolve(resolvedRoot, entryName);
                if (fullPath !== resolvedRoot && path.dirname(fullPath) === resolvedRoot) {
                    matchedPaths.push(fullPath);
                }
            }
        }
    } catch (e) {
        console.error('[pathHelper] Error scanning client_master directory for deletion:', e.message);
    }

    return matchedPaths;
}

/**
 * Resolves an existing SITE folder inside a site_master directory.
 *
 * Strategy (in priority order):
 *  1. Exact match (fastest, handles clean cases)
 *  2. Case-insensitive full-name match (handles NAS case sensitivity)
 *  3. Match by siteId prefix only (e.g. "0001-") — catches folders where
 *     the site name was changed after creation or had a different case
 *
 * If no existing folder is found, returns path built from siteSubfolder
 * so the caller can create a new folder exactly as intended.
 *
 * @param {string} siteMasterDir  - full path to the site_master directory
 * @param {string} siteId         - the short site ID e.g. "0001-0003"
 * @param {string} siteSubfolder  - desired full folder name e.g. "0001-0003-Sunrise Survey"
 */
function resolveExistingSiteFolder(siteMasterDir, siteId, siteSubfolder) {
    if (!siteMasterDir || !siteSubfolder) return path.join(siteMasterDir || '', siteSubfolder || '');
    try {
        if (fs.existsSync(siteMasterDir)) {
            const entries = fs.readdirSync(siteMasterDir);

            // 1. Exact match
            if (entries.includes(siteSubfolder)) {
                return path.join(siteMasterDir, siteSubfolder);
            }

            // 2. Case-insensitive full-name match
            const lowerDesired = siteSubfolder.toLowerCase().trim();
            const caseMatch = entries.find(e => e.toLowerCase().trim() === lowerDesired);
            if (caseMatch) {
                return path.join(siteMasterDir, caseMatch);
            }

            // 3. Match by siteId prefix — most robust against case/name drift
            if (siteId) {
                const lowerPrefix = (siteId + '-').toLowerCase();
                const prefixMatch = entries.find(e => e.toLowerCase().startsWith(lowerPrefix));
                if (prefixMatch) {
                    return path.join(siteMasterDir, prefixMatch);
                }
            }
        }
    } catch (e) {}
    // Not found — return the desired path so caller creates a fresh folder
    return path.join(siteMasterDir, siteSubfolder);
}

/**
 * Builds the full NAS/local path for a site file category.
 *
 * @param {string} basePath       - NAS or local root
 * @param {string} clientShortId  - client short ID (e.g. "0001")
 * @param {string} siteSubfolder  - full site folder name (e.g. "0001-0003-Site Name")
 * @param {string} subCategory    - file category: photos | Daily_report | data | drawing | Mail
 * @param {string} [siteId]       - site short ID used for prefix-based folder lookup
 */
function getSiteMasterPath(basePath, clientShortId, siteSubfolder, subCategory = '', siteId = '') {
    const cleanClient = String(clientShortId || 'unknown_client').trim();
    const cleanSite = String(siteSubfolder || 'unknown_site').trim();
    const cleanSiteId = String(siteId || '').trim();

    const clientMasterRoot = path.join(basePath, 'client_master');

    // Resolve client folder (supports "<clientId>-<CAPITAL CLIENT NAME>" and legacy "<clientId>")
    const clientDir = resolveExistingClientFolder(clientMasterRoot, cleanClient, cleanClient);

    // Resolve site folder using the smarter site resolver
    const siteMasterRoot = path.join(clientDir, 'site_master');
    const siteDir = resolveExistingSiteFolder(siteMasterRoot, cleanSiteId, cleanSite);

    if (subCategory) {
        let targetSub = subCategory;
        if (subCategory.toLowerCase() === 'mail' || subCategory.toLowerCase() === 'mailfiles') targetSub = 'Mail';
        else if (subCategory.toLowerCase() === 'data' || subCategory.toLowerCase() === 'collectedfiles') targetSub = 'data';
        else if (subCategory.toLowerCase() === 'daily_report' || subCategory.toLowerCase() === 'dailyreports' || subCategory.toLowerCase() === 'report') targetSub = 'Daily_report';
        else if (subCategory.toLowerCase() === 'photos' || subCategory.toLowerCase() === 'photo') targetSub = 'photos';
        else if (subCategory.toLowerCase() === 'drawing' || subCategory.toLowerCase() === 'drafting') targetSub = 'drawing';

        return resolveExistingFolder(siteDir, targetSub);
    }

    return siteDir;
}

function resolveCaseInsensitiveFile(basePath, relativeUrl) {
    if (!basePath || !relativeUrl) return null;
    try {
        let cleanRel = relativeUrl.replace(/\\/g, '/');
        if (cleanRel.startsWith('/uploads/')) cleanRel = cleanRel.substring('/uploads/'.length);
        else if (cleanRel.startsWith('/api/uploads/')) cleanRel = cleanRel.substring('/api/uploads/'.length);
        else if (cleanRel.startsWith('/')) cleanRel = cleanRel.substring(1);

        const segments = cleanRel.split('/').filter(Boolean);
        let current = basePath;

        for (const segment of segments) {
            if (!fs.existsSync(current)) return null;
            const items = fs.readdirSync(current);
            const lowerSegment = segment.toLowerCase();

            const match = items.find(item => item.toLowerCase() === lowerSegment);
            if (!match) return null;
            current = path.join(current, match);
        }

        if (fs.existsSync(current) && fs.lstatSync(current).isFile()) {
            return current;
        }
    } catch (err) {}
    return null;
}

/**
 * Resolves an existing employee folder inside employee_master using:
 * 1. Exact/case-insensitive match on preferredFolderName (e.g. "0001-MEET BHESARA")
 * 2. Prefix match on "<empId>-" (e.g. "0001-...")
 * 3. Legacy exact match on "<empId>" (e.g. "0001")
 */
function resolveExistingEmployeeFolder(employeeMasterRoot, empId, preferredFolderName = '') {
    const rawId = String(empId || '').trim();
    const desired = String(preferredFolderName || rawId || 'unknown').trim();
    if (!employeeMasterRoot || !desired) return path.join(employeeMasterRoot || '', desired || '');
    try {
        if (fs.existsSync(employeeMasterRoot)) {
            const entries = fs.readdirSync(employeeMasterRoot);
            if (entries.includes(desired)) {
                return path.join(employeeMasterRoot, desired);
            }
            const lowerDesired = desired.toLowerCase();
            const caseMatch = entries.find(e => e.toLowerCase().trim() === lowerDesired);
            if (caseMatch) {
                return path.join(employeeMasterRoot, caseMatch);
            }
            if (rawId && rawId.toLowerCase() !== 'unknown') {
                const lowerPrefix = (rawId + '-').toLowerCase();
                const prefixMatch = entries.find(e => e.toLowerCase().startsWith(lowerPrefix));
                if (prefixMatch) {
                    return path.join(employeeMasterRoot, prefixMatch);
                }
                const lowerId = rawId.toLowerCase();
                const legacyMatch = entries.find(e => e.toLowerCase().trim() === lowerId);
                if (legacyMatch) {
                    return path.join(employeeMasterRoot, legacyMatch);
                }
            }
        }
    } catch (e) {}
    return path.join(employeeMasterRoot, desired);
}

/**
 * Recursively merges contents of srcDir into destDir, then removes srcDir.
 */
function mergeDirectoriesRecursive(srcDir, destDir) {
    if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
    }
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);
        if (entry.isDirectory()) {
            if (fs.existsSync(destPath) && fs.statSync(destPath).isDirectory()) {
                mergeDirectoriesRecursive(srcPath, destPath);
            } else {
                movePathSafe(srcPath, destPath);
            }
        } else {
            if (!fs.existsSync(destPath)) {
                movePathSafe(srcPath, destPath);
            }
        }
    }
    fs.rmSync(srcDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

function movePathSafe(srcPath, destPath) {
    try {
        fs.renameSync(srcPath, destPath);
    } catch (err) {
        if (err && err.code === 'EXDEV') {
            fs.cpSync(srcPath, destPath, { recursive: true });
            fs.rmSync(srcPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        } else {
            throw err;
        }
    }
}

/**
 * Safely renames srcDir -> destDir:
 * - Same exact path: no-op
 * - Same directory modulo case (Windows / SMB NAS): two-step temp rename so case changes without data loss
 * - Existing different destDir: recursive merge (never drops subfolders like site_master)
 * - Non-existent destDir: direct rename (with EXDEV cross-device fallback)
 */
function renameOrMergeDirectory(srcDir, destDir) {
    const resolvedSrc = path.resolve(srcDir);
    const resolvedDest = path.resolve(destDir);
    if (!fs.existsSync(resolvedSrc)) return false;

    const srcBase = path.basename(resolvedSrc);
    const destBase = path.basename(resolvedDest);
    if (resolvedSrc === resolvedDest && srcBase === destBase) {
        return true;
    }

    if (fs.existsSync(resolvedDest)) {
        let sameInode = false;
        try {
            const srcStat = fs.statSync(resolvedSrc);
            const destStat = fs.statSync(resolvedDest);
            if (srcStat.ino && destStat.ino && srcStat.ino === destStat.ino && srcStat.dev === destStat.dev) {
                sameInode = true;
            }
        } catch (e) {}

        if (sameInode || resolvedSrc.toLowerCase() === resolvedDest.toLowerCase()) {
            if (srcBase === destBase) return true;
            const tmpPath = `${resolvedDest}.__renaming_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
            movePathSafe(resolvedSrc, tmpPath);
            movePathSafe(tmpPath, resolvedDest);
            return true;
        }

        mergeDirectoriesRecursive(resolvedSrc, resolvedDest);
        return true;
    }

    const parent = path.dirname(resolvedDest);
    if (!fs.existsSync(parent)) {
        fs.mkdirSync(parent, { recursive: true });
    }
    movePathSafe(resolvedSrc, resolvedDest);
    return true;
}

module.exports = {
    sanitizeClientFolderNamePart,
    buildClientFolderName,
    sanitizeEmployeeFolderNamePart,
    buildEmployeeFolderName,
    sanitizeSiteFolderNamePart,
    buildSiteFolderName,
    getClientIdRangeForName,
    formatClientId,
    resolveExistingFolder,
    resolveExistingClientFolder,
    findMatchingClientFoldersForDeletion,
    renameOrMergeDirectory,
    resolveExistingEmployeeFolder,
    resolveExistingSiteFolder,
    getSiteMasterPath,
    resolveCaseInsensitiveFile
};
