/**
 * fuzzyProductSearch.js
 * Typo-tolerant, synonym-aware fuzzy matching & relevance ranking for civil engineering
 * and surveying products. Used by the dedicated `/api/products/fuzzy-search` endpoint
 * and Google/bot SSR search & slug fallback in `seoRenderer.js`.
 */

const STOP_WORDS = new Set(['for', 'with', 'and', 'the', 'of', 'in', 'to', 'a', 'an', 'by', 'type', 'set', 'size']);

/**
 * Bidirectional synonym & common civil-lab misspelling clusters.
 * Any query token matching a group expands to also match canonical/variant terms in that group.
 */
const SYNONYM_GROUPS = [
    ['ctm', 'compression testing machine', 'cube testing machine', 'comprassion'],
    ['aiv', 'aggregate impact value', 'aggregate impect', 'impect velus'],
    ['cbr', 'california bearing ratio'],
    ['rmm', 'rapid moisture meter', 'moisture meter', 'calcium carbide'],
    ['laa', 'los angeles abrasion', 'los angeles', 'lose angeles', 'brande moter', 'abrasion'],
    ['theodolite', 'thedolight', 'thedoligt', 'digital theodolite', 'transit'],
    ['sieve shaker', 'seive shekhar', 'sieve shekar', 'sieve', 'seive'],
    ['prism', 'prisem', 'pricem', 'mini prism'],
    ['tamping rod', 'temping rod', 'tamping bar'],
    ['le chatelier', 'le chtler', 'lechatelier'],
    ['elastic recovery', 'eleastic recovery'],
    ['vacuum', 'vaccum'],
    ['consolidation', 'consoildation'],
    ['enamel', 'enamal'],
    ['spatula', 'spechulla'],
    ['infrared', 'infrated', 'ir thermometer'],
    ['measuring', 'mesuring'],
    ['surveying', 'surving'],
    ['odometer', 'rodo meter', 'measuring wheel', 'road meter'],
    ['safety', 'safty', 'ppe'],
    ['steel toe', 'steel tde', 'gum boot', 'gumboot'],
    ['grinder', 'grander'],
    ['cutter', 'machi', 'machien'],
    ['automatic', 'autometic'],
    ['channel', 'chenal', 'chenall'],
    ['pillar', 'piler'],
    ['diesel', 'disel'],
    ['vibrator', 'vibretor'],
    ['marsh cone', 'mars cone', 'funnel'],
    ['beaker', 'beker'],
    ['bottle', 'bottal'],
    ['dlbd', 'bulk density'],
    ['penetrometer', 'penetro meter'],
    ['bitumen', 'bitumin', 'asphalt'],
    ['aggregate', 'aggregat', 'aggrigate'],
    ['concrete', 'concret'],
    ['compaction', 'compation'],
    ['water bath', 'cube curing tank', 'curing tank'],
    ['sand replacement', 'sandpouring', 'sand pouring'],
    ['jug', 'jag', 'measuring jar'],
    ['apparatus', 'aparatus', 'app'],
    ['breaker', 'breker', 'demolition hammer'],
    ['softening point', 'ring and ball'],
    ['consistency', 'vicat'],
    ['auto level', 'autolevel', 'leveling machine', 'level machine'],
    ['tripod', 'leveling stand', 'ovell'],
    ['motor', 'moter', 'motore'],
    ['single', 'singal'],
    ['double', 'doubal'],
    ['capacity', 'capcity', 'capicity', 'capecity'],
    ['weight', 'wight', 'weighing balance', 'weight balance', 'weighing scale'],
];

const TOKEN_SYNONYM_MAP = new Map();
const PHRASE_EXPANSIONS = [];

for (const group of SYNONYM_GROUPS) {
    const normalizedGroup = group.map(term => normalizeText(term)).filter(Boolean);
    for (const term of normalizedGroup) {
        if (term.includes(' ')) {
            PHRASE_EXPANSIONS.push({ phrase: term, group: normalizedGroup });
        } else {
            const existing = TOKEN_SYNONYM_MAP.get(term) || new Set();
            normalizedGroup.forEach(item => existing.add(item));
            TOKEN_SYNONYM_MAP.set(term, existing);
        }
    }
}

/**
 * Normalize text for matching: lowercase, separate number+unit (e.g. 2000kn -> 2000 kn),
 * split dimensions (150x150 -> 150 x 150), strip punctuation/tabs.
 */
