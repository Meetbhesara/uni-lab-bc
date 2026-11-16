/**
 * slugify.js
 * Utility functions for generating clean, SEO-friendly, unique product slugs
 * and automatically migrating existing MongoDB products to have slugs.
 */

/**
 * Converts a text string (e.g. product name) to an SEO-friendly URL slug.
 * Example: "Direct Shear Apparatus (Motorised)" -> "direct-shear-apparatus-motorised"
 *
 * @param {string} text
 * @returns {string}
 */
function slugify(text) {
    if (!text || typeof text !== 'string') return '';
    return text
        .toString()
        .toLowerCase()
        .trim()
        .replace(/&/g, '-and-')              // Replace & with -and-
        .replace(/[\/\\]/g, '-')             // Replace slashes with -
        .replace(/[^a-z0-9\s-]/g, '')        // Remove all non-alphanumeric chars except space and hyphen
        .replace(/[\s-]+/g, '-')             // Collapse spaces and hyphens into a single hyphen
        .replace(/^-+|-+$/g, '')             // Strip leading and trailing hyphens
        .substring(0, 120);                  // Safe maximum length
}

/**
 * Generates a guaranteed unique slug within the Product collection.
 * Appends -1, -2, etc. if a collision is detected.
 *
 * @param {string} text - Base string (e.g. product name or proposed slug)
 * @param {import('mongoose').Model} ProductModel
 * @param {string|import('mongoose').Types.ObjectId} [excludeId] - Exclude this product's ID when checking uniqueness (for updates)
 * @returns {Promise<string>}
 */
async function generateUniqueSlug(text, ProductModel, excludeId = null) {
    let baseSlug = slugify(text);
    if (!baseSlug) {
        baseSlug = `product-${Date.now().toString(36)}`;
    }

    let candidate = baseSlug;
    let counter = 1;

    const query = { slug: candidate };
    if (excludeId) {
        query._id = { $ne: excludeId };
    }

    while (await ProductModel.exists(query)) {
        candidate = `${baseSlug}-${counter}`;
        counter++;
        query.slug = candidate;
    }

    return candidate;
}

/**
 * Startup migration helper:
 * Scans MongoDB for products without a slug (or empty/null slug)
 * and dynamically assigns unique, clean slugs to each.
 */
async function ensureProductSlugs() {
    try {
        const Product = require('../models/Product');
        const productsWithoutSlug = await Product.find({
            $or: [
                { slug: { $exists: false } },
                { slug: null },
                { slug: '' }
            ]
        }).lean(false).maxTimeMS(5000);

        if (!productsWithoutSlug || productsWithoutSlug.length === 0) {
            console.log('[Slug Migration] ✅ All products have valid SEO slugs.');
            return;
        }

        console.log(`[Slug Migration] 🔍 Found ${productsWithoutSlug.length} products without slugs. Generating now...`);

        let count = 0;
        for (const prod of productsWithoutSlug) {
            const uniqueSlug = await generateUniqueSlug(prod.name || `product-${prod._id}`, Product, prod._id);
            await Product.updateOne({ _id: prod._id }, { $set: { slug: uniqueSlug } });
            count++;
        }

        console.log(`[Slug Migration] ✅ Successfully generated and saved SEO slugs for ${count} products.`);
    } catch (err) {
        console.warn('[Slug Migration] ⚠️ Note on product slugs:', err.message);
    }
}

module.exports = {
    slugify,
    generateUniqueSlug,
    ensureProductSlugs
};
