/**
 * seoRenderer.js
 * Express Server-Side Pre-Rendering for Search Engine Bots (Googlebot, Bingbot, etc.)
 * Serves fully populated HTML with meta tags, OpenGraph tags, and JSON-LD structured data.
 */

const Product = require('../models/Product');
const mongoose = require('mongoose');

const escapeHtml = (unsafe) => {
    if (!unsafe) return '';
    return String(unsafe)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
};

/**
 * Renders full SEO HTML for a specific product
 */
async function renderProductPage(identifier, res) {
    try {
        let product = null;

        if (mongoose.Types.ObjectId.isValid(identifier)) {
            product = await Product.findById(identifier).lean();
        }

        if (!product) {
            product = await Product.findOne({ slug: identifier.toLowerCase().trim() }).lean();
        }

        if (!product) {
            const escaped = identifier.replace(/[-]/g, ' ');
            product = await Product.findOne({
                $or: [
                    { name: { $regex: escaped, $options: 'i' } },
                    { alternativeNames: { $regex: escaped, $options: 'i' } }
                ]
            }).lean();
        }

        if (!product) {
            return res.status(404).send(`<!DOCTYPE html><html><head><title>Product Not Found | uecivil.com</title></head><body><h1>Product Not Found</h1><p><a href="/products">Browse all products</a></p></body></html>`);
        }

        const altNames = Array.isArray(product.alternativeNames) ? product.alternativeNames.filter(Boolean) : [];
        const altNamesStr = altNames.length > 0 ? ` (${altNames.slice(0, 2).join(', ')})` : '';
        const altAlsoKnown = altNames.length > 0 ? ` [Also known as: ${altNames.join(', ')}]` : '';

        const title = `${product.name}${altNamesStr} - Price, Manufacturer & Supplier Ahmedabad | Unique Engineering — uecivil.com`;
        const description = `Buy ${product.name}${altAlsoKnown} at best price from Unique Engineering, Ahmedabad. Certified ISI/ASTM standards, warranty, calibration & PAN India delivery. Call +91 90991 60391 | uecivil.com`;
        const canonical = `https://uecivil.com/products/${product.slug || product._id}`;
        const image = product.localImages?.[0]
            ? `https://uecivil.com${product.localImages[0]}`
            : (product.images?.[0] || 'https://uecivil.com/pwa-512x512.png');

        const keywords = [
            product.name,
            `${product.name} price`,
            `${product.name} manufacturer`,
            `${product.name} supplier ahmedabad`,
            `${product.name} gujarat`,
            `${product.name} india`,
            ...altNames,
            product.category,
            'Unique Engineering',
            'Unique Lab Instruments',
            'uecivil',
            'civil lab testing equipment ahmedabad',
            'buy lab testing equipment gujarat'
        ].filter(Boolean).join(', ');

        // Parse specifications
        let detailsObj = product.details;
        if (typeof detailsObj === 'string') {
            try { detailsObj = JSON.parse(detailsObj); } catch (e) { detailsObj = {}; }
        }
        detailsObj = detailsObj || {};

        const specsEntries = Object.entries(detailsObj);
        const specsHtml = specsEntries
            .map(([k, v]) => `<tr><th style="text-align:left;padding:8px;border:1px solid #e2e8f0;background:#f8fafc;">${escapeHtml(k)}</th><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(v)}</td></tr>`)
            .join('\n');

        const specsProperties = specsEntries.map(([k, v]) => ({
            "@type": "PropertyValue",
            "name": String(k).trim(),
            "value": String(v).trim()
        }));

        const productFaqs = [
            {
                q: `What is ${product.name} used for in civil engineering?`,
                a: product.description || `${product.name} is a precision ${product.category || 'civil engineering testing'} instrument supplied by Unique Engineering & Survey for quality control laboratories, construction sites, and infrastructure projects.`
            },
            {
                q: `Does ${product.name} include warranty and calibration support?`,
                a: `Yes. ${product.name} from Unique Engineering & Survey (uecivil.com) is supplied to applicable IS, BS, and ASTM standards with manufacturer warranty and calibration certificate support across Ahmedabad, Gujarat, and PAN India.`
            },
            {
                q: `How can I get the best price and quotation for ${product.name}?`,
                a: `Request an instant quotation online at ${canonical}, call or WhatsApp +91 90991 60391, or email info@uecivil.com for technical datasheets and dispatch timelines.`
            }
        ];

        const offerObj = {
            "@type": "Offer",
            "url": canonical,
            "priceCurrency": "INR",
            "availability": "https://schema.org/InStock",
            "itemCondition": "https://schema.org/NewCondition",
            "seller": {
                "@type": "Organization",
                "name": "Unique Engineering & Survey",
                "url": "https://uecivil.com",
                "telephone": "+919099160391"
            }
        };
        if (Number(product.sellingPriceStart) > 0) {
            offerObj.price = Number(product.sellingPriceStart);
        }

        // Schema.org JSON-LD for Google Rich Results & AI Answer Engines
        const schema = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "Product",
                    "@id": `${canonical}#product`,
                    "name": product.name,
                    "sku": String(product._id),
                    "mpn": product.slug || String(product._id),
                    ...(altNames.length > 0 ? { "alternateName": altNames } : {}),
                    "description": description,
                    "image": [image],
                    "category": product.category,
                    "brand": {
                        "@type": "Brand",
                        "name": "Unique Engineering & Survey",
                        "alternateName": "Unique Lab Instruments"
                    },
                    "manufacturer": {
                        "@type": "Organization",
                        "name": "Unique Engineering & Survey",
                        "url": "https://uecivil.com"
                    },
                    "offers": offerObj,
                    ...(specsProperties.length > 0 ? { "additionalProperty": specsProperties } : {})
                },
                {
                    "@type": "BreadcrumbList",
                    "itemListElement": [
                        { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://uecivil.com/" },
                        { "@type": "ListItem", "position": 2, "name": "Products", "item": "https://uecivil.com/products" },
                        { "@type": "ListItem", "position": 3, "name": product.category, "item": `https://uecivil.com/products?category=${encodeURIComponent(product.category)}` },
                        { "@type": "ListItem", "position": 4, "name": product.name, "item": canonical }
                    ]
                },
                {
                    "@type": "FAQPage",
                    "mainEntity": productFaqs.map(f => ({
                        "@type": "Question",
                        "name": f.q,
                        "acceptedAnswer": {
                            "@type": "Answer",
                            "text": f.a
                        }
                    }))
                }
            ]
        };

        const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="keywords" content="${escapeHtml(keywords)}" />
  <link rel="canonical" href="${canonical}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />

  <!-- Open Graph / WhatsApp Preview -->
  <meta property="og:type" content="product" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:image" content="${image}" />
  <meta property="og:url" content="${canonical}" />
  <meta property="og:site_name" content="uecivil.com — Unique Engineering" />

  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${image}" />

  <!-- Schema.org JSON-LD for Google AI & Rich Snippets -->
  <script type="application/ld+json">