function normalizeText(input) {
    if (input === null || input === undefined) return '';
    return String(input)
        .toLowerCase()
        .replace(/(\d)(kn|mm|cm|ml|ltr|kg|gm|g|hp|kw|mtr|v|hz)\b/gi, '$1 $2')
        .replace(/(\d)x(\d)/gi, '$1 x $2')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

function tokenize(text) {
    const norm = normalizeText(text);
    if (!norm) return [];
    return norm.split(' ').filter(t => t && !STOP_WORDS.has(t));
}

/**
 * Optimal string alignment (restricted Damerau-Levenshtein) distance.
 * Handles insertions, deletions, substitutions, and adjacent character transpositions.
 */
function damerauLevenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    if (a === b) return 0;

    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;

    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let best = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            );
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                best = Math.min(best, dp[i - 2][j - 2] + cost);
            }
            dp[i][j] = best;
        }
    }
    return dp[m][n];
}

function maxAllowedEdits(token) {
    if (/^\d+$/.test(token)) return 0;
    if (token.length <= 3) return 0;
    if (token.length <= 6) return 1;
    return 2;
}

/**
 * Score a single query token against a list of target tokens.
 * Returns a score in [0, 1].
 */
function scoreTokenAgainstTargets(qToken, targetTokens, targetTextNorm) {
    if (!qToken) return 0;

    // 1. Exact token match
    if (targetTokens.includes(qToken)) return 1.0;

    // 2. Numeric tokens must match strictly (e.g., 1000 vs 2000 shouldn't fuzzy-match)
    if (/^\d+$/.test(qToken)) {
        return targetTextNorm.includes(qToken) ? 0.85 : 0;
    }

    // 3. Synonym expansion (exact/phrase match via domain dictionary)
    const syns = TOKEN_SYNONYM_MAP.get(qToken);
    if (syns) {
        for (const syn of syns) {
            if (syn.includes(' ')) {
                if (targetTextNorm.includes(syn)) return 0.92;
            } else if (targetTokens.includes(syn)) {
                return 0.92;
            }
        }
    }

    let bestScore = 0;
    const maxEdits = maxAllowedEdits(qToken);

    for (const tToken of targetTokens) {
        if (!tToken || /^\d+$/.test(tToken)) continue;

        // Prefix match (e.g. "penetrom" -> "penetrometer")
        if (qToken.length >= 3 && (tToken.startsWith(qToken) || qToken.startsWith(tToken))) {
            const minLen = Math.min(qToken.length, tToken.length);
            const maxLen = Math.max(qToken.length, tToken.length);
            bestScore = Math.max(bestScore, 0.78 + 0.17 * (minLen / maxLen));
            continue;
        }

        // Substring match for longer tokens
        if (qToken.length >= 5 && tToken.includes(qToken)) {
            bestScore = Math.max(bestScore, 0.75);
            continue;
        }

        // Typo tolerance via Damerau-Levenshtein
        if (maxEdits > 0 && Math.abs(tToken.length - qToken.length) <= maxEdits) {
            const dist = damerauLevenshtein(qToken, tToken);
            if (dist <= maxEdits) {
                const maxLen = Math.max(qToken.length, tToken.length);
                const ratioScore = 1 - dist / (maxLen + 0.5);
                bestScore = Math.max(bestScore, Math.min(0.88, ratioScore));
            }
        }
    }

    // Also try synonym fuzzy match if query token had a typo of a synonym key (e.g., "thedoligt")
    if (bestScore < 0.7 && qToken.length >= 4) {
        for (const [synKey, synSet] of TOKEN_SYNONYM_MAP.entries()) {
            const allowed = maxAllowedEdits(synKey);
            if (allowed > 0 && Math.abs(synKey.length - qToken.length) <= allowed) {
                if (damerauLevenshtein(qToken, synKey) <= allowed) {
                    for (const syn of synSet) {
                        if (syn.includes(' ') ? targetTextNorm.includes(syn) : targetTokens.includes(syn)) {
                            bestScore = Math.max(bestScore, 0.82);
                            break;
                        }
                    }
                }
            }
        }
    }

    return bestScore;
}

function buildSearchableFields(product) {
    const nameNorm = normalizeText(product.name || '');
    const slugNorm = normalizeText((product.slug || '').replace(/-/g, ' '));
    const altRaw = Array.isArray(product.alternativeNames) ? product.alternativeNames.filter(Boolean).join(' ') : '';
    const altNorm = normalizeText(altRaw);
    const catNorm = normalizeText(product.category || '');
    const descNorm = normalizeText(product.description || '');

    let detailsText = '';
    if (product.details && typeof product.details === 'object') {
        if (product.details instanceof Map) {
            detailsText = Array.from(product.details.entries()).map(([k, v]) => `${k} ${v}`).join(' ');
        } else {
            detailsText = Object.entries(product.details).map(([k, v]) => `${k} ${v}`).join(' ');
        }
    }
    const detailsNorm = normalizeText(detailsText);

    return {
        nameNorm,
        nameTokens: tokenize(nameNorm),
        slugNorm,
        slugTokens: tokenize(slugNorm),
        altNorm,
        altTokens: tokenize(altNorm),
        catNorm,
        catTokens: tokenize(catNorm),
        bodyNorm: `${detailsNorm} ${descNorm}`.trim(),
        bodyTokens: tokenize(`${detailsNorm} ${descNorm}`),
        combinedNorm: `${nameNorm} ${slugNorm} ${altNorm} ${catNorm} ${detailsNorm} ${descNorm}`.trim(),
    };
}

