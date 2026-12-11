/**
 * Shared product field sanitizer used by both:
 *  - Mongoose `Product` pre-save hook & `productController.js` (prevents dirty future inserts/updates)
 *  - `scripts/cleanProductionProducts.js` (batch cleanup of existing production documents)
 *
 * Intentionally never alters numeric pricing/stock values or category enum identifiers.
 */

const cleanSingleLine = (val) => {
    if (val === null || val === undefined) return '';
    return String(val)
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

const SAFE_DESC_REPLACEMENTS = [
    [/\bCopeer Hose Pipe\b/gi, 'Copper Hose Pipe'],
    [/\bmanuel\b/gi, 'Manual'],
    [/\bFull Mateel Body\b/gi, 'Full Metal Body'],
    [/\bmake :-\s*CHAINA\b/gi, 'Origin: Imported'],
    [/\bremovalbe\b/gi, 'removable'],
    [/\bmade o steel\b/gi, 'made of steel'],
    [/\btendance\b/gi, 'tendency'],
    [/\bfrustrum\b/gi, 'frustum'],
    [/\bstainlass Steel\b/gi, 'Stainless Steel'],
    [/\bPowder Cottaed\b/gi, 'Powder Coated'],
    [/\bPowder Coting\b/gi, 'Powder Coating'],
    [/\bElectric Taype\b/gi, 'Electric Type'],
    [/\bnotexceeding\b/gi, 'not exceeding'],
    [/\bfi t ted\b/gi, 'fitted'],
    [/\bli tr e\b/gi, 'litre'],
    [/\bspeci fic gravit y\b/gi, 'specific gravity'],
    [/\br ing\b/gi, 'ring'],
    [/\bcla ys\b/gi, 'clays'],
    [/\bViscomet er\b/gi, 'Viscometer'],
    [/\bviscosit y\b/gi, 'viscosity'],
    [/\blegsfi t ted\b/gi, 'legs fitted'],
    [/\bGERA BOC\b/gi, 'Gear Box'],
    [/\bWIGHT-/gi, 'Weight: '],
    [/\bcapecity-/gi, 'Capacity: '],
    [/\bCapcity\b/gi, 'Capacity'],
    [/\bLIST Count\b/gi, 'Least Count'],
    [/\bVOLTAS-/gi, 'Voltage: '],
    [/\bAir PRESSURRE-/gi, 'Air Pressure: '],
    [/\bDIGRI\b/gi, 'Degree C'],
    [/\bHITING\b/gi, 'Heating'],
    [/\bBanding Range\b/gi, 'Bending Range'],
    [/\bCUTING TIME\b/gi, 'Cutting Time'],
    [/\bPLENETARY\b/gi, 'Planetary'],
    [/\bcrass arm\b/gi, 'cross arm'],
    [/\bModel Numbr\b/gi, 'Model Number'],
    [/\bSingale lock\b/gi, 'Single lock'],
    [/\bnternal diameter\b/gi, 'Internal diameter'],
    [/\bStandar\b(?=\s|$)/gi, 'Standard'],
    // Fix concatenated words found in CTM & Depth Gauge descriptions
    [/\b(0\.\d+)\s*knDigital\b/gi, '$1 kN\nDigital'],
    [/\bButtonFacility\b/g, 'Button\nFacility'],
    [/\bdisplayActual\b/g, 'display.\nActual'],
    [/\bLoad rate0\.5\b/gi, 'Load rate 0.5'],
    [/\bPeak loadAutomatic\b/g, 'Peak load.\nAutomatic'],
    [/\bDescriptionA depth gauge\b/g, 'Description\nA depth gauge'],
    [/\bDolley\b/gi, 'Dolly'],
    [/\bNominal Capacity1 kg\b/gi, 'Nominal Capacity: 1 kg'],
    [/\bMaterialstainless steel\b/gi, 'Material: Stainless Steel'],
    [/\bUsage\/ApplicationConstruction\b/gi, 'Usage/Application: Construction'],
    [/\bFurther details available on our website\.\s*/gi, ''],
    [/\bRequest\s+Callback\s*$/gi, ''],
];

const PLACEHOLDER_CERT_LINE_PATTERNS = [
    /^Dimensions-\s*\[Dimensions in cm\].*$/i,
    /^Certifications-\s*CE,\s*ISO 9001,\s*or other relevant certifications.*$/i,
];

/**
 * Normalize multi-line descriptions:
 * - Convert \r\n and \r -> \n
 * - Convert inline tabs separating key & value into ": " (or single space)
 * - Strip trailing/leading whitespace & tabs on every line
 * - Remove placeholder template lines & unverified ISO/CE template claims
 * - Collapse 3+ consecutive newlines into \n\n
 * - Fix known safe technical spelling typos
 */
const cleanDescriptionText = (val) => {
    if (val === null || val === undefined) return '';
    let text = String(val)
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');

    const lines = text
        .split('\n')
        .map((rawLine) => {
            let line = rawLine.replace(/[\t ]+$/g, '').replace(/^[\t ]+/g, '');
            if (!line) return '';

            if (line.includes('\t')) {
                const parts = line.split(/\t+/).map((p) => p.trim()).filter(Boolean);
                if (parts.length === 2 && !/[:=-]\s*$/.test(parts[0]) && !/^[:=-]/.test(parts[1])) {
                    line = `${parts[0]}: ${parts[1]}`;
                } else {
                    line = parts.join(' ');
                }
            }

            return line.replace(/ {2,}/g, ' ').trim();
        })
        .filter((line) => !PLACEHOLDER_CERT_LINE_PATTERNS.some((re) => re.test(line)));

    text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

    for (const [pattern, replacement] of SAFE_DESC_REPLACEMENTS) {
        text = text.replace(pattern, replacement);
    }

    return text.replace(/\n{3,}/g, '\n\n').trim();
};

const dedupeStrings = (arr) => {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
        const cleaned = cleanSingleLine(item);
        if (!cleaned) continue;
        const key = cleaned.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            out.push(cleaned);
        }
    }
    return out;
};

