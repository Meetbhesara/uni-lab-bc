const mongoose = require('mongoose');

const ProductSchema = new mongoose.Schema({
    name: { type: String, required: true },
    slug: {
        type: String,
        trim: true,
        lowercase: true,
        sparse: true,
        unique: true
    },
    description: { type: String, required: true },
    category: { type: String, required: true },
    details: { type: Map, of: String }, // Assuming key-value pairs
    sellingPriceStart: { type: Number },
    sellingPriceEnd: { type: Number },
    purchasePrice: { type: Number }, // Keep for backward compatibility
    dealerPrice: { type: Number },
    vendor: { type: String }, // Keep for backward compatibility
    vendors: [{
        name: { type: String },
        price: { type: Number }
    }],
    hasCalibration: { type: Boolean, default: false },
    calibrationSellingPriceStart: { type: Number },
    calibrationSellingPriceEnd: { type: Number },
    calibrationDealerPrice: { type: Number },
    calibrationVendors: [{
        name: { type: String },
        price: { type: Number }
    }],
    alternativeNames: [String],
    images: [String], // Array of URLs
    pdf: { type: String }, // PDF URL
    localImages: [String], // Array of local/NAS relative URLs
    localPdf: { type: String }, // Local/NAS relative URL
    localVideos: [String], // Array of local/NAS relative video paths
    videoLinks: [String], // Array of external video links/URLs (e.g. YouTube)
    stock: { type: Number, default: 0, min: 0 },
    sizes: [{
        size: { type: String },
        purchasePrice: { type: Number },
        stock: { type: Number, default: 0 }
    }],
    createdAt: { type: Date, default: Date.now }
});

// ── Pre-Save Hook: Sanitize text/media fields & auto-generate unique slug ──
ProductSchema.pre('save', async function (next) {
    const {
        cleanSingleLine,
        cleanDescriptionText,
        dedupeStrings,
        dedupeMediaUrls,
        cleanDetailsObject,
        cleanSizesArray,
    } = require('../utils/productSanitizer');

    if (typeof this.name === 'string') {
        this.name = cleanSingleLine(this.name);
    }
    if (typeof this.description === 'string') {
        this.description = cleanDescriptionText(this.description);
    }
    if (typeof this.category === 'string') {
        this.category = cleanSingleLine(this.category);
    }
    if (typeof this.vendor === 'string') {
        this.vendor = cleanSingleLine(this.vendor);
    }
    if (Array.isArray(this.alternativeNames)) {
        this.alternativeNames = dedupeStrings(this.alternativeNames);
    }
    if (Array.isArray(this.images)) {
        this.images = dedupeMediaUrls(this.images);
    }
    if (Array.isArray(this.localImages)) {
        this.localImages = dedupeMediaUrls(this.localImages);
    }
    if (Array.isArray(this.videoLinks)) {
        this.videoLinks = dedupeMediaUrls(this.videoLinks);
    }
    if (Array.isArray(this.localVideos)) {
        this.localVideos = dedupeMediaUrls(this.localVideos);
    }
    if (Array.isArray(this.sizes)) {
        this.sizes = cleanSizesArray(this.sizes);
    }
    if (this.details && this.isModified('details')) {
        const cleanedDetails = cleanDetailsObject(this.details);
        if (cleanedDetails && typeof cleanedDetails === 'object' && !Array.isArray(cleanedDetails)) {
            this.details = cleanedDetails;
        }
    }

    if ((this.isNew || this.isModified('name')) && !this.slug && this.name) {
        try {
            const { generateUniqueSlug } = require('../utils/slugify');
            this.slug = await generateUniqueSlug(this.name, this.constructor, this._id);
        } catch (err) {
            console.error('[ProductSchema pre-save] Error generating slug:', err.message);
        }
    }
    next();
});

// ── Indexes (fixes p95=3.2s under load) ───────────────────────────────
// 1. Category filter (product page groups by category)
ProductSchema.index({ category: 1 });
// 2. Search by name or alternativeNames (used in ?search= query)
ProductSchema.index({ name: 'text', alternativeNames: 'text', description: 'text' });
// 3. Newest products first
ProductSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Product', ProductSchema);
