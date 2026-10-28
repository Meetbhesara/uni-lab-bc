const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

let browserInstance = null;
let browserPromise = null;

// Universal NAS & Local Storage Path Resolver (Preserves all local and NAS paths)
const getUploadRootDir = () => {
    if (process.env.USE_NAS === 'true') {
        return process.env.NAS_BASE_PATH || '/app/storage';
    }
    if (process.env.LOCAL_BASE_PATH) {
        return path.isAbsolute(process.env.LOCAL_BASE_PATH)
            ? process.env.LOCAL_BASE_PATH
            : path.join(process.cwd(), process.env.LOCAL_BASE_PATH);
    }
    return path.join(process.cwd(), 'uploads');
};

const resolveLocalFilePath = (filePathOrUrl) => {
    if (!filePathOrUrl || typeof filePathOrUrl !== 'string') return null;

    if (path.isAbsolute(filePathOrUrl) && fs.existsSync(filePathOrUrl)) {
        return filePathOrUrl;
    }

    let relativePath = filePathOrUrl.trim();
    if (relativePath.startsWith('http://') || relativePath.startsWith('https://')) {
        try {
            const urlObj = new URL(relativePath);
            relativePath = urlObj.pathname;
        } catch (e) {
            relativePath = relativePath.replace(/^https?:\/\/[^\/]+/, '');
        }
    }

    let cleanedPath = relativePath
        .replace(/^\/?api\/uploads\/?/, '')
        .replace(/^\/?uploads\/?/, '')
        .replace(/^\//, '');

    try {
        cleanedPath = decodeURIComponent(cleanedPath);
    } catch (e) {}

    const uploadRootDir = getUploadRootDir();

    const candidates = [
        path.join(uploadRootDir, cleanedPath),
        path.join(uploadRootDir, 'catalogs', cleanedPath),
        path.join(uploadRootDir, 'products', cleanedPath),
        path.join(process.cwd(), 'uploads', cleanedPath),
        path.join(process.cwd(), 'uploads', 'catalogs', cleanedPath),
        path.join(process.cwd(), 'uploads', 'products', cleanedPath),
        path.join(process.cwd(), cleanedPath),
        path.join('/app/storage', cleanedPath),
        path.join('/app/storage', 'catalogs', cleanedPath),
        path.join('/app/storage', 'products', cleanedPath),
        path.join(__dirname, '../../uploads', cleanedPath),
        path.join(__dirname, '../../uploads/catalogs', cleanedPath),
        path.join(__dirname, '../../uploads/products', cleanedPath)
    ];

    for (const cand of candidates) {
        if (cand && fs.existsSync(cand)) {
            return cand;
        }
    }

    return null;
};

/**
 * Pre-inlines all images in the HTML string to Base64 data URIs.
 * This ensures Puppeteer loads images instantly with 0ms network latency,
 * prevents missing/blank images, and completely preserves local/NAS paths.
 */
const inlineImagesAsBase64 = async (html) => {
    if (!html || typeof html !== 'string') return html;

    const imgRegex = /<img\s+([^>]*?)src=["']([^"']+)["']([^>]*?)>/gi;
    const matches = [...html.matchAll(imgRegex)];
    if (!matches.length) return html;

    let updatedHtml = html;
    for (const match of matches) {
        const fullTag = match[0];
        const beforeSrc = match[1];
        const src = match[2];
        const afterSrc = match[3];

        if (!src || src.startsWith('data:image/')) continue;

        try {
            let base64Data = null;
            let mimeType = 'image/jpeg';

            // 1. Check local / NAS filesystem
            const localFile = resolveLocalFilePath(src);
            if (localFile && fs.existsSync(localFile)) {
                const ext = path.extname(localFile).toLowerCase();
                if (ext === '.png') mimeType = 'image/png';
                else if (ext === '.webp') mimeType = 'image/webp';
                else if (ext === '.svg') mimeType = 'image/svg+xml';
                else if (ext === '.gif') mimeType = 'image/gif';
                else mimeType = 'image/jpeg';

                const buf = fs.readFileSync(localFile);
                base64Data = `data:${mimeType};base64,${buf.toString('base64')}`;
            } else if (src.startsWith('http://') || src.startsWith('https://')) {
                // 2. Remote URL (e.g., UPI payment QR code, Cloudinary, CDN) using native fetch
                try {
                    const cleanUrl = src.replace(/&amp;/g, '&');
                    const controller = new AbortController();
                    const timeoutId = setTimeout(() => controller.abort(), 2500);
                    const resp = await fetch(cleanUrl, { signal: controller.signal });
                    clearTimeout(timeoutId);
                    if (resp && resp.ok) {
                        const arrayBuf = await resp.arrayBuffer();
                        const contentType = resp.headers.get('content-type') || 'image/png';
                        const b64 = Buffer.from(arrayBuf).toString('base64');
                        base64Data = `data:${contentType};base64,${b64}`;
                    }
                } catch (_) {
                    // If remote fetch fails or times out, keep original src for Puppeteer fallback
                }
            }

            if (base64Data) {
                const newTag = `<img ${beforeSrc}src="${base64Data}"${afterSrc}>`;
                updatedHtml = updatedHtml.replace(fullTag, newTag);
            }
        } catch (err) {
            console.error(`[pdfGenerator] Error inlining image "${src}":`, err.message);
        }
    }

    return updatedHtml;
};

/**
 * Returns a shared, singleton Puppeteer browser instance.
 * Automatically re-launches Chromium if disconnected or crashed.
 */
const getBrowser = async () => {
    if (browserInstance && browserInstance.isConnected()) {
        return browserInstance;
    }

    if (browserPromise) {
        return browserPromise;
    }

    browserPromise = (async () => {
        try {
            console.log('[pdfGenerator] Launching shared Puppeteer browser instance...');
            const browser = await puppeteer.launch({
                headless: 'new',
                args: [
                    '--no-sandbox',
                    '--disable-setuid-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-accelerated-2d-canvas',
                    '--no-first-run',
                    '--no-zygote',
                    '--disable-gpu',
                    '--disable-speech-api',
                    '--disable-background-networking',
                    '--disable-background-timer-throttling',
                    '--disable-backgrounding-occluded-windows',
                    '--disable-breakpad',
                    '--disable-component-extensions-with-background-pages',
                    '--disable-extensions',
                    '--disable-ipc-flooding-protection',
                    '--disable-renderer-backgrounding',
                    '--disable-sync'
                ]
            });

            browser.on('disconnected', () => {
                console.warn('[pdfGenerator] Shared browser instance disconnected. Resetting...');
                browserInstance = null;
                browserPromise = null;
            });

            browserInstance = browser;
            console.log('[pdfGenerator] Shared browser instance ready.');
            return browser;
        } catch (err) {
            console.error('[pdfGenerator] Failed to launch Puppeteer browser:', err);
            browserPromise = null;
            throw err;
        }
    })();

    return browserPromise;
};

/**
 * High-performance PDF generation from HTML string.
 * Uses shared browser tab pool and smart Base64 image inlining for instant rendering.
 *
 * @param {string} htmlContent - Pre-rendered HTML markup
 * @param {string} outputPath - Absolute path to save the generated PDF file
 * @param {object} [options] - PDF formatting options
 */
const generatePDFFromHTML = async (htmlContent, outputPath, options = {}) => {
    const startTime = Date.now();
    let page = null;
    try {
        const browser = await getBrowser();
        page = await browser.newPage();

        // 1. Fast inlining of images to Base64 (0ms latency for NAS/local disk)
        const processedHtml = await inlineImagesAsBase64(htmlContent);

        // 2. Set page content rapidly
        await page.setContent(processedHtml, {
            waitUntil: options.waitUntil || 'domcontentloaded',
            timeout: options.timeout || 10000
        });

        // 3. Verify images are rendered (instantaneous because Base64 is in-memory)
        await page.evaluate(() => {
            return Promise.race([
                Promise.all(
                    Array.from(document.images)
                        .filter(img => !img.complete)
                        .map(img => new Promise(resolve => {
                            img.onload = resolve;
                            img.onerror = resolve;
                        }))
                ),
                new Promise(resolve => setTimeout(resolve, 3000))
            ]);
        }).catch(() => {});

        // 4. Render PDF
        const pdfOptions = {
            path: outputPath,
            format: options.format || 'A4',
            printBackground: options.printBackground !== false,
            preferCSSPageSize: options.preferCSSPageSize !== false,
            margin: options.margin || undefined
        };

        await page.pdf(pdfOptions);
        const duration = Date.now() - startTime;
        console.log(`[pdfGenerator] PDF generated successfully in ${duration}ms at: ${outputPath}`);
        return outputPath;
    } catch (error) {
        console.error('[pdfGenerator] Error generating PDF from HTML:', error);
        throw error;
    } finally {
        if (page) {
            await page.close().catch(() => {});
        }
    }
};

module.exports = {
    getBrowser,
    generatePDFFromHTML,
    resolveLocalFilePath,
    inlineImagesAsBase64
};