${JSON.stringify(schema, null, 2)}
  </script>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.6;color:#1e293b;max-width:960px;margin:0 auto;padding:24px;">
  <header style="margin-bottom:24px;border-bottom:1px solid #e2e8f0;padding-bottom:16px;">
    <p style="font-size:14px;color:#64748b;">
      <a href="https://uecivil.com/">Home</a> &gt; 
      <a href="https://uecivil.com/products">Products</a> &gt; 
      <a href="https://uecivil.com/products?category=${encodeURIComponent(product.category)}">${escapeHtml(product.category)}</a>
    </p>
    <h1 style="font-size:32px;color:#0f172a;margin:8px 0;">${escapeHtml(product.name)}</h1>
    ${altNames.length > 0 ? `<p style="font-size:16px;color:#ea580c;font-weight:600;">Also known as: ${escapeHtml(altNames.join(', '))}</p>` : ''}
    <p style="display:inline-block;background:#fef3c7;color:#b45309;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;">
      Category: ${escapeHtml(product.category)}
    </p>
  </header>

  <main>
    <div style="display:flex;gap:24px;flex-wrap:wrap;margin-bottom:32px;">
      <div style="flex:1;min-width:280px;">
        <img src="${image}" alt="${escapeHtml(product.name)}" style="width:100%;max-height:400px;object-fit:contain;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;" />
      </div>
      <div style="flex:1.2;min-width:280px;">
        <h2 style="font-size:20px;color:#0f172a;">Description</h2>
        <p style="color:#475569;font-size:15px;">${escapeHtml(product.description || 'Civil engineering laboratory testing instrument engineered for precision, durability, and compliance with national/international testing standards.')}</p>
        
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px;margin:16px 0;">
          <p style="margin:0;color:#166534;font-weight:700;font-size:14px;">✓ Certified Standards Compliance</p>
          <p style="margin:4px 0 0;color:#15803d;font-size:13px;">PAN India Delivery · Calibration Certificates Available · Direct Manufacturer Inquiries</p>
          <p style="margin:8px 0 0;font-size:14px;"><strong>Contact:</strong> +91 90991 60391 | <a href="mailto:info@uecivil.com">info@uecivil.com</a></p>
        </div>
      </div>
    </div>

    ${specsHtml ? `
    <section style="margin-top:32px;">
      <h2 style="font-size:20px;color:#0f172a;margin-bottom:12px;">Technical Specifications</h2>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <tbody>${specsHtml}</tbody>
      </table>
    </section>
    ` : ''}

    <section style="margin-top:32px;">
      <h2 style="font-size:20px;color:#0f172a;margin-bottom:12px;">Frequently Asked Questions</h2>
      ${productFaqs.map(f => `<article style="margin-bottom:16px;padding:14px;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;"><h3 style="margin:0 0 6px;font-size:15px;color:#0f172a;">${escapeHtml(f.q)}</h3><p style="margin:0;font-size:14px;color:#475569;">${escapeHtml(f.a)}</p></article>`).join('\n      ')}
    </section>
  </main>

  <footer style="margin-top:48px;padding-top:24px;border-top:1px solid #e2e8f0;font-size:13px;color:#64748b;text-align:center;">
    <p>Unique Engineering &amp; Survey — A-206, INFINITY TOWER, NR. RAMADA HOTEL, PRAHLADNAGAR, AHMEDABAD 380015 State Name : Gujarat, Code : 24</p>
    <p><a href="https://uecivil.com/products">Browse Catalog</a> | <a href="https://uecivil.com/services">Survey Services</a> | <a href="https://uecivil.com/guides">Engineering Guides &amp; FAQ</a> | <a href="https://uecivil.com/contact">Contact Us</a></p>
  </footer>

  <div id="root"></div>