const parseAndCleanAlternativeNames = (input) => {
    if (input === undefined || input === null) return [];
    let list = input;
    if (typeof input === 'string') {
        const trimmed = input.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                list = JSON.parse(trimmed);
            } catch {
                list = trimmed.split(',').map((s) => s.trim());
            }
        } else {
            list = [trimmed];
        }
    }
    return dedupeStrings(Array.isArray(list) ? list : []);
};

const dedupeMediaUrls = (arr) => {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
        const cleaned = typeof item === 'string' ? item.trim() : '';
        if (!cleaned || seen.has(cleaned)) continue;
        seen.add(cleaned);
        out.push(cleaned);
    }
    return out;
};

const DETAIL_KEY_RENAMES = {
    'ss materyal': 'Material',
    'materialstainless': 'Material',
    'matirial': 'Material',
    'marerial': 'Material',
    'wight': 'Weight',
    'capicity': 'Capacity',
    'capecity': 'Capacity',
    'nternal diameter': 'Internal Diameter',
    'banding range': 'Bending Range',
    'eletric morter': 'Electric Motor',
    'motore brand': 'Motor Brand',
};

const cleanDetailValue = (val) => {
    let cleaned = cleanSingleLine(val);
    if (!cleaned) return '';
    cleaned = cleaned
        .replace(/\bstainlass Steel\b/gi, 'Stainless Steel')
        .replace(/\bPowder Coting\s*\(\s*blule\s*\)/gi, 'Powder Coated (Blue)')
        .replace(/\bDIGRI\b/gi, 'Degree C')
        .replace(/^SINGAL$/i, 'Single Phase')
        .replace(/\b100TAN\b/gi, '100 Ton');
    return cleaned;
};

const cleanDetailsObject = (details) => {
    if (!details) return details;
    let obj = details;
    if (details instanceof Map) {
        obj = Object.fromEntries(details.entries());
    } else if (typeof details === 'string') {
        try {
            obj = JSON.parse(details);
        } catch {
            return details;
        }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;

    const cleaned = {};
    for (const [k, v] of Object.entries(obj)) {
        const rawKey = cleanSingleLine(k).replace(/[:]+$/, '').trim();
        if (!rawKey) continue;
        const cleanKey = DETAIL_KEY_RENAMES[rawKey.toLowerCase()] || rawKey;
        const cleanVal = cleanDetailValue(v);
        if (cleanKey === 'Material' && cleanVal === 'steel') {
            cleaned[cleanKey] = 'Stainless Steel';
        } else if (!(cleanKey in cleaned) || !cleaned[cleanKey]) {
            cleaned[cleanKey] = cleanVal;
        }
    }
    return cleaned;
};

const cleanSizesArray = (sizes) => {
    if (!Array.isArray(sizes)) return sizes;
    return sizes.map((entry) => {
        if (!entry || typeof entry !== 'object') return entry;
        const copy = { ...entry };
        if (copy.size !== undefined) {
            copy.size = cleanSingleLine(copy.size);
        }
        return copy;
    });
};

module.exports = {
    cleanSingleLine,
    cleanDescriptionText,
    dedupeStrings,
    parseAndCleanAlternativeNames,
    dedupeMediaUrls,
    cleanDetailsObject,
    cleanSizesArray,
};
