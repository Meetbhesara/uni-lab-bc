/**
 * migrate_slugs.js
 * Standalone migration script to generate SEO slugs for all existing products in MongoDB.
 * Run anytime with: node migrate_slugs.js
 */

require('dotenv').config();
const mongoose = require('mongoose');
const { ensureProductSlugs } = require('./src/utils/slugify');
const Product = require('./src/models/Product');

async function runMigration() {
    try {
        console.log('----------------------------------------------------');
        console.log('🚀 Starting SEO Slug Migration for Products...');
        console.log('----------------------------------------------------');

        if (!process.env.MONGO_URL) {
            console.error('❌ MONGO_URL not found in .env file!');
            process.exit(1);
        }

        console.log('Connecting to database...');
        await mongoose.connect(process.env.MONGO_URL, {
            useNewUrlParser: true,
            useUnifiedTopology: true
        });
        console.log('✅ Connected to MongoDB.');

        // Run automatic slug assignment for products missing slugs
        await ensureProductSlugs();

        // Print stats
        const total = await Product.countDocuments();
        const withSlug = await Product.countDocuments({ slug: { $exists: true, $ne: '' } });

        console.log('----------------------------------------------------');
        console.log(`📊 Total Products in Database: ${total}`);
        console.log(`✅ Products with SEO Slugs:    ${withSlug}`);
        console.log('----------------------------------------------------');

        // Sample 5 products
        const sample = await Product.find({}, 'name slug alternativeNames').limit(5).lean();
        console.log('Sample verified products:');
        sample.forEach((p, i) => {
            console.log(` ${i + 1}. ${p.name}`);
            console.log(`    ↳ Slug: https://uecivil.com/products/${p.slug}`);
            if (p.alternativeNames && p.alternativeNames.length > 0) {
                console.log(`    ↳ Also accessible via alt names: [${p.alternativeNames.join(', ')}]`);
            }
        });
        console.log('----------------------------------------------------');
        console.log('🎉 Migration completed successfully!');

        await mongoose.disconnect();
        process.exit(0);
    } catch (err) {
        console.error('❌ Migration failed:', err.message);
        process.exit(1);
    }
}

runMigration();

