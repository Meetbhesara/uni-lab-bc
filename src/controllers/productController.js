const Product = require('../models/Product');
const SystemSettings = require('../models/SystemSettings');
const { invalidateSitemapCache } = require('./sitemapController');
const { fuzzySearchProductsList } = require('../utils/fuzzyProductSearch');
const { resolveLegacySlug } = require('../utils/legacySlugRedirects');
const {
    cleanSingleLine,
    cleanDescriptionText,
    parseAndCleanAlternativeNames,
    dedupeMediaUrls,
    cleanDetailsObject,
    cleanSizesArray,
} = require('../utils/productSanitizer');
const cloudinary = require('../configs/cloudinary');

const INDEXNOW_KEY = 'uecivil-indexnow-2026a9f4c8e1';
const notifyIndexNow = (slug) => {
    if (!slug || typeof fetch !== 'function') return;
    const productUrl = `https://uecivil.com/products/${slug}`;
    fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
            host: 'uecivil.com',
            key: INDEXNOW_KEY,
            keyLocation: `https://uecivil.com/${INDEXNOW_KEY}.txt`,
            urlList: [
                productUrl,
                'https://uecivil.com/products',
                'https://uecivil.com/api/sitemap.xml'
            ]
        })
    }).catch(() => {});
};
const fs = require('fs');
const path = require('path');

const getUserFromRequest = (req) => {
    // Basic extraction if auth middleware attaches user
    return req.user || null;
};

// ... Local & NAS Storage Helpers ...
const useNasFlag = process.env.USE_NAS;
let nasRoot = process.env.NAS_BASE_PATH || '/app/storage';
if (useNasFlag === 'true' && !nasRoot.startsWith('/')) {
    nasRoot = '/' + nasRoot;
}
const localRoot = process.env.LOCAL_BASE_PATH || './uploads';

// Resolve products base path
let productsUploadPath;
if (useNasFlag === 'true') {
    productsUploadPath = path.join(nasRoot, 'products');
} else {
    productsUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'products')
        : path.join(process.cwd(), localRoot, 'products');
}

const saveLocalFile = (file, subfolder) => {
    const destDir = path.join(productsUploadPath, subfolder);
    if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
    }
    const fileName = file.fieldname + '-' + Date.now() + '-' + Math.round(Math.random() * 1e9) + path.extname(file.originalname);
    const destPath = path.join(destDir, fileName);
    
    try {
        fs.renameSync(file.path, destPath);
    } catch (err) {
        if (err.code === 'EXDEV') {
            fs.copyFileSync(file.path, destPath);
            fs.unlinkSync(file.path);
        } else {
            throw err;
        }
    }
    
    return `/uploads/products/${subfolder}/${fileName}`;
};

const removeLocalFile = (relativePath) => {
    if (!relativePath || relativePath.startsWith('http')) return;
    try {
        // Support both old paths (/api/uploads/products/...) and new (/uploads/products/...)
        let subPath = null;
        if (relativePath.includes('/uploads/products/')) {
            subPath = relativePath.split('/uploads/products/')[1];
        }
        if (subPath) {
            const filePath = path.join(productsUploadPath, subPath);
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
                console.log(`ðŸ—‘ï¸ Deleted local file: ${filePath}`);
            }
        }
    } catch (err) {
        console.error('Error removing local file:', err);
    }
};

// ... Helper Functions ...
const uploadToCloudinary = async (filePath, folder, resourceType = 'image') => {
    try {
        const result = await cloudinary.uploader.upload(filePath, {
            folder: folder,
            resource_type: resourceType,
            use_filename: true,
            unique_filename: false
        });
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        return result.secure_url;
    } catch (error) {
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        throw error;
    }
};

const getPublicIdFromUrl = (url) => {
    if (!url) return null;
    const parts = url.split('/');
    const filename = parts[parts.length - 1];
    return filename.split('.')[0];
};

const removeFromCloudinary = async (url, resourceType = 'image') => {
    try {
        const publicId = getPublicIdFromUrl(url);
        if (publicId) {
            await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
        }
    } catch (error) {
        console.error('Error removing from Cloudinary:', error);
    }
};

// ... Controller Functions ...