</body>
</html>`;

        res.set('Content-Type', 'text/html; charset=utf-8');
        res.set('Cache-Control', 'public, max-age=3600');
        return res.send(html);
    } catch (err) {
        console.error('Error in renderProductPage:', err);
        return res.status(500).send('Error rendering product');
    }
}

/**
 * Main middleware / controller for SSR bot requests
 */
const handleBotSsr = async (req, res, next) => {
    // Only handle GET and HEAD requests
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return next();
    }

    const path = req.path;

    // 1. Two-segment product route: /products/:categorySlug/:productSlug or /product/:categorySlug/:productSlug
    const productCategoryMatch = path.match(/^\/(?:products|product)\/([^/?#]+)\/([^/?#]+)/i);
    if (productCategoryMatch && productCategoryMatch[2]) {
        const identifier = decodeURIComponent(productCategoryMatch[2]);
        return renderProductPage(identifier, res);
    }

    // 2. Single-segment product route: /products/:id or /product/:id
    const productMatch = path.match(/^\/(?:products|product)\/([^/?#]+)/i);
    if (productMatch && productMatch[1]) {
        const knownCategories = ['cement-concrete', 'soil-testing', 'bitumen-testing', 'survey-instruments', 'construction-machinery', 'safety-products'];
        const identifier = decodeURIComponent(productMatch[1]);
        if (!knownCategories.includes(identifier.toLowerCase())) {
            return renderProductPage(identifier, res);
        }
    }

    // 3. Fallback to next middleware for non-product routes or standard API
    next();
};

module.exports = {
    handleBotSsr,
    renderProductPage
};

