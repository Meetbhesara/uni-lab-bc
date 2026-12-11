/**
 * seoRenderer.js
 * Express Server-Side Pre-Rendering for Search Engine Bots (Googlebot, Bingbot, etc.)
 * Serves fully populated HTML with meta tags, OpenGraph tags, and JSON-LD structured data.
 */

const Product = require('../models/Product');
const mongoose = require('mongoose');
const { fuzzySearchProductsList, findBestFuzzyProduct } = require('../utils/fuzzyProductSearch');
const { resolveLegacySlug } = require('../utils/legacySlugRedirects');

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

const PAN_INDIA_CITIES = 'Delhi NCR, Mumbai, Pune, Bengaluru, Chennai, Hyderabad, Kolkata, Ahmedabad & across India';

const STANDARD_MATCHERS = [
    { pattern: /ctm|compression\s*testing|cube\s*mould|cube\s*curing|flexural|beam\s*mould|rebound\s*hammer|permeability/i, badges: ['IS:516', 'IS:14858', 'IS:10086', 'ASTM C39'] },
    { pattern: /slump|flow\s*table|l\s*box|u\s*box|tamping|temping|vibrat/i, badges: ['IS:7320', 'IS:1199', 'IS:9103', 'ASTM C143'] },
    { pattern: /vicat|le[\s-]*chatelier|le[\s-]*chtler/i, badges: ['IS:4031', 'IS:5513', 'IS:5514'] },
    { pattern: /los\s*angeles|lose\s*angeles|abrasion|impact|impect|crushing|flakiness|elongation|sieve|seive|bulk\s*density/i, badges: ['IS:2386 (Parts 1–4)', 'IS:383', 'IS:460', 'BS:812'] },
    { pattern: /cbr|proctor|direct\s*shear|consolidation|consoildation|liquid\s*limit|plastic\s*limit|core\s*cutter|sand\s*pouring|sandpouring|pycnometer|moisture\s*meter|ucs|auger|hydrometer|mud\s*balance/i, badges: ['IS:2720', 'IS:9259', 'ASTM D1883', 'ASTM D1557'] },
    { pattern: /bitumen|penetrometer|penetro\s*meter|ductility|ring\s*and\s*ball|softening|marshall|viscosity|viscometer|ignition\s*oven|elastic\s*recovery|eleastic\s*recovery|extractor/i, badges: ['IS:1203', 'IS:1205', 'IS:1208', 'ASTM D5 / D36 / D6927'] },
    { pattern: /auto\s*level|theodolite|thedolight|total\s*station|prism|prisem|pricem|staff|measuring\s*tape|mesuring\s*tape|cable\s*locator|rodo\s*meter|vernier|micrometer|depth\s*gauge/i, badges: ['Survey & Measuring Instrument'] },
    { pattern: /helmet|safety|safty|gum\s*boot|gloves|barricade|first\s*aid/i, badges: ['Site Safety & PPE'] },
];

const CATEGORY_FALLBACK_STANDARDS = {
    'CEMENT,CONCRETE & AGGREGAT TESTING EQUIPMENT': ['IS:516', 'IS:2386', 'IS:4031', 'ASTM C39'],
    'SOIL TESTING EQUIPMENT': ['IS:2720', 'IS:9259', 'ASTM D1883'],
    'BITUMIN TESTING EQUPMENT': ['IS:1203', 'IS:1205', 'IS:1208', 'ASTM D6927'],
    'SURVEY & MEASURING INSTRUMENT': ['Precision Survey & Measuring'],
    'Construction Machinery': ['Heavy-Duty Construction Use'],
    'SAFETY PRODUCTS': ['Site Safety & PPE'],
};

const getProductStandards = (product) => {
    if (!product) return ['IS / ASTM / BS Compliant'];
    const haystack = `${product.name || ''} ${product.description || ''} ${(product.alternativeNames || []).join(' ')}`;
    for (const entry of STANDARD_MATCHERS) {
        if (entry.pattern.test(haystack)) return entry.badges;
    }
    return CATEGORY_FALLBACK_STANDARDS[product.category] || ['IS / ASTM / BS Compliant'];
};

const resolveMediaUrl = (rawUrl) => {
    if (!rawUrl) return '';
    const trimmed = String(rawUrl).trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://uecivil.com${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
};