const getProducts = async (req, res) => {
    try {
        const { search } = req.query;
        let query = {};

        // MANUALLY CHECK AUTH TOKEN SINCE ROUTE IS PUBLIC
        let user = null;
        const tokenHeader = req.header('x-auth-token') || req.header('Authorization');
        if (tokenHeader) {
            try {
                let token = tokenHeader;
                if (tokenHeader.startsWith('Bearer ')) {
                    token = tokenHeader.slice(7, tokenHeader.length).trimLeft();
                }
                if (token) {
                    const jwt = require('jsonwebtoken'); // Lazy load
                    const decoded = jwt.verify(token, process.env.JWT_SECRET);
                    user = decoded.user || decoded; // Handle different payload structures
                }
            } catch (e) {
                // Token invalid or expired, just treat as guest
            }
        }

        let showPurchasePrice = false;
        let showStock = false;
        if (user && user.id) {
            try {
                const dbUser = await require('../models/User').findById(user.id);
                if (dbUser && dbUser.isAdmin) {
                    showPurchasePrice = true;
                    // Check if they have the specific showStock read permission, or if they are superAdmin or legacy admin
                    if (dbUser.isSuperAdmin) {
                        showStock = true;
                    } else if (dbUser.permissions && dbUser.permissions.showStock) {
                        showStock = !!dbUser.permissions.showStock.read;
                    } else {
                        // Legacy admin defaults to true
                        showStock = true;
                    }
                }
            } catch (e) { }
        }

        if (search) {
            query = {
                $or: [
                    { name: { $regex: search, $options: 'i' } },
                    { alternativeNames: { $regex: search, $options: 'i' } }
                ]
            };
        }

        const { category } = req.query;
        if (category && category !== 'All' && category !== 'undefined' && category !== 'null') {
            query.category = { $regex: new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') };
        } else if (!showPurchasePrice) {
            // For public users browsing/searching, only fetch products that have properly been assigned a category
            query.category = { $exists: true, $type: 'string', $nin: ['', 'undefined', 'null'] };
        }

        let products = await Product.find(query).sort({ createdAt: -1, _id: -1 });

        products = products.map(product => {
            // Flatten Maps (details) to ensure they appear as Objects in JSON
            const p = product.toObject({ getters: true, virtuals: false, flattenMaps: true });
            if (!showPurchasePrice) {
                delete p.purchasePrice;
                delete p.vendors;
            }
            if (!showStock) {
                delete p.stock;
            }
            return p;
        });

        res.json(products);
    } catch (err) {
        console.error('âŒ Error in getProducts:', err);
        res.status(500).json({ success: false, message: err.message || 'Server Error' });
    }
};

const getProductById = async (req, res) => {
    try {
        const identifier = req.params.id;
        let product = null;

        const mongoose = require('mongoose');
        if (mongoose.Types.ObjectId.isValid(identifier)) {
            product = await Product.findById(identifier);
        }

        if (!product) {
            product = await Product.findOne({ slug: identifier.toLowerCase().trim() });
        }

        if (!product) {
            const targetSlug = resolveLegacySlug(identifier);
            if (targetSlug) {
                product = await Product.findOne({ slug: targetSlug });
            }
        }

        if (!product) {
            const escaped = identifier.replace(/[-]/g, ' ');
            product = await Product.findOne({
                $or: [
                    { name: { $regex: escaped, $options: 'i' } },
                    { alternativeNames: { $regex: escaped, $options: 'i' } }
                ]
            });
        }
        if (!product) {
            return res.status(404).json({ msg: 'Product not found' });
        }

        // MANUALLY CHECK AUTH TOKEN SINCE ROUTE IS PUBLIC
        let user = null;
        const tokenHeader = req.header('x-auth-token') || req.header('Authorization');
        if (tokenHeader) {
            try {
                let token = tokenHeader;
                if (tokenHeader.startsWith('Bearer ')) {
                    token = tokenHeader.slice(7, tokenHeader.length).trimLeft();
                }
                if (token) {
                    const jwt = require('jsonwebtoken');
                    const decoded = jwt.verify(token, process.env.JWT_SECRET);
                    user = decoded.user || decoded;
                }
            } catch (e) { }
        }

        let showPurchasePrice = false;
        let showStock = false;

        if (user && user.id) {
            try {
                const dbUser = await require('../models/User').findById(user.id);
                if (dbUser && dbUser.isAdmin) {
                    showPurchasePrice = true;
                    if (dbUser.isSuperAdmin) {
                        showStock = true;
                    } else if (dbUser.permissions && dbUser.permissions.showStock) {
                        showStock = !!dbUser.permissions.showStock.read;
                    } else {
                        showStock = true;
                    }
                }
            } catch (e) { }
        }

        // Always flatten Maps for consistency
        const p = product.toObject({ getters: true, virtuals: false, flattenMaps: true });

        if (!showPurchasePrice) {
            delete p.purchasePrice;
            delete p.vendors;
        }
        if (!showStock) {
            delete p.stock;
        }

        res.json(p);
    } catch (err) {
        console.error('âŒ Error in getProductById:', err);
        if (err.kind === 'ObjectId') {
            return res.status(404).json({ msg: 'Product not found' });
        }
        res.status(500).json({ success: false, message: err.message || 'Server Error' });
    }
};

const getProductBySlug = async (req, res) => {
    req.params.id = req.params.slug;
    return getProductById(req, res);
};

const createProduct = async (req, res) => {
    console.log('ðŸš€ Backend [createProduct] request received');
    console.log('Payload body:', req.body);
    console.log('Uploaded files:', req.files);
    try {
        const { name, description, category, details, sellingPriceStart, sellingPriceEnd, 
            purchasePrice, dealerPrice, vendor, vendors, alternativeNames, stock, videoLinks,
            hasCalibration, calibrationSellingPriceStart, calibrationSellingPriceEnd, 
            calibrationDealerPrice, calibrationVendors } = req.body;

        const cleanName = cleanSingleLine(name);
        const cleanDescription = cleanDescriptionText(description);
        const cleanCategory = cleanSingleLine(category);

        if (!cleanName || !cleanDescription || !cleanCategory) {
            console.warn('âš ï¸ Validation failed: Missing required fields (name, description, category)');
            return res.status(400).json({ msg: 'Please provide required fields: name, description, category' });
        }

        let images = [];
        let pdf = '';
        let localImages = [];
        let localPdf = '';
        let localVideos = [];

        if (req.files) {
            const imgFiles = req.files.images || req.files.photos;
            if (imgFiles) {
                const imageFiles = Array.isArray(imgFiles) ? imgFiles : [imgFiles];
                const localPromises = imageFiles.map(file => saveLocalFile(file, 'images'));
                localImages = await Promise.all(localPromises);
                images = localImages;
            }
            if (req.files.pdf) {
                const pdfFiles = Array.isArray(req.files.pdf) ? req.files.pdf : [req.files.pdf];
                localPdf = saveLocalFile(pdfFiles[0], 'pdfs');
                pdf = localPdf;
            }
            if (req.files.videos) {
                const videoFiles = Array.isArray(req.files.videos) ? req.files.videos : [req.files.videos];
                const localPromises = videoFiles.map(file => saveLocalFile(file, 'videos'));
                localVideos = await Promise.all(localPromises);
            }
        }

        let parsedVideoLinks = [];
        if (videoLinks) {
            if (typeof videoLinks === 'string') {
                try {
                    parsedVideoLinks = JSON.parse(videoLinks);
                } catch (e) {
                    parsedVideoLinks = [videoLinks];
                }
            } else if (Array.isArray(videoLinks)) {
                parsedVideoLinks = videoLinks;
            }
        }

        const parsedAlternativeNames = parseAndCleanAlternativeNames(alternativeNames);

        let parsedDetails = details;
        if (details && typeof details === 'string') {
            try {
                parsedDetails = JSON.parse(details);
            } catch (e) {
                console.error('Error parsing details:', e);
            }
        }
        parsedDetails = cleanDetailsObject(parsedDetails);

        let parsedVendors = [];
        if (vendors) {
            if (typeof vendors === 'string') {
                try {
                    parsedVendors = JSON.parse(vendors);
                } catch (e) {
                    console.error('Error parsing vendors:', e);
                }
            } else if (Array.isArray(vendors)) {
                parsedVendors = vendors;
            }
        }

        let parsedCalibrationVendors = [];
        if (calibrationVendors) {
            if (typeof calibrationVendors === 'string') {
                try {
                    parsedCalibrationVendors = JSON.parse(calibrationVendors);
                } catch (e) {
                    console.error('Error parsing calibrationVendors:', e);
                }
            } else if (Array.isArray(calibrationVendors)) {
                parsedCalibrationVendors = calibrationVendors;
            }
        }

        let parsedStock = 0;
        const rawStock = Array.isArray(stock) ? stock[0] : stock;
        if (rawStock !== undefined && rawStock !== null && rawStock !== '') {
            parsedStock = Number(rawStock);
            if (isNaN(parsedStock) || parsedStock < 0) {
                return res.status(400).json({ msg: 'Stock must be a non-negative number' });
            }
        }

        let parsedSizes = [];
        if (req.body.sizes) {
            if (typeof req.body.sizes === 'string') {
                try { parsedSizes = JSON.parse(req.body.sizes); } catch (e) {}
            } else if (Array.isArray(req.body.sizes)) {
                parsedSizes = req.body.sizes;
            }
        }

        const { generateUniqueSlug } = require('../utils/slugify');
        const requestedSlug = cleanSingleLine(req.body.slug);
        const productSlug = await generateUniqueSlug(requestedSlug || cleanName, Product);

        const newProduct = new Product({
            slug: productSlug,
            name: cleanName,
            description: cleanDescription,
            category: cleanCategory,
            details: parsedDetails,
            sellingPriceStart,
            sellingPriceEnd,
            purchasePrice,
            dealerPrice,
            vendor: cleanSingleLine(vendor),
            vendors: Array.isArray(parsedVendors)
                ? parsedVendors.map(v => ({ ...v, name: cleanSingleLine(v?.name) }))
                : parsedVendors,
            hasCalibration: hasCalibration === 'true' || hasCalibration === true,
            calibrationSellingPriceStart,
            calibrationSellingPriceEnd,
            calibrationDealerPrice,
            calibrationVendors: Array.isArray(parsedCalibrationVendors)
                ? parsedCalibrationVendors.map(v => ({ ...v, name: cleanSingleLine(v?.name) }))
                : parsedCalibrationVendors,
            alternativeNames: parsedAlternativeNames,
            images: dedupeMediaUrls(images),
            pdf,
            localImages: dedupeMediaUrls(localImages),
            localPdf,
            localVideos: dedupeMediaUrls(localVideos),
            videoLinks: dedupeMediaUrls(parsedVideoLinks),
            stock: parsedStock,
            sizes: cleanSizesArray(parsedSizes)
        });

        const product = await newProduct.save();
        invalidateSitemapCache();
        notifyIndexNow(product.slug || product._id);
        console.log('âœ… createProduct SUCCESS:', { productId: product._id, name: product.name });
        res.json(product);
    } catch (err) {
        console.error('âŒ Error in createProduct:', err);
        res.status(500).json({ success: false, message: err.message || 'Server Error' });
    }
};

const updateProduct = async (req, res) => {
    console.log(`ðŸš€ Backend [updateProduct] request received for ID: ${req.params.id}`);
    console.log('Payload body:', req.body);
    console.log('Uploaded files:', req.files);
    try {
        let product = await Product.findById(req.params.id);
        if (!product) {
            console.warn(`âš ï¸ Product not found with ID: ${req.params.id}`);
            return res.status(404).json({ msg: 'Product not found' });
        }

        const { name, description, category, details, alternativeNames, vendors, videoLinks, calibrationVendors } = req.body;


        // Helper to clean numbers
        const cleanNumber = (val) => {
            if (val === '' || val === null || val === undefined) return undefined;
            return val;
        };

        const sellingPriceStart = cleanNumber(req.body.sellingPriceStart);
        const sellingPriceEnd = cleanNumber(req.body.sellingPriceEnd);
        const purchasePrice = cleanNumber(req.body.purchasePrice);
        const dealerPrice = cleanNumber(req.body.dealerPrice);
        const vendor = req.body.vendor;
        const stock = cleanNumber(req.body.stock);

        const calibrationSellingPriceStart = cleanNumber(req.body.calibrationSellingPriceStart);
        const calibrationSellingPriceEnd = cleanNumber(req.body.calibrationSellingPriceEnd);
        const calibrationDealerPrice = cleanNumber(req.body.calibrationDealerPrice);

        const cleanName = name !== undefined ? cleanSingleLine(name) : '';
        const cleanDescription = description !== undefined ? cleanDescriptionText(description) : '';
        const cleanCategory = category !== undefined ? cleanSingleLine(category) : '';
        const requestedSlug = cleanSingleLine(req.body.slug);

        if (requestedSlug) {
            const { generateUniqueSlug } = require('../utils/slugify');
            product.slug = await generateUniqueSlug(requestedSlug, Product, product._id);
        } else if (cleanName && !product.slug) {
            const { generateUniqueSlug } = require('../utils/slugify');
            product.slug = await generateUniqueSlug(cleanName, Product, product._id);
        }
        if (cleanName) product.name = cleanName;
        if (cleanDescription) product.description = cleanDescription;
        if (cleanCategory) product.category = cleanCategory;
        if (sellingPriceStart !== undefined) product.sellingPriceStart = sellingPriceStart;
        if (sellingPriceEnd !== undefined) product.sellingPriceEnd = sellingPriceEnd;
        if (purchasePrice !== undefined) product.purchasePrice = purchasePrice;
        if (dealerPrice !== undefined) product.dealerPrice = dealerPrice;
        if (vendor !== undefined) product.vendor = cleanSingleLine(vendor);

        if (req.body.hasCalibration !== undefined) {
            product.hasCalibration = req.body.hasCalibration === 'true' || req.body.hasCalibration === true;
        }
        if (calibrationSellingPriceStart !== undefined) product.calibrationSellingPriceStart = calibrationSellingPriceStart;
        if (calibrationSellingPriceEnd !== undefined) product.calibrationSellingPriceEnd = calibrationSellingPriceEnd;
        if (calibrationDealerPrice !== undefined) product.calibrationDealerPrice = calibrationDealerPrice;
        if (stock !== undefined) {
            const parsedStock = Number(stock);
            if (isNaN(parsedStock) || parsedStock < 0) {
                return res.status(400).json({ msg: 'Stock must be a non-negative number' });
            }
            product.stock = parsedStock;
        }

        if (vendors !== undefined) {
            let parsedVendors = vendors;
            if (typeof vendors === 'string') {
                try {
                    parsedVendors = JSON.parse(vendors);
                } catch (e) {
                    parsedVendors = [];
                }
            }
            product.vendors = parsedVendors;
        }

        if (calibrationVendors !== undefined) {
            let parsedCalibrationVendors = calibrationVendors;
            if (typeof calibrationVendors === 'string') {
                try {
                    parsedCalibrationVendors = JSON.parse(calibrationVendors);
                } catch (e) {
                    parsedCalibrationVendors = [];
                }
            }
            product.calibrationVendors = parsedCalibrationVendors;
        }

        if (alternativeNames !== undefined) {
            product.alternativeNames = parseAndCleanAlternativeNames(alternativeNames);
        }

        if (details) {
            let parsedDetails = details;
            if (typeof details === 'string') {
                try {
                    parsedDetails = JSON.parse(details);
                } catch (e) {
                    console.error('Error parsing details for update:', e);
                }
            }
            product.details = cleanDetailsObject(parsedDetails);
            product.markModified('details');
        }

        if (videoLinks !== undefined) {
            let parsedVideoLinks = videoLinks;
            if (typeof videoLinks === 'string') {
                try {
                    if (videoLinks.trim().startsWith('[')) {
                        parsedVideoLinks = JSON.parse(videoLinks);
                    } else {
                        parsedVideoLinks = [videoLinks];
                    }
                } catch (e) {
                    parsedVideoLinks = [];
                }
            }
            product.videoLinks = dedupeMediaUrls(Array.isArray(parsedVideoLinks) ? parsedVideoLinks : []);
        }

        if (req.body.sizes !== undefined) {
            let parsedSizes = [];
            if (typeof req.body.sizes === 'string') {
                try { parsedSizes = JSON.parse(req.body.sizes); } catch (e) {}
            } else if (Array.isArray(req.body.sizes)) {
                parsedSizes = req.body.sizes;
            }
            product.sizes = cleanSizesArray(parsedSizes);
        }

        let currentImages = [];
        if (req.body.existingPhotos) {
            currentImages = Array.isArray(req.body.existingPhotos)
                ? req.body.existingPhotos
                : [req.body.existingPhotos];
        } else if (!req.files || !(req.files.images || req.files.photos)) {
            // currentImages = []; // Comment logic from orig file
        } else {
            currentImages = product.images || [];
        }

        // Fix logic: if existingPhotos is present, use it. Else append? logic was complex.
        // Assuming if existingPhotos is NOT sent, we keep existing images unless explicit delete?
        // Let's stick to simple append if no existingPhotos logic provided, OR keep as is.
        // Original logic: if existingPhotos param exists, that's the new list (minus deleted). New uploads are appended.
        // If existingPhotos NOT exists but we have files, we might be appending.

        if (req.body.existingPhotos) {
            const dedupedPhotos = dedupeMediaUrls(currentImages);
            product.images = dedupedPhotos;
            product.localImages = dedupedPhotos;
        }

        let currentVideos = [];
        if (req.body.existingVideos) {
            currentVideos = Array.isArray(req.body.existingVideos)
                ? req.body.existingVideos
                : [req.body.existingVideos];
            product.localVideos = currentVideos;
        }

        if (req.files) {
            const imageFiles = req.files.images || req.files.photos;
            if (imageFiles) {
                const imgArr = Array.isArray(imageFiles) ? imageFiles : [imageFiles];
                const localPromises = imgArr.map(file => saveLocalFile(file, 'images'));
                const newImages = await Promise.all(localPromises);
                if (!product.images) product.images = [];
                product.images.push(...newImages);
                if (!product.localImages) product.localImages = [];
                product.localImages.push(...newImages);
            }
            if (req.files.pdf) {
                const pdfFiles = Array.isArray(req.files.pdf) ? req.files.pdf : [req.files.pdf];
                const localPdfUrl = saveLocalFile(pdfFiles[0], 'pdfs');
                product.pdf = localPdfUrl;
                product.localPdf = localPdfUrl;
            }
            if (req.files.videos) {
                const videoFiles = Array.isArray(req.files.videos) ? req.files.videos : [req.files.videos];
                const localPromises = videoFiles.map(file => saveLocalFile(file, 'videos'));
                const newVideos = await Promise.all(localPromises);
                if (!product.localVideos) product.localVideos = [];
                product.localVideos.push(...newVideos);
            }
        }

        await product.save();
        invalidateSitemapCache();
        notifyIndexNow(product.slug || product._id);
        console.log(`âœ… updateProduct SUCCESS for ID: ${req.params.id}`, { name: product.name });
        res.json(product);

    } catch (err) {
        console.error('âŒ Error in updateProduct:', err);
        res.status(500).json({ success: false, message: err.message || 'Server Error' });
    }
};

const deleteProduct = async (req, res) => {
    try {
        const product = await Product.findById(req.params.id);
        if (!product) return res.status(404).json({ msg: 'Product not found' });

        if (product.images && product.images.length > 0) {
            const deletePromises = product.images.map(imageUrl => {
                if (imageUrl.includes('cloudinary.com')) {
                    return removeFromCloudinary(imageUrl, 'image');
                } else {
                    removeLocalFile(imageUrl);
                }
            });
            await Promise.all(deletePromises);
        }

        if (product.pdf) {
            if (product.pdf.includes('cloudinary.com')) {
                await removeFromCloudinary(product.pdf, 'raw');
            } else {
                removeLocalFile(product.pdf);
            }
        }

        if (product.localImages && product.localImages.length > 0) {
            product.localImages.forEach(img => removeLocalFile(img));
        }

        if (product.localPdf) {
            removeLocalFile(product.localPdf);
        }

        if (product.localVideos && product.localVideos.length > 0) {
            product.localVideos.forEach(vid => removeLocalFile(vid));
        }

        await product.deleteOne();
        invalidateSitemapCache();
        res.json({ msg: 'Product removed' });
    } catch (err) {
        console.error('âŒ Error in deleteProduct:', err);
        res.status(500).json({ success: false, message: err.message || 'Server Error' });
    }
}

async function getSubcategories(req, res) {
    try {
        const setting = await SystemSettings.findOne({ key: 'admin_product_subcategories' });
        let subcategories = {};
        if (setting && setting.value) {
            try {
                subcategories = JSON.parse(setting.value);
            } catch (e) {
                subcategories = {};
            }
        }
        res.json({ success: true, data: subcategories });
    } catch (err) {
        console.error('âŒ Error in getSubcategories:', err);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
}

async function saveSubcategories(req, res) {
    try {
        const { subcategories } = req.body;
        const valStr = JSON.stringify(subcategories || {});
        
        await SystemSettings.findOneAndUpdate(
            { key: 'admin_product_subcategories' },
            { key: 'admin_product_subcategories', value: valStr, updatedAt: new Date() },
            { upsert: true, new: true }
        );

        res.json({ success: true, message: 'Subcategories saved successfully', data: subcategories });
    } catch (err) {
        console.error('âŒ Error in saveSubcategories:', err);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
}


// Dashboard fast-count: returns only the total product count
const getProductCount = async (req, res) => {
    try {
        const count = await Product.countDocuments();
        res.json({ success: true, count });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

/**
 * Dedicated Fuzzy Search API (separate from existing getProducts)
 * GET /api/products/fuzzy-search?q=...&category=...&limit=...
 */
const fuzzySearchProducts = async (req, res) => {
    try {
        const rawQuery = (req.query.q || req.query.search || '').trim();
        const { category } = req.query;
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);

        // Preserve same admin/public visibility rules as getProducts
        let user = null;
        const tokenHeader = req.header('x-auth-token') || req.header('Authorization');
        if (tokenHeader) {
            try {
                let token = tokenHeader.startsWith('Bearer ') ? tokenHeader.slice(7).trimLeft() : tokenHeader;
                if (token) {
                    const jwt = require('jsonwebtoken');
                    const decoded = jwt.verify(token, process.env.JWT_SECRET);
                    user = decoded.user || decoded;
                }
            } catch (e) { }
        }

        let showPurchasePrice = false;
        let showStock = false;
        if (user && user.id) {
            try {
                const dbUser = await require('../models/User').findById(user.id);
                if (dbUser && dbUser.isAdmin) {
                    showPurchasePrice = true;
                    showStock = dbUser.isSuperAdmin
                        ? true
                        : (dbUser.permissions && dbUser.permissions.showStock ? !!dbUser.permissions.showStock.read : true);
                }
            } catch (e) { }
        }

        const filter = {};
        if (category && category !== 'All' && category !== 'undefined' && category !== 'null') {
            filter.category = { $regex: new RegExp(`^${String(category).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') };
        } else if (!showPurchasePrice) {
            filter.category = { $exists: true, $type: 'string', $nin: ['', 'undefined', 'null'] };
        }

        const allProducts = await Product.find(filter).sort({ createdAt: -1, _id: -1 });
        const plainProducts = allProducts.map(product => {
            const p = product.toObject({ getters: true, virtuals: false, flattenMaps: true });
            if (!showPurchasePrice) {
                delete p.purchasePrice;
                delete p.vendors;
            }
            if (!showStock) {
                delete p.stock;
            }
            return p;
        });

        if (!rawQuery) {
            return res.json({
                success: true,
                query: '',
                total: plainProducts.slice(0, limit).length,
                products: plainProducts.slice(0, limit),
            });
        }

        const ranked = fuzzySearchProductsList(plainProducts, rawQuery, { limit, minScore: 0.42 });
        return res.json({
            success: true,
            query: rawQuery,
            total: ranked.length,
            products: ranked.map(item => ({
                ...item.product,
                _fuzzyScore: item.score,
            })),
        });
    } catch (err) {
        console.error('❌ Error in fuzzySearchProducts:', err);
        res.status(500).json({ success: false, message: err.message || 'Server Error' });
    }
};

module.exports = {
    getProductCount,
    getProducts,
    fuzzySearchProducts,
    getProductById,
    getProductBySlug,
    createProduct,
    updateProduct,
    deleteProduct,
    getSubcategories,
    saveSubcategories
};
