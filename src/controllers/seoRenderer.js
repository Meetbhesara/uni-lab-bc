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

const CATEGORY_META = {
    'cement-concrete': { title: 'Concrete, Cement & Aggregate Testing Equipment', dbMatch: /cement|concrete|aggregate/i },
    'soil-testing': { title: 'Soil & Geotechnical Testing Equipment', dbMatch: /soil/i },
    'bitumen-testing': { title: 'Bitumen & Asphalt Testing Equipment', dbMatch: /bitumen|bitumin/i },
    'survey-instruments': { title: 'Survey & Measuring Instruments', dbMatch: /survey/i },
    'construction-machinery': { title: 'Construction Machinery & Tools', dbMatch: /machinery/i },
    'safety-products': { title: 'Safety Products & PPE', dbMatch: /safety/i }
};

const resolveCategorySlug = (rawCategory) => {
    if (!rawCategory) return '';
    const trimmed = String(rawCategory).trim();
    if (!trimmed || trimmed.toLowerCase() === 'undefined' || trimmed.toLowerCase() === 'null') return '';
    const lower = trimmed.toLowerCase();
    for (const [slug, meta] of Object.entries(CATEGORY_META)) {
        if (lower === slug || meta.dbMatch.test(lower)) return slug;
    }
    return lower.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
};

const renderBasicSeoPage = ({ title, description, canonical, heading, bodyHtml, schema }) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:image" content="https://uecivil.com/pwa-512x512.png" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:site_name" content="uecivil.com — Unique Engineering" />
  <script type="application/ld+json">
${JSON.stringify(schema, null, 2)}
  </script>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.6;color:#1e293b;max-width:960px;margin:0 auto;padding:24px;">
  <header style="margin-bottom:24px;border-bottom:1px solid #e2e8f0;padding-bottom:12px;">
    <nav style="font-size:14px;">
      <a href="https://uecivil.com/">Home</a> |
      <a href="https://uecivil.com/products">Products</a> |
      <a href="https://uecivil.com/services">Survey Services</a> |
      <a href="https://uecivil.com/guides">Engineering Guides</a> |
      <a href="https://uecivil.com/about">About</a> |
      <a href="https://uecivil.com/contact">Contact</a>
    </nav>
    <h1 style="font-size:28px;color:#0f172a;margin:12px 0 4px;">${escapeHtml(heading)}</h1>
  </header>
  <main>${bodyHtml}</main>
  <footer style="margin-top:40px;padding-top:16px;border-top:1px solid #e2e8f0;font-size:13px;color:#64748b;">
    <p>Unique Engineering &amp; Survey — A-206, Infinity Tower, Nr. Ramada Hotel, Prahladnagar, Ahmedabad 380015, Gujarat | +91 90991 60391 | info@uecivil.com</p>
  </footer>
  <div id="root"></div>