const INDIA_SHIPPING_DETAILS = {
    "@type": "OfferShippingDetails",
    "shippingDestination": {
        "@type": "DefinedRegion",
        "addressCountry": "IN"
    },
    "deliveryTime": {
        "@type": "ShippingDeliveryTime",
        "handlingTime": { "@type": "QuantitativeValue", "minValue": 1, "maxValue": 3, "unitCode": "DAY" },
        "transitTime": { "@type": "QuantitativeValue", "minValue": 3, "maxValue": 7, "unitCode": "DAY" }
    }
};

const buildProductOfferSchema = (product, canonical) => {
    const startPrice = Number(product.sellingPriceStart) > 0 ? Number(product.sellingPriceStart) : 0;
    const endPrice = Number(product.sellingPriceEnd) > 0 ? Number(product.sellingPriceEnd) : 0;

    const baseOffer = {
        "url": canonical,
        "priceCurrency": "INR",
        "availability": "https://schema.org/InStock",
        "itemCondition": "https://schema.org/NewCondition",
        "areaServed": {
            "@type": "Country",
            "name": "India"
        },
        "shippingDetails": INDIA_SHIPPING_DETAILS,
        "seller": {
            "@type": "Organization",
            "name": "Unique Engineering & Survey",
            "url": "https://uecivil.com",
            "telephone": "+919099160391"
        }
    };

    if (startPrice > 0 && endPrice > startPrice) {
        return {
            "@type": "AggregateOffer",
            ...baseOffer,
            "lowPrice": startPrice,
            "highPrice": endPrice,
            "offerCount": 1
        };
    }

    if (startPrice > 0) {
        return {
            "@type": "Offer",
            ...baseOffer,
            "price": startPrice
        };
    }

    return {
        "@type": "Offer",
        ...baseOffer
    };
};

