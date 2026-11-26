const Product = require('../models/Product');

// Cache sitemap XML for 15 minutes to reduce database queries on heavy crawler traffic
let cachedSitemap = null;
let lastCacheTime = 0;
const CACHE_DURATION_MS = 15 * 60 * 1000;

const escapeXml = (unsafe) => {
    if (!unsafe) return '';
    return unsafe.replace(/[<>&'"]/g, (c) => {
        switch (c) {
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '&': return '&amp;';
            case '\'': return '&apos;';
            case '"': return '&quot;';
            default: return c;
        }
    });
};

const generateSitemapXml = async () => {
    const today = new Date().toISOString().split('T')[0];

    // 1. Static Core Pages & AEO/GEO Guides
    const staticPages = [
        { loc: 'https://uecivil.com/', priority: '1.00', changefreq: 'daily', lastmod: today },
        { loc: 'https://uecivil.com/products', priority: '0.95', changefreq: 'daily', lastmod: today },
        { loc: 'https://uecivil.com/services', priority: '0.95', changefreq: 'daily', lastmod: today },
        { loc: 'https://uecivil.com/guides', priority: '0.90', changefreq: 'weekly', lastmod: today },
        { loc: 'https://uecivil.com/guides/contour-survey-cut-fill-guide', priority: '0.85', changefreq: 'monthly', lastmod: today },
        { loc: 'https://uecivil.com/guides/point-marking-7-12-demarcation-gujarat', priority: '0.85', changefreq: 'monthly', lastmod: today },
        { loc: 'https://uecivil.com/guides/compression-testing-machine-ctm-buyer-guide', priority: '0.85', changefreq: 'monthly', lastmod: today },
        { loc: 'https://uecivil.com/guides/civil-engineering-lab-setup-checklist-india', priority: '0.85', changefreq: 'monthly', lastmod: today },
        { loc: 'https://uecivil.com/about', priority: '0.80', changefreq: 'weekly', lastmod: today },
        { loc: 'https://uecivil.com/contact', priority: '0.85', changefreq: 'weekly', lastmod: today },
        { loc: 'https://uecivil.com/unique-lab-instruments', priority: '0.90', changefreq: 'daily', lastmod: today }
    ];

    // 2. Survey Solutions (Clean URLs)
    const surveyPages = [
        'contour-survey',
        'topography-survey',
        'point-marking',
        'dgps-survey',
        'drone-survey',
        'layout-demarcation',
        'road-alignment'
    ].map(survey => ({
        loc: `https://uecivil.com/services/${survey}`,
        priority: '0.85',
        changefreq: 'weekly',
        lastmod: today
    }));

    // 3. Product Categories
    const categoryPages = [
        'cement-concrete',
        'soil-testing',
        'bitumen-testing',
        'survey-instruments',
        'construction-machinery',
        'safety-products'
    ].map(cat => ({
        loc: `https://uecivil.com/products?category=${cat}`,
        priority: '0.90',
        changefreq: 'weekly',
        lastmod: today
    }));

    // 4. Dynamic Categorized Products directly from MongoDB (newest first, SEO slug fallback to _id)
    const products = await Product.find(
        { category: { $exists: true, $type: 'string', $nin: ['', 'undefined', 'null'] } },
        '_id name slug category alternativeNames updatedAt createdAt'
    )
        .sort({ createdAt: -1, _id: -1 })
        .lean();

    const productPages = products.map(product => {
        let lastmod = today;
        if (product.updatedAt) {
            try { lastmod = new Date(product.updatedAt).toISOString().split('T')[0]; } catch (e) {}
        } else if (product.createdAt) {
            try { lastmod = new Date(product.createdAt).toISOString().split('T')[0]; } catch (e) {}
        }

        const productSlug = product.slug || product._id;

        return {
            loc: `https://uecivil.com/products/${productSlug}`,
            priority: '0.85',
            changefreq: 'weekly',
            lastmod: lastmod
        };
    });

    const allUrls = [...staticPages, ...surveyPages, ...categoryPages, ...productPages];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n`;
    xml += `        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n`;
    xml += `        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9\n`;
    xml += `                            http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">\n`;

    allUrls.forEach(u => {
        xml += `    <url>\n`;
        xml += `        <loc>${escapeXml(u.loc)}</loc>\n`;
        xml += `        <lastmod>${u.lastmod}</lastmod>\n`;
        xml += `        <changefreq>${u.changefreq}</changefreq>\n`;
        xml += `        <priority>${u.priority}</priority>\n`;
        xml += `    </url>\n`;
    });

    xml += `</urlset>\n`;
    return xml;
};

const getSitemap = async (req, res) => {
    try {
        const now = Date.now();
        if (cachedSitemap && (now - lastCacheTime < CACHE_DURATION_MS)) {
            res.header('Content-Type', 'application/xml');
            res.header('Cache-Control', 'public, max-age=900');
            return res.send(cachedSitemap);
        }

        const xml = await generateSitemapXml();
        cachedSitemap = xml;
        lastCacheTime = now;

        res.header('Content-Type', 'application/xml');
        res.header('Cache-Control', 'public, max-age=900');
        res.send(xml);
    } catch (error) {
        console.error('Error generating dynamic sitemap:', error);
        res.status(500).send('Error generating sitemap');
    }
};

// Invalidate cache when products are created, updated, or deleted
const invalidateSitemapCache = () => {
    cachedSitemap = null;
    lastCacheTime = 0;
};

module.exports = {
    getSitemap,
    generateSitemapXml,
    invalidateSitemapCache
};