</body>
</html>`;

const SURVEY_PAGES_META = {
    'contour-survey': { title: 'Counter Survey (Contour Survey) Ahmedabad & Gujarat', desc: 'High-accuracy Counter Survey (Contour Survey) with Total Station, Auto Level & DGPS. AutoCAD .DWG/.DXF contours and Cut-Fill earthwork volumes.' },
    'topography-survey': { title: 'Land Topography Survey Ahmedabad & Gujarat', desc: 'Complete Land Topography Survey using Reflectorless Total Station & RTK DGPS with Spot RLs, utility mapping, .DWG and KMZ deliverables.' },
    'point-marking': { title: 'Point Marking & 7/12 Boundary Demarcation Gujarat', desc: 'Sub-centimeter Point Marking & Boundary Demarcation correlating 7/12, Tippan & TP Schemes using Dual-Frequency RTK DGPS and Total Station.' },
    'dgps-survey': { title: 'DGPS & RTK Geodetic Land Survey Gujarat', desc: 'Multi-constellation Dual-Frequency RTK DGPS surveying for large industrial plots, solar parks, TBM pillars, WGS-84 & UTM deliverables.' },
    'drone-survey': { title: 'Drone / UAV Aerial Mapping & Photogrammetry Gujarat', desc: 'High-resolution Drone Survey with DGPS Ground Control Points delivering Orthomosaic GeoTIFF, DSM/DTM/DEM, .LAS point cloud & contours.' },
    'layout-demarcation': { title: 'Plot Layout Setting Out & Demarcation Ahmedabad', desc: 'Accurate plot layout staking, NA subdivision marking, internal road alignment and column grid setting out with Total Station.' },
    'road-alignment': { title: 'Road, Highway & Pipeline Alignment Survey Gujarat', desc: 'Precision L-Section, X-Section, ROW verification and Mass Haul earthwork surveys for highways, canals and pipelines.' }
};

const GUIDE_PAGES_META = {
    'contour-survey-cut-fill-guide': { title: 'Counter Survey (Contour Survey) Guide: Intervals, Accuracy & Cut-Fill Volume', desc: 'How elevation contouring works in Ahmedabad & Gujarat for site grading, drainage design, and earthwork estimation.' },
    'point-marking-7-12-demarcation-gujarat': { title: 'Point Marking & 7/12 Revenue Boundary Demarcation in Gujarat', desc: 'How DGPS & Total Station correlation prevents encroachment and fixes exact plot corners on-site.' },
    'compression-testing-machine-ctm-buyer-guide': { title: 'Compression Testing Machine (CTM) Buyer Guide: 2000kN vs 3000kN (IS:516)', desc: 'How to select the right digital or semi-automatic CTM for concrete cube testing, RMC plants, and NABL labs.' },
    'civil-engineering-lab-setup-checklist-india': { title: 'Complete Civil Engineering Site & NABL Lab Equipment Checklist (IS Standards)', desc: 'Essential testing instruments for concrete, aggregate, soil, and bitumen QA/QC laboratories in India.' }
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

        const cleanCategory = (product.category && !['undefined', 'null'].includes(String(product.category).trim().toLowerCase()))
            ? String(product.category).trim()
            : '';
        const categorySlug = resolveCategorySlug(cleanCategory);
        const categoryUrl = categorySlug ? `https://uecivil.com/products?category=${encodeURIComponent(categorySlug)}` : 'https://uecivil.com/products';

        const breadcrumbItems = [
            { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://uecivil.com/" },
            { "@type": "ListItem", "position": 2, "name": "Products", "item": "https://uecivil.com/products" }
        ];
        if (cleanCategory && categorySlug) {
            breadcrumbItems.push({ "@type": "ListItem", "position": 3, "name": cleanCategory, "item": categoryUrl });
            breadcrumbItems.push({ "@type": "ListItem", "position": 4, "name": product.name, "item": canonical });
        } else {
            breadcrumbItems.push({ "@type": "ListItem", "position": 3, "name": product.name, "item": canonical });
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
                    ...(cleanCategory ? { "category": cleanCategory } : {}),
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
                    "itemListElement": breadcrumbItems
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
      <a href="https://uecivil.com/products">Products</a>${cleanCategory ? ` &gt; <a href="${categoryUrl}">${escapeHtml(cleanCategory)}</a>` : ''}
    </p>
    <h1 style="font-size:32px;color:#0f172a;margin:8px 0;">${escapeHtml(product.name)}</h1>
    ${altNames.length > 0 ? `<p style="font-size:16px;color:#ea580c;font-weight:600;">Also known as: ${escapeHtml(altNames.join(', '))}</p>` : ''}
    ${cleanCategory ? `<p style="display:inline-block;background:#fef3c7;color:#b45309;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;">
      Category: ${escapeHtml(cleanCategory)}
    </p>` : ''}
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

async function renderProductsIndexPage(categorySlug, res) {
    try {
        const meta = categorySlug ? CATEGORY_META[categorySlug] : null;
        const query = { category: { $exists: true, $type: 'string', $nin: ['', 'undefined', 'null'] } };
        if (meta) {
            query.category = meta.dbMatch;
        }
        const products = await Product.find(query, '_id name slug category').sort({ createdAt: -1 }).limit(120).lean();

        const title = meta
            ? `${meta.title} | Unique Engineering — uecivil.com`
            : 'Civil Engineering Lab Testing Instruments & Survey Equipment | Unique Engineering — uecivil.com';
        const description = meta
            ? `Explore certified ${meta.title} from Unique Engineering & Survey, Ahmedabad. IS/ASTM compliant instruments with calibration support and PAN India delivery.`
            : 'Browse Compression Testing Machines, Concrete, Soil, Aggregate & Bitumen Lab Testing Equipment, Auto Levels, Total Stations and Construction Machinery at uecivil.com.';
        const canonical = meta ? `https://uecivil.com/products?category=${categorySlug}` : 'https://uecivil.com/products';

        const listHtml = products.map(p => {
            const slug = p.slug || p._id;
            return `<li><a href="https://uecivil.com/products/${escapeHtml(slug)}">${escapeHtml(p.name)}</a>${p.category ? ` (${escapeHtml(p.category)})` : ''}</li>`;
        }).join('\n    ');

        const html = renderBasicSeoPage({
            title,
            description,
            canonical,
            heading: meta ? meta.title : 'Civil Lab Testing Instruments & Survey Equipment',
            bodyHtml: `<p>${escapeHtml(description)}</p><ul>${listHtml}</ul>`,
            schema: {
                "@context": "https://schema.org",
                "@type": "CollectionPage",
                "name": title,
                "url": canonical,
                "description": description
            }
        });
        res.set('Content-Type', 'text/html; charset=utf-8');
        res.set('Cache-Control', 'public, max-age=1800');
        return res.send(html);
    } catch (err) {
        console.error('Error in renderProductsIndexPage:', err);
        return res.status(500).send('Error rendering products page');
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

    const reqPath = req.path;

    // Never intercept APIs, uploaded files, built assets, sitemaps, robots, or Cloudflare paths
    if (
        /^\/(?:api|uploads|assets|cdn-cgi)(?:\/|$)/i.test(reqPath) ||
        /\.(?:js|css|png|jpg|jpeg|gif|webp|svg|ico|json|xml|txt|pdf|woff2?|map)(?:[:?].*)?$/i.test(reqPath)
    ) {
        return next();
    }

    const normalizedPath = reqPath.length > 1 ? reqPath.replace(/\/+$/, '') : reqPath;

    // 1. Home page
    if (normalizedPath === '/') {
        const html = renderBasicSeoPage({
            title: 'Unique Engineering | Civil Lab Instruments & Survey Solutions Ahmedabad — uecivil.com',
            description: 'Unique Engineering & Survey (uecivil.com) — Civil Engineering Lab Testing Instruments & Land Surveying Services (Contour/Counter Survey, Topography, Point Marking, DGPS, Drone Survey) in Ahmedabad, Gujarat.',
            canonical: 'https://uecivil.com/',
            heading: 'Unique Engineering & Survey — Civil Lab Instruments & Land Survey Solutions',
            bodyHtml: `<p>Certified Civil Lab Testing Equipment (CTM 2000kN/3000kN, Soil, Bitumen, Aggregate) and Land Surveying Services across Ahmedabad, Gujarat and PAN India.</p>
<ul>
  <li><a href="https://uecivil.com/products">Civil Lab Products Catalog</a></li>
  <li><a href="https://uecivil.com/services">Land Surveying Services</a></li>
  <li><a href="https://uecivil.com/guides">Engineering Guides &amp; FAQ</a></li>
  <li><a href="https://uecivil.com/unique-lab-instruments">Unique Lab Instruments</a></li>
</ul>`,
            schema: {
                "@context": "https://schema.org",
                "@type": "WebSite",
                "name": "Unique Engineering & Survey",
                "url": "https://uecivil.com/"
            }
        });
        res.set('Content-Type', 'text/html; charset=utf-8');
        res.set('Cache-Control', 'public, max-age=1800');
        return res.send(html);
    }

    // 2. Products index & category query URLs (fix ?category=undefined)
    if (/^\/(?:products|product)$/i.test(normalizedPath)) {
        const rawCat = req.query.category ? String(req.query.category).trim().toLowerCase() : '';
        if (rawCat === 'undefined' || rawCat === 'null') {
            return res.redirect(301, 'https://uecivil.com/products');
        }
        return renderProductsIndexPage(CATEGORY_META[rawCat] ? rawCat : '', res);
    }

    // 3. Two-segment product route: /products/:categorySlug/:productSlug or /product/:categorySlug/:productSlug
    const productCategoryMatch = normalizedPath.match(/^\/(?:products|product)\/([^/?#]+)\/([^/?#]+)/i);
    if (productCategoryMatch && productCategoryMatch[2]) {
        const identifier = decodeURIComponent(productCategoryMatch[2]);
        return renderProductPage(identifier, res);
    }

    // 4. Single-segment product or category route: /products/:id or /product/:id
    const productMatch = normalizedPath.match(/^\/(?:products|product)\/([^/?#]+)/i);
    if (productMatch && productMatch[1]) {
        const identifier = decodeURIComponent(productMatch[1]);
        if (CATEGORY_META[identifier.toLowerCase()]) {
            return renderProductsIndexPage(identifier.toLowerCase(), res);
        }
        return renderProductPage(identifier, res);
    }

    // 5. Survey services index, query, and detail pages
    if (/^\/services$/i.test(normalizedPath)) {
        const surveyQuery = req.query.survey ? String(req.query.survey).trim().toLowerCase() : '';
        if (surveyQuery && SURVEY_PAGES_META[surveyQuery]) {
            const s = SURVEY_PAGES_META[surveyQuery];
            const html = renderBasicSeoPage({
                title: `${s.title} | Unique Survey — uecivil.com`,
                description: s.desc,
                canonical: `https://uecivil.com/services/${surveyQuery}`,
                heading: s.title,
                bodyHtml: `<p>${escapeHtml(s.desc)}</p>`,
                schema: { "@context": "https://schema.org", "@type": "Service", "name": s.title, "url": `https://uecivil.com/services/${surveyQuery}` }
            });
            res.set('Content-Type', 'text/html; charset=utf-8');
            return res.send(html);
        }
        const html = renderBasicSeoPage({
            title: 'Land Surveying Services Ahmedabad & Gujarat | Unique Survey — uecivil.com',
            description: 'Certified Contour Survey (Counter Survey), Land Topography, Point Marking & 7/12 Demarcation, DGPS RTK, Drone Survey, Layout Setting Out & Road Alignment.',
            canonical: 'https://uecivil.com/services',
            heading: 'Land Surveying & Civil Engineering Services',
            bodyHtml: `<ul>${Object.entries(SURVEY_PAGES_META).map(([slug, m]) => `<li><a href="https://uecivil.com/services/${slug}">${escapeHtml(m.title)}</a> — ${escapeHtml(m.desc)}</li>`).join('')}</ul>`,
            schema: { "@context": "https://schema.org", "@type": "Service", "name": "Land Surveying Services in Ahmedabad & Gujarat", "url": "https://uecivil.com/services" }
        });
        res.set('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    }

    const serviceSlugMatch = normalizedPath.match(/^\/services\/([^/?#]+)$/i);
    if (serviceSlugMatch && SURVEY_PAGES_META[serviceSlugMatch[1].toLowerCase()]) {
        const slug = serviceSlugMatch[1].toLowerCase();
        const s = SURVEY_PAGES_META[slug];
        const html = renderBasicSeoPage({
            title: `${s.title} | Unique Survey — uecivil.com`,
            description: s.desc,
            canonical: `https://uecivil.com/services/${slug}`,
            heading: s.title,
            bodyHtml: `<p>${escapeHtml(s.desc)}</p>`,
            schema: { "@context": "https://schema.org", "@type": "Service", "name": s.title, "url": `https://uecivil.com/services/${slug}` }
        });
        res.set('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    }

    // 6. Guides index & detail pages
    if (/^\/guides$/i.test(normalizedPath)) {
        const html = renderBasicSeoPage({
            title: 'Engineering Guides, Standards & FAQ | uecivil.com',
            description: 'Technical guides on Counter (Contour) Survey, Point Marking & 7/12 Demarcation, Compression Testing Machine (CTM), and Civil Lab Setup in India.',
            canonical: 'https://uecivil.com/guides',
            heading: 'Technical Engineering Guides & Standards',
            bodyHtml: `<ul>${Object.entries(GUIDE_PAGES_META).map(([slug, m]) => `<li><a href="https://uecivil.com/guides/${slug}">${escapeHtml(m.title)}</a> — ${escapeHtml(m.desc)}</li>`).join('')}</ul>`,
            schema: { "@context": "https://schema.org", "@type": "CollectionPage", "name": "Engineering Guides", "url": "https://uecivil.com/guides" }
        });
        res.set('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    }

    const guideSlugMatch = normalizedPath.match(/^\/guides\/([^/?#]+)$/i);
    if (guideSlugMatch && GUIDE_PAGES_META[guideSlugMatch[1].toLowerCase()]) {
        const slug = guideSlugMatch[1].toLowerCase();
        const g = GUIDE_PAGES_META[slug];
        const html = renderBasicSeoPage({
            title: `${g.title} | Unique Engineering`,
            description: g.desc,
            canonical: `https://uecivil.com/guides/${slug}`,
            heading: g.title,
            bodyHtml: `<p>${escapeHtml(g.desc)}</p>`,
            schema: { "@context": "https://schema.org", "@type": "TechArticle", "headline": g.title, "description": g.desc, "url": `https://uecivil.com/guides/${slug}` }
        });
        res.set('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    }

    // 7. Static info routes: /about, /contact, /unique-lab-instruments
    const STATIC_SEO_ROUTES = {
        '/about': {
            title: 'About Unique Engineering & Survey | uecivil.com',
            description: 'About Unique Engineering & Survey, founded by Atul Kanak in Prahladnagar, Ahmedabad, Gujarat — IS/ASTM civil lab testing equipment and certified land surveys.',
            heading: 'About Unique Engineering & Survey'
        },
        '/contact': {
            title: 'Contact & Office Location Ahmedabad | Unique Engineering & Survey',
            description: 'Contact Unique Engineering & Survey at A-206, Infinity Tower, Prahladnagar, Ahmedabad 380015. Phone: +91 90991 60391 | info@uecivil.com.',
            heading: 'Contact Unique Engineering & Survey'
        },
        '/unique-lab-instruments': {
            title: 'Unique Lab Instruments — Civil Engineering Testing Equipment | uecivil.com',
            description: 'Explore Unique Lab Instruments catalog for concrete, soil, aggregate, bitumen testing equipment and survey instruments across Gujarat and India.',
            heading: 'Unique Lab Instruments — Equipment Catalog'
        }
    };

    const staticMeta = STATIC_SEO_ROUTES[normalizedPath.toLowerCase()];
    if (staticMeta) {
        const canonical = `https://uecivil.com${normalizedPath.toLowerCase()}`;
        const html = renderBasicSeoPage({
            title: staticMeta.title,
            description: staticMeta.description,
            canonical,
            heading: staticMeta.heading,
            bodyHtml: `<p>${escapeHtml(staticMeta.description)}</p>`,
            schema: { "@context": "https://schema.org", "@type": "WebPage", "name": staticMeta.title, "url": canonical }
        });
        res.set('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    }

    // 8. Fallback to next middleware
    next();
};

module.exports = {
    handleBotSsr,
    renderProductPage
};