const renderBasicSeoPage = ({ title, description, canonical, heading, bodyHtml, schema, geoRegion = 'IN-GJ', geoPlacename = 'Ahmedabad, Gujarat, India' }) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="geo.region" content="${escapeHtml(geoRegion)}" />
  <meta name="geo.placename" content="${escapeHtml(geoPlacename)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <link rel="alternate" hreflang="en-IN" href="${escapeHtml(canonical)}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="en_IN" />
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
    <p>Unique Engineering &amp; Survey — A-206, Infinity Tower, Nr. Ramada Hotel, Prahladnagar, Ahmedabad 380015, Gujarat | PAN India Supply | +91 90991 60391 | info@uecivil.com</p>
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

        // Explicit 301 redirect for cleaned legacy misspelled slugs
        if (!product) {
            const targetSlug = resolveLegacySlug(identifier);
            if (targetSlug) {
                return res.redirect(301, `https://uecivil.com/products/${encodeURIComponent(targetSlug)}`);
            }
        }

        if (!product) {
            const escaped = identifier.replace(/[-]/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            product = await Product.findOne({
                $or: [
                    { name: { $regex: escaped, $options: 'i' } },
                    { alternativeNames: { $regex: escaped, $options: 'i' } }
                ]
            }).lean();
        }

        // Fuzzy slug/title fallback for Googlebot & misspelled product URLs
        if (!product) {
            const candidateProducts = await Product.find(
                { category: { $exists: true, $type: 'string', $nin: ['', 'undefined', 'null'] } },
                '_id name slug category alternativeNames description details'
            ).lean();
            const fuzzyMatch = findBestFuzzyProduct(candidateProducts, identifier, { minScore: 0.52 });
            if (fuzzyMatch && fuzzyMatch.product) {
                const targetSlug = fuzzyMatch.product.slug || fuzzyMatch.product._id;
                return res.redirect(301, `https://uecivil.com/products/${encodeURIComponent(String(targetSlug))}`);
            }
        }

        if (!product) {
            return res.status(404).send(`<!DOCTYPE html><html><head><title>Product Not Found | uecivil.com</title></head><body><h1>Product Not Found</h1><p><a href="/products">Browse all products</a></p></body></html>`);
        }

        const altNames = Array.isArray(product.alternativeNames) ? product.alternativeNames.filter(Boolean).map(n => String(n).trim()).filter(Boolean) : [];
        const altNamesStr = altNames.length > 0 ? ` (${altNames.slice(0, 2).join(', ')})` : '';
        const altAlsoKnown = altNames.length > 0 ? ` [Also known as: ${altNames.join(', ')}]` : '';
        const productStandards = getProductStandards(product);
        const standardsText = productStandards.join(', ');

        const title = `${product.name.trim()}${altNamesStr} - Price, Manufacturer & Supplier in India | Unique Engineering — uecivil.com`;
        const description = `Buy ${product.name.trim()}${altAlsoKnown} at best price across India (${PAN_INDIA_CITIES}) from Unique Engineering. Quality equipment with GST invoice, warranty & calibration support. Call +91 90991 60391 | uecivil.com`;
        const canonical = `https://uecivil.com/products/${product.slug || product._id}`;
        const image = product.localImages?.[0]
            ? `https://uecivil.com${product.localImages[0]}`
            : (product.images?.[0] || 'https://uecivil.com/pwa-512x512.png');

        const keywords = [
            product.name.trim(),
            `${product.name.trim()} price in india`,
            `${product.name.trim()} price`,
            `${product.name.trim()} manufacturer india`,
            `${product.name.trim()} supplier india`,
            `${product.name.trim()} delhi mumbai bangalore chennai hyderabad pune`,
            `${product.name.trim()} gujarat ahmedabad`,
            ...altNames,
            ...productStandards,
            product.category,
            'Unique Engineering',
            'Unique Lab Instruments',
            'uecivil',
            'civil lab testing equipment india',
            'buy lab testing equipment pan india'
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
                q: `What is ${product.name.trim()} used for in civil engineering?`,
                a: product.description || `${product.name.trim()} (${standardsText}) is a precision ${product.category || 'civil engineering testing'} instrument supplied across India by Unique Engineering & Survey for quality control laboratories, RMC plants, construction sites, and infrastructure projects.`
            },
            {
                q: `Does ${product.name.trim()} comply with IS/ASTM standards and come with calibration & PAN-India delivery?`,
                a: `Yes. ${product.name.trim()} from Unique Engineering & Survey (uecivil.com) complies with ${standardsText}, includes manufacturer warranty, GST invoice, optional NABL calibration certificate support, and fast freight/courier dispatch across ${PAN_INDIA_CITIES}.`
            },
            {
                q: `How can I get the best price and quotation for ${product.name.trim()} in India?`,
                a: `Request an instant quotation online at ${canonical}, call or WhatsApp +91 90991 60391, or email info@uecivil.com for technical datasheets and PAN-India dispatch timelines.`
            }
        ];

        const offerObj = buildProductOfferSchema(product, canonical);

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
            breadcrumbItems.push({ "@type": "ListItem", "position": 4, "name": product.name.trim(), "item": canonical });
        } else {
            breadcrumbItems.push({ "@type": "ListItem", "position": 3, "name": product.name.trim(), "item": canonical });
        }

        const videoObjects = [
            ...(Array.isArray(product.localVideos) ? product.localVideos : [])
                .filter(Boolean)
                .map((vPath, idx) => ({
                    "@type": "VideoObject",
                    "name": `${product.name.trim()} Demo Video ${idx + 1}`,
                    "description": product.description || `${product.name.trim()} product demonstration by Unique Engineering, India`,
                    "thumbnailUrl": image,
                    "contentUrl": resolveMediaUrl(vPath),
                    "uploadDate": (product.createdAt ? new Date(product.createdAt) : new Date()).toISOString()
                })),
            ...(Array.isArray(product.videoLinks) ? product.videoLinks : [])
                .filter(v => v && String(v).trim())
                .map((vUrl, idx) => ({
                    "@type": "VideoObject",
                    "name": `${product.name.trim()} Video ${idx + 1}`,
                    "description": product.description || `${product.name.trim()} product demonstration by Unique Engineering, India`,
                    "thumbnailUrl": image,
                    "embedUrl": String(vUrl).trim(),
                    "uploadDate": (product.createdAt ? new Date(product.createdAt) : new Date()).toISOString()
                }))
        ];

        // Schema.org JSON-LD for Google AI & Rich Snippets
        const schema = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "Product",
                    "@id": `${canonical}#product`,
                    "name": product.name.trim(),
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
                },
                ...videoObjects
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
  <meta name="geo.region" content="IN" />
  <meta name="geo.placename" content="India" />
  <link rel="canonical" href="${canonical}" />
  <link rel="alternate" hreflang="en-IN" href="${canonical}" />
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1" />

  <!-- Open Graph / WhatsApp Preview -->
  <meta property="og:type" content="product" />
  <meta property="og:locale" content="en_IN" />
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
        <img src="${image}" alt="${escapeHtml(product.name.trim())} - Unique Engineering India" style="width:100%;max-height:400px;object-fit:contain;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;" />
      </div>
      <div style="flex:1.2;min-width:280px;">
        <h2 style="font-size:20px;color:#0f172a;">Description</h2>
        <p style="color:#475569;font-size:15px;">${escapeHtml(product.description || 'Civil engineering laboratory testing instrument engineered for precision, durability, and compliance with IS, BS, and ASTM testing standards across India.')}</p>
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px;margin:16px 0;">
          <p style="margin:0;color:#166534;font-weight:700;font-size:14px;">✓ PAN-India Delivery &amp; Support</p>
          <p style="margin:6px 0 0;color:#15803d;font-size:13px;"><strong>PAN-India Delivery:</strong> Fast freight &amp; courier dispatch across ${escapeHtml(PAN_INDIA_CITIES)}.</p>
          <p style="margin:4px 0 0;color:#15803d;font-size:13px;">GST Invoice · Manufacturer Warranty · Calibration Support</p>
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
        const products = await Product.find(query, '_id name slug category').sort({ createdAt: -1 }).limit(500).lean();

        const title = meta
            ? `${meta.title} Manufacturer & Supplier in India | Unique Engineering — uecivil.com`
            : 'Civil Engineering Lab Testing Instruments & Survey Equipment India | Unique Engineering — uecivil.com';
        const description = meta
            ? `Buy certified ${meta.title} across India (${PAN_INDIA_CITIES}) from Unique Engineering. IS/ASTM compliant instruments with warranty, GST invoice & NABL calibration support.`
            : `Browse Compression Testing Machines, Concrete, Soil, Aggregate & Bitumen Lab Testing Equipment, Auto Levels, Total Stations and Construction Machinery with PAN-India delivery (${PAN_INDIA_CITIES}) at uecivil.com.`;
        const canonical = meta ? `https://uecivil.com/products?category=${categorySlug}` : 'https://uecivil.com/products';

        const listHtml = products.map(p => {
            const slug = p.slug || p._id;
            return `<li><a href="https://uecivil.com/products/${escapeHtml(slug)}">${escapeHtml(p.name)}</a>${p.category ? ` (${escapeHtml(p.category)})` : ''}</li>`;
        }).join('\n    ');

        const panIndiaBanner = `
<section style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px;margin:16px 0;">
  <p style="margin:0;color:#166534;font-weight:700;">PAN-India Supply &amp; IS / BS / ASTM Standards Compliance</p>
  <p style="margin:6px 0 0;color:#15803d;font-size:14px;">Dispatched from Ahmedabad across ${escapeHtml(PAN_INDIA_CITIES)}. All instruments include GST invoice, manufacturer warranty, and optional NABL calibration certificates.</p>
</section>`;

        const html = renderBasicSeoPage({
            title,
            description,
            canonical,
            heading: meta ? `${meta.title} — India` : 'Civil Lab Testing Instruments & Survey Equipment — India',
            bodyHtml: `<p>${escapeHtml(description)}</p>${panIndiaBanner}<ul>${listHtml}</ul>`,
            geoRegion: 'IN',
            geoPlacename: 'India',
            schema: {
                "@context": "https://schema.org",
                "@type": "CollectionPage",
                "name": title,
                "url": canonical,
                "description": description,
                "areaServed": {
                    "@type": "Country",
                    "name": "India"
                }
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
 * Fuzzy Search SSR Page for Googlebot Sitelinks SearchAction (/products?search=...)
 */
async function renderProductsSearchPage(searchQuery, categorySlug, res) {
    try {
        const meta = categorySlug ? CATEGORY_META[categorySlug] : null;
        const query = { category: { $exists: true, $type: 'string', $nin: ['', 'undefined', 'null'] } };
        if (meta) {
            query.category = meta.dbMatch;
        }
        const candidates = await Product.find(
            query,
            '_id name slug category alternativeNames description details localImages images sellingPriceStart'
        ).sort({ createdAt: -1 }).lean();

        const ranked = fuzzySearchProductsList(candidates, searchQuery, { limit: 25, minScore: 0.42 });
        const cleanQuery = String(searchQuery || '').trim();
        const canonical = meta ? `https://uecivil.com/products?category=${categorySlug}` : 'https://uecivil.com/products';

        const title = `${cleanQuery} — Civil Lab & Survey Equipment India | Unique Engineering — uecivil.com`;
        const description = ranked.length > 0
            ? `Found ${ranked.length} matching products for "${cleanQuery}" from Unique Engineering, India: ${ranked.slice(0, 4).map(r => r.product.name.trim()).join(', ')}. PAN-India delivery & GST invoice.`
            : `Browse civil engineering lab testing instruments & survey equipment across India at uecivil.com.`;

        const listHtml = ranked.length > 0
            ? `<ul>${ranked.map(({ product }) => {
                const slug = product.slug || product._id;
                const alts = Array.isArray(product.alternativeNames) && product.alternativeNames.filter(Boolean).length > 0
                    ? ` — Also known as: ${escapeHtml(product.alternativeNames.filter(Boolean).join(', '))}`
                    : '';
                return `<li><a href="https://uecivil.com/products/${escapeHtml(slug)}"><strong>${escapeHtml(product.name.trim())}</strong></a>${product.category ? ` (${escapeHtml(product.category)})` : ''}${alts}</li>`;
            }).join('\n')}</ul>`
            : `<p>No exact match for "${escapeHtml(cleanQuery)}". <a href="https://uecivil.com/products">Browse all Civil Lab &amp; Survey Equipment</a>.</p>`;

        const schema = {
            "@context": "https://schema.org",
            "@type": "SearchResultsPage",
            "name": title,
            "url": `https://uecivil.com/products?search=${encodeURIComponent(cleanQuery)}`,
            "mainEntity": {
                "@type": "ItemList",
                "itemListElement": ranked.map(({ product }, idx) => ({
                    "@type": "ListItem",
                    "position": idx + 1,
                    "name": product.name.trim(),
                    "url": `https://uecivil.com/products/${product.slug || product._id}`
                }))
            }
        };

        const html = renderBasicSeoPage({
            title,
            description,
            canonical,
            heading: `Search Results for "${cleanQuery}" — India`,
            bodyHtml: `<p>${escapeHtml(description)}</p>${listHtml}`,
            geoRegion: 'IN',
            geoPlacename: 'India',
            schema
        });

        res.set('Content-Type', 'text/html; charset=utf-8');
        res.set('Cache-Control', 'public, max-age=900');
        return res.send(html);
    } catch (err) {
        console.error('Error in renderProductsSearchPage:', err);
        return res.status(500).send('Error rendering product search results');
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

    // 2. Products index, fuzzy search (?search=), & category query URLs (fix ?category=undefined)
    if (/^\/(?:products|product)$/i.test(normalizedPath)) {
        const rawCat = req.query.category ? String(req.query.category).trim().toLowerCase() : '';
        if (rawCat === 'undefined' || rawCat === 'null') {
            return res.redirect(301, 'https://uecivil.com/products');
        }
        const searchQuery = req.query.search || req.query.q;
        if (searchQuery && String(searchQuery).trim()) {
            return renderProductsSearchPage(String(searchQuery).trim(), CATEGORY_META[rawCat] ? rawCat : '', res);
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
            geoRegion: 'IN',
            geoPlacename: 'India',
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
            geoRegion: 'IN',
            geoPlacename: 'India',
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
            title: 'Unique Lab Instruments — Civil Engineering Testing Equipment India | uecivil.com',
            description: 'Explore Unique Lab Instruments catalog for concrete, soil, aggregate, bitumen testing equipment and survey instruments across India.',
            heading: 'Unique Lab Instruments — Equipment Catalog India',
            geoRegion: 'IN',
            geoPlacename: 'India'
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
            geoRegion: staticMeta.geoRegion || 'IN-GJ',
            geoPlacename: staticMeta.geoPlacename || 'Ahmedabad, Gujarat, India',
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