/**
 * Compute relevance score in [0, 1] for a single product against a query string.
 */
function scoreProduct(product, rawQuery) {
    const queryNorm = normalizeText(rawQuery);
    if (!queryNorm) return 0;

    const queryTokens = tokenize(queryNorm);
    if (queryTokens.length === 0) return 0;

    const fields = buildSearchableFields(product);

    // Exact phrase boosts
    let phraseBoost = 0;
    if (fields.nameNorm === queryNorm || fields.slugNorm === queryNorm) {
        phraseBoost = 0.35;
    } else if (fields.nameNorm.includes(queryNorm) || fields.slugNorm.includes(queryNorm)) {
        phraseBoost = 0.22;
    } else if (fields.altNorm.includes(queryNorm)) {
        phraseBoost = 0.18;
    } else {
        // Check expanded synonym phrases (e.g. "los angeles abrasion" -> "lose angeles")
        for (const { phrase, group } of PHRASE_EXPANSIONS) {
            if (queryNorm.includes(phrase) || phrase.includes(queryNorm)) {
                if (group.some(gTerm => fields.combinedNorm.includes(gTerm))) {
                    phraseBoost = Math.max(phraseBoost, 0.2);
                }
            }
        }
    }

    // Score each query token across weighted fields
    let weightedTokenSum = 0;
    let matchedCount = 0;

    for (const qTok of queryTokens) {
        const sName = scoreTokenAgainstTargets(qTok, fields.nameTokens, fields.nameNorm);
        const sSlug = scoreTokenAgainstTargets(qTok, fields.slugTokens, fields.slugNorm);
        const sAlt = scoreTokenAgainstTargets(qTok, fields.altTokens, fields.altNorm);
        const sCat = scoreTokenAgainstTargets(qTok, fields.catTokens, fields.catNorm);
        const sBody = scoreTokenAgainstTargets(qTok, fields.bodyTokens, fields.bodyNorm);

        const bestTokenScore = Math.max(
            sName * 1.0,
            sSlug * 0.96,
            sAlt * 0.94,
            sCat * 0.72,
            sBody * 0.65
        );

        if (bestTokenScore >= 0.5) {
            matchedCount += 1;
        }
        weightedTokenSum += bestTokenScore;
    }

    const avgTokenScore = weightedTokenSum / queryTokens.length;
    const coverageRatio = matchedCount / queryTokens.length;

    // Require decent token coverage for multi-word queries (unless strong phrase boost)
    if (queryTokens.length >= 2 && coverageRatio < 0.5 && phraseBoost < 0.18) {
        return 0;
    }

    const finalScore = Math.min(1.0, avgTokenScore * 0.78 + coverageRatio * 0.15 + phraseBoost);
    return Number(finalScore.toFixed(4));
}

/**
 * Search and rank a list of products using fuzzy matching.
 */
function fuzzySearchProductsList(products, rawQuery, options = {}) {
    const { limit = 20, minScore = 0.42 } = options;
    if (!Array.isArray(products) || !rawQuery || !String(rawQuery).trim()) {
        return [];
    }

    const scored = [];
    for (const product of products) {
        const score = scoreProduct(product, rawQuery);
        if (score >= minScore) {
            scored.push({ product, score });
        }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
}

/**
 * Find the single best fuzzy product match for an unknown/misspelled slug or URL identifier.
 */
function findBestFuzzyProduct(products, rawIdentifier, options = {}) {
    const { minScore = 0.52 } = options;
    const cleaned = String(rawIdentifier || '').replace(/[-_]+/g, ' ').trim();
    if (!cleaned) return null;

    const results = fuzzySearchProductsList(products, cleaned, { limit: 1, minScore });
    return results.length > 0 ? results[0] : null;
}

module.exports = {
    normalizeText,
    tokenize,
    damerauLevenshtein,
    scoreProduct,
    fuzzySearchProductsList,
    findBestFuzzyProduct,
};
