/**
 * cleanProductionProducts.js
 *
 * Safe production cleanup utility for the `products` collection.
 * - Default mode: DRY RUN (reads DB or --file, outputs preview report, makes ZERO writes).
 * - Apply mode (`--apply`): Saves full raw JSON backup to `backups/` first, then updates MongoDB safely.
 *
 * Usage:
 *   node scripts/cleanProductionProducts.js                 # Dry-run against MongoDB (.env MONGO_URL)
 *   node scripts/cleanProductionProducts.js --file p.json   # Dry-run against exported JSON / NDJSON file
 *   node scripts/cleanProductionProducts.js --apply         # Backup + apply updates to MongoDB
 */

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const LEGACY_SLUG_REDIRECTS = require('../src/utils/legacySlugRedirects').LEGACY_SLUG_REDIRECTS;
const {
    cleanSingleLine,
    cleanDescriptionText,
    dedupeStrings,
    dedupeMediaUrls,
    cleanDetailsObject,
    cleanSizesArray,
} = require('../src/utils/productSanitizer');

/**
 * Explicit cleanup rules keyed by existing slug (or fallback normalized name).
 * Fixes spelling, assigns missing categories, preserves legacy names in alternativeNames,
 * and replaces thin/gibberish descriptions.
 */
const EXPLICIT_PRODUCT_FIXES = {
    'aggregate-impect-velus': {
        name: 'Aggregate Impact Value Apparatus (AIV)',
        slug: 'aggregate-impact-value-apparatus',
        addAltNames: ['Aggregate Impact Value Tester', 'AIV Apparatus'],
        richDescriptionIfThin: null,
    },
    'lose-angeles-brande-moter': {
        name: 'Los Angeles Abrasion Testing Machine',
        slug: 'los-angeles-abrasion-testing-machine',
        addAltNames: ['LA Abrasion Testing Machine', 'Los Angeles Abrasion Value Apparatus', 'LAA Machine'],
    },
    'thedolight-digital': {
        name: 'Digital Theodolite',
        slug: 'digital-theodolite',
        addAltNames: ['Electronic Digital Theodolite', 'Theodolite Survey Instrument'],
    },
    'thedolight-digital-1': {
        name: 'Digital Theodolite (Sokkia)',
        slug: 'digital-theodolite-sokkia',
        addAltNames: ['Sokkia Digital Theodolite 2 Sec', 'Sokkia Theodolite'],
        overrideDescription: 'Sokkia Digital Theodolite with 2-second angular accuracy, dual-side LCD display, optical plummet, and heavy-duty tripod stand for precision land surveying, construction layout, and angle measurement across India.',
    },
    'prisem': {
        name: 'Surveying Prism Set (Single Prism)',
        slug: 'surveying-prism',
        addAltNames: ['Total Station Prism', 'Big Prism', 'Survey Target Prism'],
    },
    'mini-pricem': {
        name: 'Mini Prism with 5-Rod Pole Set',
        slug: 'mini-prism',
        addAltNames: ['Mini Prism Set', 'Leica Type Mini Prism'],
    },
    'prisem-pole': {
        name: 'Surveying Prism Pole (2.5 Meter)',
        slug: 'prism-pole',
        addAltNames: ['Prism Pole 2.5m', 'Total Station Range Pole'],
    },
    'eleastic-recovery-mould': {
        name: 'Elastic Recovery Mould (IRC SP 53)',
        slug: 'elastic-recovery-mould',
        category: 'BITUMIN TESTING EQUPMENT',
        addAltNames: ['Bitumen Elastic Recovery Mould', 'Brass Elastic Recovery Mould'],
    },
    'loss-on-heating-test-oven': {
        category: 'BITUMIN TESTING EQUPMENT',
        addAltNames: ['Thin Film Oven Bitumen', 'Bitumen Loss on Heating Oven'],
    },
    'bod-cod-incubators': {
        name: 'BOD / COD Incubator',
        category: 'SOIL TESTING EQUIPMENT',
        addAltNames: ['BOD Incubator', 'Laboratory Cooling Incubator'],
    },
    'asphalt-ignition-oven': {
        name: 'Asphalt Ignition Oven (Binder Content Furnace)',
        category: 'BITUMIN TESTING EQUPMENT',
        addAltNames: ['Asphalt Content Furnace', 'Bitumen Binder Ignition Oven'],
        overrideDescription: 'Asphalt Ignition Oven (Binder Content Furnace) with integrated internal balance for accurate, clean determination of bitumen and asphalt binder content in hot mix paving samples per ASTM D6307 and AASHTO T308.',
    },
    'seive-shekhar-8-inch': {
        name: 'Sieve Shaker 8 Inch (200mm Motorized)',
        slug: 'sieve-shaker-8-inch',
        addAltNames: ['Sieve Shaker 200mm Dia', 'Motorized Sieve Shaker'],
    },
    'sieve-shekar-hand-operated': {
        name: 'Sieve Shaker (Hand Operated)',
        slug: 'sieve-shaker-hand-operated',
        addAltNames: ['Manual Sieve Shaker', 'Hand Driven Sieve Shaker'],
    },
    'sieve-shekar-digital-18-inch': {
        name: 'Sieve Shaker Digital 18 Inch (450mm)',
        slug: 'sieve-shaker-digital-18-inch',
        addAltNames: ['Sieve Shaker 450mm Dia Digital', 'Heavy Duty Sieve Shaker 18 Inch'],
    },
    'seive-shekhar-8-inch-200-dia': {
        name: 'Sieve Shaker 8 Inch (200mm Dia)',
        slug: 'sieve-shaker-8-inch-200mm-dia',
        addAltNames: ['Motorized Sieve Shaker 200mm'],
    },
    'vaccum-pump': {
        name: 'Oil-Free Vacuum Pump (Rocker 300)',
        slug: 'vacuum-pump',
        addAltNames: ['Laboratory Vacuum Pump', 'Rocker 300 Vacuum Pump'],
    },
    'consoildation-app': {
        name: 'Consolidation Test Apparatus (Three Gang)',
        slug: 'consolidation-apparatus',
        addAltNames: ['Soil Consolidation Apparatus', 'Oedometer Consolidation Test Machine'],
    },
    'temping-rod': {
        name: 'Tamping Rod (16mm x 600mm Steel)',
        slug: 'tamping-rod',
        addAltNames: ['Slump Cone Tamping Rod', 'Concrete Tamping Rod IS 1199'],
    },
    'le-chtler-mould': {
        name: 'Le Chatelier Mould (Cement Soundness Test)',
        slug: 'le-chatelier-mould',
        addAltNames: ['Le Chatelier Apparatus', 'Cement Soundness Mould IS 4031'],
    },
    'spechulla': {
        name: 'Laboratory Spatula (Stainless Steel)',
        slug: 'laboratory-spatula',
        addAltNames: ['Lab Spatula', 'Soil Mixing Spatula'],
        overrideDescription: 'Stainless steel civil engineering laboratory spatula used for mixing soil, cement paste, mortar, and aggregate samples during liquid limit, plastic limit, and consistency testing.',
    },
    'infrated-thermometer': {
        name: 'Infrared Thermometer (Non-Contact IR Gun)',
        slug: 'infrared-thermometer',
        addAltNames: ['IR Thermometer', 'Bitumen Temperature Gun'],
    },
    'mesuring-tape': {
        name: 'Freemans Measuring Tape (3m to 50m)',
        slug: 'measuring-tape',
        addAltNames: ['Survey Measuring Tape', 'Steel & Fiberglass Measuring Tape'],
    },
    'surving-accessories': {
        name: 'Land Surveying Accessories Kit',
        slug: 'surveying-accessories',
        addAltNames: ['Total Station Accessories', 'Survey Field Accessories'],
    },
    'enamal-tray-450x300-mm': {
        name: 'Enamel Tray (450 x 300 mm)',
        slug: 'enamel-tray-450x300-mm',
        addAltNames: ['Laboratory Enamel Tray 450x300mm'],
    },
    'enamal-tray-600x400-mm': {
        name: 'Enamel Tray (600 x 400 mm)',
        slug: 'enamel-tray-600x400-mm',
        addAltNames: ['Laboratory Enamel Tray 600x400mm'],
    },
    'enamal-tray-300-x300-mm': {
        name: 'Enamel Tray (300 x 300 mm)',
        slug: 'enamel-tray-300x300-mm',
        addAltNames: ['Laboratory Enamel Tray 300x300mm'],
    },
    'enamal-tray-230-x190-mm': {
        name: 'Enamel Tray (230 x 190 mm)',
        slug: 'enamel-tray-230x190-mm',
        addAltNames: ['Laboratory Enamel Tray 230x190mm'],
        overrideDescription: 'Laboratory Enamel Sample Tray (230 x 190 mm / 9 x 7 inch) with chemical-resistant vitreous enamel coating for mixing, drying, and handling soil, cement, and aggregate samples in civil testing laboratories.',
    },
    'mars-cone-funnel-with-beker-pvc': {
        name: 'Marsh Cone Funnel with Beaker (ABS Plastic / PVC)',
        slug: 'marsh-cone-funnel-with-beaker-pvc',
        addAltNames: ['Marsh Funnel Viscometer', 'Mud Viscosity Marsh Cone'],
    },
    'grander-machine': {
        name: 'Angle Grinder Machine (Bosch GWS 800)',
        slug: 'angle-grinder-machine-bosch',
        addAltNames: ['Bosch GWS 800 Grinder', '4 Inch Angle Grinder'],
    },
    'cutter-machi-kpt-marble': {
        name: 'Marble & Tile Cutter Machine (Bosch)',
        slug: 'marble-tile-cutter-machine-bosch',
        addAltNames: ['Bosch Marble Cutter 125mm', 'Concrete & Tile Cutter'],
    },
    'safty-jacket-green': {
        name: 'Reflective Safety Jacket (Green)',
        slug: 'safety-jacket-green',
        addAltNames: ['High Visibility Safety Vest Green'],
    },
    'safty-jacket-orange': {
        name: 'Reflective Safety Jacket (Orange)',
        slug: 'safety-jacket-orange',
        addAltNames: ['High Visibility Safety Vest Orange'],
    },
    'safty-shoes-labour': {
        name: 'Industrial Safety Shoes (Labour)',
        slug: 'safety-shoes-labour',
        addAltNames: ['Construction Safety Shoes', 'Steel Toe Work Shoes'],
    },
    'safty-shoes-eng-jamma': {
        name: 'Safety Shoes (Engineer Jamma)',
        slug: 'safety-shoes-engineer-jamma',
        addAltNames: ['Jamma Safety Shoes', 'Engineer Site Safety Boots'],
    },
    'gum-boot-steel-tde': {
        name: 'Gum Boot (Steel Toe ISI)',
        slug: 'gum-boot-steel-toe',
        addAltNames: ['Udyogi Steel Toe Gumboot', 'Construction Waterproof Boots'],
    },
    'ctm-machine-1000-kn-hand-op-piler-type': {
        name: 'CTM Machine 1000 kN Hand Operated (Pillar Type)',
        slug: 'ctm-machine-1000-kn-hand-operated-pillar-type',
        addAltNames: ['Compression Testing Machine 1000 kN Manual Pillar Type', 'Cube Testing Machine 1000 kN'],
    },
    'ctm-machine-1000-kn-hand-opchenall-type': {
        name: 'CTM Machine 1000 kN Hand Operated (Channel Type)',
        slug: 'ctm-machine-1000-kn-hand-operated-channel-type',
        addAltNames: ['Compression Testing Machine 1000 kN Manual Channel Type'],
    },
    'ctm-machine-digital-1000kn-chenal-type': {
        name: 'CTM Machine 1000 kN Digital (Channel Type)',
        slug: 'ctm-machine-1000-kn-digital-channel-type',
        addAltNames: ['Digital Compression Testing Machine 1000 kN Channel Type'],
    },
    'ctm-machine-1500-kn-autometic': {
        name: 'CTM Machine 1500 kN (Automatic)',
        slug: 'ctm-machine-1500-kn-automatic',
        addAltNames: ['Automatic Compression Testing Machine 1500 kN'],
    },
    'ctm-machine-2000-kn-autometic': {
        name: 'CTM Machine 2000 kN (Automatic)',
        slug: 'ctm-machine-2000-kn-automatic',
        addAltNames: ['Automatic Compression Testing Machine 2000 kN'],
    },
    'ctm-machine-1500-kn-hand-opchenall-type': {
        name: 'CTM Machine 1500 kN Hand Operated (Channel Type)',
        slug: 'ctm-machine-1500-kn-hand-operated-channel-type',
        addAltNames: ['Compression Testing Machine 1500 kN Manual'],
    },
    'ctm-machine-1200-kn-hand-opchenall-type': {
        name: 'CTM Machine 1200 kN Hand Operated (Channel Type)',
        slug: 'ctm-machine-1200-kn-hand-operated-channel-type',
        addAltNames: ['Compression Testing Machine 1200 kN Manual'],
    },
    'ctm-machine-1000kn-semi-autometic': {
        name: 'CTM Machine 1000 kN (Semi-Automatic)',
        slug: 'ctm-machine-1000-kn-semi-automatic',
        addAltNames: ['Semi Automatic Compression Testing Machine 1000 kN'],
    },
    'ctm-machine-1000kn-fully-autometic': {
        name: 'CTM Machine 1000 kN (Fully Automatic)',
        slug: 'ctm-machine-1000-kn-fully-automatic',
        addAltNames: ['Fully Automatic Compression Testing Machine 1000 kN'],
    },
    'ctm-machine-1500-kn-hand-opp': {
        name: 'CTM Machine 1500 kN (Hand Operated)',
        slug: 'ctm-machine-1500-kn-hand-operated',
        addAltNames: ['Manual Compression Testing Machine 1500 kN'],
    },
    'needle-vibrator-disel': {
        name: 'Concrete Needle Vibrator (Diesel)',
        slug: 'needle-vibrator-diesel',
        addAltNames: ['Diesel Engine Concrete Vibrator 5 HP'],
    },
    'needle-vibretor-40mm': {
        name: 'Concrete Vibrator Needle (40mm x 6m)',
        slug: 'vibrator-needle-40mm',
        addAltNames: ['40mm Poker Vibrator Shaft'],
    },
    'needle-vibretor-60-mm': {
        name: 'Concrete Vibrator Needle (60mm x 6m)',
        slug: 'vibrator-needle-60mm',
        addAltNames: ['60mm Poker Vibrator Shaft'],
    },
    'needle-vibretor-80-mm': {
        name: 'Concrete Vibrator Needle (80mm x 6m)',
        slug: 'vibrator-needle-80mm',
        addAltNames: ['80mm Poker Vibrator Shaft'],
    },
    'concret-permeability-test-apparatus': {
        name: 'Concrete Permeability Test Apparatus',
        slug: 'concrete-permeability-test-apparatus',
        addAltNames: ['Concrete Water Permeability Apparatus'],
    },
    'aggregate-crushing-value-aparatus': {
        name: 'Aggregate Crushing Value Apparatus',
        slug: 'aggregate-crushing-value-apparatus',
        addAltNames: ['ACV Test Apparatus IS 2386'],
    },
    'calcium-carbide-bottal-for-rmm': {
        name: 'Calcium Carbide Bottle for Rapid Moisture Meter',
        slug: 'calcium-carbide-bottle-for-rmm',
        addAltNames: ['RMM Calcium Carbide Reagent Bottle'],
        overrideDescription: 'Calcium Carbide reagent bottle for Rapid Moisture Meter (RMM) soil moisture content testing on construction sites, road projects, and geotechnical laboratories.',
    },
    'leveling-stand-auto-level-singal-lock': {
        name: 'Tripod Levelling Stand (Auto Level Single Lock)',
        slug: 'leveling-stand-auto-level-single-lock',
        addAltNames: ['Auto Level Aluminum Tripod Stand'],
    },
    'tripod-ovell-with-double-lock-total-station': {
        name: 'Tripod Stand Oval with Double Lock (Total Station)',
        slug: 'tripod-oval-double-lock-total-station',
        addAltNames: ['Total Station Heavy Duty Tripod'],
    },
    'bar-cutting-machin-32mm': {
        name: 'Bar Cutting Machine (32mm)',
        slug: 'bar-cutting-machine-32mm',
        addAltNames: ['TMT Steel Bar Cutter 32mm'],
    },
    'bar-cutting-machin-40mm': {
        name: 'Bar Cutting Machine (40mm)',
        slug: 'bar-cutting-machine-40mm',
        addAltNames: ['TMT Steel Bar Cutter 40mm'],
    },
    'standard-sand-gard-i': {
        name: 'Standard Sand Grade I (Ennore Sand - IS 650)',
        slug: 'standard-sand-grade-1',
        addAltNames: ['Ennore Standard Sand Grade 1', 'Cement Testing Standard Sand'],
        overrideDescription: 'Standard Ennore Sand (Grade I) compliant with IS 650 for cement compressive strength testing, mortar cube preparation, and civil engineering quality control laboratories across India.',
    },
    'digital-penetro-meter': {
        name: 'Digital Bitumen Penetrometer',
        slug: 'digital-penetrometer',
        addAltNames: ['Digital Penetrometer IS 1203'],
    },
    'bitumen-extractor-hand-opp': {
        name: 'Bitumen Centrifuge Extractor (Hand Operated)',
        slug: 'bitumen-extractor-hand-operated',
        addAltNames: ['Manual Bitumen Extractor 1500g'],
    },
    'flexural-testing-machine-hand-opp': {
        name: 'Flexural Testing Machine (Hand Operated)',
        slug: 'flexural-testing-machine-hand-operated',
        addAltNames: ['Concrete Beam Flexure Testing Machine Manual 100 kN'],
    },
    'hot-plat': {
        name: 'Laboratory Hot Plate (8 Inch Thermostatic)',
        slug: 'laboratory-hot-plate',
        addAltNames: ['Electric Hot Plate 20cm Lab'],
    },
    'rodo-meter': {
        name: 'Road Measuring Wheel (Odometer / Rodo Meter)',
        slug: 'road-measuring-wheel-rodo-meter',
        addAltNames: ['Rodo Meter', 'Digital Distance Measuring Wheel'],
    },
    'proctor-compaction-app': {
        name: 'Proctor Compaction Apparatus (Standard & Heavy)',
        slug: 'proctor-compaction-apparatus',
        addAltNames: ['Proctor Compaction Mould and Rammer IS 2720'],
    },
    'swell-test-app': {
        name: 'Soil Swell Test Apparatus',
        slug: 'free-swell-test-apparatus',
        addAltNames: ['Swelling Pressure Test Apparatus IS 2720'],
    },
    'direct-shear-test-app': {
        name: 'Direct Shear Test Apparatus (Digital)',
        slug: 'direct-shear-test-apparatus',
        addAltNames: ['Soil Direct Shear Testing Machine'],
    },
    'motor-cube-vibrating-machine': {
        name: 'Mortar Cube Vibrating Machine',
        slug: 'mortar-cube-vibrating-machine',
        addAltNames: ['Cement Mortar Vibrating Machine IS 4031'],
    },
    'auto-level-sokkia-set-b-40-a': {
        overrideDescription: 'Complete Sokkia B40A Automatic Optical Level set including Sokkia B40A instrument, heavy-duty aluminum tripod stand, 5-meter levelling staff, plumb bob, and hard carrying case for construction and surveying across India.',
    },
    'auto-level-bosch-set': {
        overrideDescription: 'Bosch GOL 32D Automatic Optical Level complete set with 32x magnification telescope, aluminum tripod stand, 5-meter telescopic levelling staff, and protective carrying case for civil site levelling.',
    },
    'auto-level-sokkia-set-b-40': {
        overrideDescription: 'Sokkia B40 / B40A Automatic Optical Level complete set with 24x magnification, ±2.0 mm levelling accuracy, aluminum tripod stand, and levelling staff for surveying and construction across India.',
    },
    'cutter-machien-rod-cutter': {
        name: 'Rod Cutter Machine (Bosch)',
        slug: 'rod-cutter-bosch',
        addAltNames: ['Bosch Cut-Off Machine GCO 220', 'Steel Rod Cutting Machine', 'TMT Bar Chop Saw'],
    },
    'stainless-steels-scoop-1-kg': {
        name: 'Stainless Steel Scoop 1 kg',
        slug: 'stainless-steel-scoop-1-kg',
        addAltNames: ['Soil Sampling Scoop 1 kg', 'Stainless Steel Lab Scoop 1 kg'],
    },
    'stainless-steels-scoop-2kg': {
        name: 'Stainless Steel Scoop 2 kg',
        slug: 'stainless-steel-scoop-2-kg',
        addAltNames: ['Soil Sampling Scoop 2 kg', 'Stainless Steel Lab Scoop 2 kg'],
    },
    'core-cutter-dolley-with-hammer': {
        name: 'Core Cutter Dolly with Hammer',
        slug: 'core-cutter-dolly-with-hammer',
        addAltNames: ['Soil Core Cutter Dolly and Rammer IS 2720', 'Core Cutter Set 100mm'],
    },
    'core-cutter-dolley': {
        name: 'Core Cutter Dolly (100mm)',
        slug: 'core-cutter-dolly',
        addAltNames: ['Steel Core Cutter Driving Dolly', 'IS 2720 Core Cutter Dolly'],
    },
    'say-bolt-viscometer': {
        name: 'Saybolt Viscometer',
        slug: 'saybolt-viscometer',
        addAltNames: ['Standard Tar Viscometer', 'Bitumen Viscosity Test Apparatus IS 206'],
    },
    'concrete-moulds-vibrating-table-24x24': {
        name: 'Concrete Mould Vibrating Table (24 x 24 Inch)',
        slug: 'concrete-mould-vibrating-table-24x24',
        addAltNames: ['Concrete Cube Vibrating Table 600x600mm'],
    },
    'concrete-moulds-vibrating-table-1mt-x-1mt': {
        name: 'Concrete Mould Vibrating Table (1m x 1m)',
        slug: 'concrete-mould-vibrating-table-1m-x-1m',
        addAltNames: ['Concrete Cube Vibrating Table 1000x1000mm'],
    },
    'marshall-moulds-150mm': {
        name: 'Marshall Mould 150 mm (Modified Marshall)',
        addAltNames: ['Modified Marshall Compaction Mould 150mm', '6 Inch Marshall Bitumen Mould'],
        overrideDescription: '150 mm (6 inch) Modified Marshall Compaction Mould constructed from heavy-duty corrosion-resistant plated mild steel, complete with mould cylinder, detachable base plate, and top-filling collar for bituminous paving mix design per ASTM D5581.',
    },
    'flow-table-900-x-900-ms': {
        name: 'Flow Table 900 x 900 mm (Mild Steel)',
        addAltNames: ['Concrete Flow Table Apparatus 900x900mm', 'IS 9103 Flow Table'],
        overrideDescription: 'Flow Table Apparatus (900 x 900 mm, Mild Steel, powder coated) for testing concrete consistency and workability in RMC plants and civil QA/QC laboratories across India. Includes rigid hinged top plate, lifting handles, standard frustum cone mould, and hardwood tamping bar.',
    },
    'earth-compactor-petrol-honda': {
        name: 'Earth Compactor (Petrol Honda Engine)',
        addAltNames: ['Honda Petrol Plate Compactor'],
    },
    'sand-content-kit': {
        name: 'Sand Content Kit',
        overrideDescription: 'COMPLETE KIT: Sand Content Kit includes a clearly graduated glass sand content tube, 0.075mm (200 mesh) sieve cup, funnel, and 500 ml graduated wash bottle.\nPRECISION MEASUREMENT: Allows rapid, accurate determination of sand percentage in drilling fluids, bentonite slurry, and piling mud samples.\nDURABLE CARRY CASE: Stored in a sturdy protective carry case with operating instructions, cleaning brush, and microfiber cloth.',
    },
    'concret-permeability-test-apparatus': {
        name: 'Concrete Permeability Test Apparatus',
        slug: 'concrete-permeability-test-apparatus',
        addAltNames: ['Concrete Water Permeability Apparatus IS 3085'],
    },
    'dia-450mm-gi-50-mm': {
        name: 'DIA 450MM GI (50 MM)',
    },
};

/**
 * Distinct product IDs that intentionally share a similar base product title
 * (e.g. different suppliers, prices, variants, or models). These must NEVER be merged.
 */
const INTENTIONALLY_SEPARATE_PRODUCT_IDS = new Set([
    '69a151866cf3f348b3e4ac4f', // thedolight-digital
    '69a2e20ef0b3485d82dd8221', // thedolight-digital-1 (Sokkia)
    '69b3e8cf9d4e4d7a6dc35471', // rapid-moisture-meter
    '6a6c34dd922e2e90afe594a1', // rapid-moisture-meter-1
    '6a85822b06a770290337dc57', // freemans-measuring-tape-15-mtr
    '6a858d4e06a770290337ee9b', // freemans-measuring-tape-15-mtr-1
]);

const enrichThinSieveDescription = (name, desc) => {
    const clean = cleanDescriptionText(desc);
    if (!/^(test sieves( sieves)?|testing sieves)$/i.test(clean)) return clean;
    const sizeMatch = name.match(/\(([^)]+)\)/);
    const aperture = sizeMatch ? sizeMatch[1].trim() : 'standard aperture';
    return `${name} precision laboratory test sieve constructed with a heavy-duty Galvanized Iron (GI) frame of 450 mm diameter and ${aperture} aperture mesh. Ideal for coarse aggregate gradation and particle size distribution analysis per IS:2386 and IS:460 in highway, RMC, and civil QA/QC laboratories across India.`;
};

/**
 * Compute a safe, idempotent update patch for one product document.
 */
function computeProductCleanPatch(product) {
    const currentSlug = cleanSingleLine(product.slug || '').toLowerCase();
    const explicit = EXPLICIT_PRODUCT_FIXES[currentSlug] || {};

    const cleanName = explicit.name || cleanSingleLine(product.name);
    const cleanSlug = explicit.slug || currentSlug;
    const cleanCategory = explicit.category || cleanSingleLine(product.category);

    let cleanDesc = explicit.overrideDescription
        ? cleanDescriptionText(explicit.overrideDescription)
        : cleanDescriptionText(product.description);
    cleanDesc = enrichThinSieveDescription(cleanName, cleanDesc);

    const oldName = cleanSingleLine(product.name);
    const altSeed = [
        ...(Array.isArray(product.alternativeNames) ? product.alternativeNames : []),
        ...(explicit.addAltNames || []),
    ];
    // If product name changed materially, keep old recognizable name in alternativeNames unless it's pure typo junk
    if (explicit.name && oldName && oldName.toLowerCase() !== cleanName.toLowerCase()) {
        altSeed.push(oldName);
    }
    const cleanAltNames = dedupeStrings(altSeed).filter(
        alt => alt.toLowerCase() !== cleanName.toLowerCase()
    );

    const cleanDetails = cleanDetailsObject(product.details);
    const cleanImages = dedupeMediaUrls(product.images);
    const cleanLocalImages = dedupeMediaUrls(product.localImages);
    const cleanSizes = cleanSizesArray(product.sizes);

    const patch = {};
    if (cleanName !== product.name) patch.name = cleanName;
    if (cleanSlug && cleanSlug !== product.slug) patch.slug = cleanSlug;
    if (cleanCategory && cleanCategory !== product.category) patch.category = cleanCategory;
    if (cleanDesc !== product.description) patch.description = cleanDesc;

    const origAltJson = JSON.stringify(product.alternativeNames || []);
    if (JSON.stringify(cleanAltNames) !== origAltJson) patch.alternativeNames = cleanAltNames;

    const origDetails = product.details instanceof Map
        ? Object.fromEntries(product.details.entries())
        : product.details;
    if (JSON.stringify(cleanDetails || {}) !== JSON.stringify(origDetails || {})) {
        patch.details = cleanDetails;
    }

    if (JSON.stringify(cleanImages) !== JSON.stringify(product.images || [])) {
        patch.images = cleanImages;
    }
    if (JSON.stringify(cleanLocalImages) !== JSON.stringify(product.localImages || [])) {
        patch.localImages = cleanLocalImages;
    }
    if (Array.isArray(product.sizes) && JSON.stringify(cleanSizes) !== JSON.stringify(product.sizes)) {
        patch.sizes = cleanSizes;
    }

    return { patch, cleanName, cleanSlug, cleanCategory, cleanDesc };
}

const extractDocId = (rawId) => {
    if (!rawId) return '';
    if (typeof rawId === 'object' && rawId.$oid) return String(rawId.$oid);
    return String(rawId);
};

/**
 * Audit duplicates & suspicious numeric price values for manual review.
 */
function buildSafetyAudit(products) {
    const priceAnomalies = [];
    const nameBuckets = new Map();

    for (const p of products) {
        const docId = extractDocId(p._id);
        const start = Number(p.sellingPriceStart) || 0;
        const end = Number(p.sellingPriceEnd) || 0;
        const dealer = Number(p.dealerPrice) || 0;
        const purchase = Number(p.purchasePrice) || 0;

        if (start > 0 && end > 0 && (end > start * 5 || start > end * 2)) {
            priceAnomalies.push({
                _id: docId,
                name: cleanSingleLine(p.name),
                sellingPriceStart: start,
                sellingPriceEnd: end,
                reason: 'Large gap between sellingPriceStart and sellingPriceEnd (possible missing/extra zero)',
            });
        }
        if (start > 0 && purchase > start * 3) {
            priceAnomalies.push({
                _id: docId,
                name: cleanSingleLine(p.name),
                sellingPriceStart: start,
                purchasePrice: purchase,
                reason: 'purchasePrice is >3x sellingPriceStart',
            });
        }
        if (start > 0 && dealer > 0 && dealer < start * 0.2) {
            priceAnomalies.push({
                _id: docId,
                name: cleanSingleLine(p.name),
                sellingPriceStart: start,
                dealerPrice: dealer,
                reason: 'dealerPrice is <20% of sellingPriceStart',
            });
        }

        if (!INTENTIONALLY_SEPARATE_PRODUCT_IDS.has(docId)) {
            const { cleanName, cleanSlug } = computeProductCleanPatch(p);
            const normKey = cleanSingleLine(cleanName).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
            const bucket = nameBuckets.get(normKey) || [];
            bucket.push({ _id: docId, name: cleanName, slug: cleanSlug });
            nameBuckets.set(normKey, bucket);
        }
    }

    const potentialDuplicates = [];
    for (const [key, items] of nameBuckets.entries()) {
        if (items.length > 1) {
            potentialDuplicates.push({ normalizedName: key, items });
        }
    }

    return { priceAnomalies, potentialDuplicates };
}

function parseJsonOrNdjson(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return [];
    if (raw.startsWith('[')) {
        return JSON.parse(raw);
    }
    return raw
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => JSON.parse(line));
}

async function main() {
    const args = process.argv.slice(2);
    const applyMode = args.includes('--apply');
    const fileFlagIdx = args.indexOf('--file');
    const filePath = fileFlagIdx !== -1 ? args[fileFlagIdx + 1] : null;

    if (filePath && applyMode) {
        console.error('Error: --apply cannot be combined with --file. Use --apply only for live MongoDB.');
        process.exit(1);
    }

    const backupsDir = path.resolve(__dirname, '../backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

    let products = [];
    let mongoose = null;
    let Product = null;
    let referencedProductIds = new Set();

    if (filePath) {
        products = parseJsonOrNdjson(path.resolve(process.cwd(), filePath));
        console.log(`[cleanProductionProducts] Loaded ${products.length} products from file: ${filePath}`);
    } else {
        mongoose = require('mongoose');
        const connectDB = require('../src/configs/db');
        Product = require('../src/models/Product');
        await connectDB();

        products = await Product.find({}).lean();
        console.log(`[cleanProductionProducts] Loaded ${products.length} products from MongoDB.`);

        // Check references in Quotations, Invoices, and Carts before flagging duplicates
        try {
            const db = mongoose.connection.db;
            const collectionsToCheck = [
                { name: 'quotations', fields: ['items.product', 'items.productId'] },
                { name: 'invoices', fields: ['items.product', 'items.productId'] },
                { name: 'carts', fields: ['items.product', 'items.productId'] },
            ];
            for (const col of collectionsToCheck) {
                const exists = await db.listCollections({ name: col.name }).toArray();
                if (!exists.length) continue;
                const docs = await db.collection(col.name).find({}, { projection: { items: 1 } }).toArray();
                for (const d of docs) {
                    if (Array.isArray(d.items)) {
                        for (const item of d.items) {
                            const id = item?.product || item?.productId;
                            if (id) referencedProductIds.add(String(id));
                        }
                    }
                }
            }
        } catch (refErr) {
            console.warn('[cleanProductionProducts] Reference audit warning:', refErr.message);
        }
    }

    // Track target slugs to guarantee zero E11000 duplicate slug collisions
    const usedSlugs = new Set();
    const plannedUpdates = [];

    for (const p of products) {
        const { patch } = computeProductCleanPatch(p);

        let finalSlug = patch.slug || p.slug;
        if (finalSlug) {
            const baseSlug = String(finalSlug).toLowerCase().trim();
            let candidate = baseSlug;
            let suffix = 1;
            while (usedSlugs.has(candidate)) {
                candidate = `${baseSlug}-${suffix++}`;
            }
            usedSlugs.add(candidate);
            if (candidate !== p.slug) {
                patch.slug = candidate;
            } else {
                delete patch.slug;
            }
        }

        if (Object.keys(patch).length > 0) {
            plannedUpdates.push({
                _id: extractDocId(p._id),
                currentName: cleanSingleLine(p.name),
                currentSlug: p.slug || '',
                patch,
            });
        }
    }

    const audit = buildSafetyAudit(products);
    for (const dup of audit.potentialDuplicates) {
        dup.items = dup.items.map(it => ({
            ...it,
            referencedInTransactions: referencedProductIds.has(it._id),
        }));
    }

    const report = {
        mode: applyMode ? 'APPLY' : 'DRY_RUN',
        timestamp,
        totalProducts: products.length,
        productsToUpdate: plannedUpdates.length,
        legacySlugRedirectCount: Object.keys(LEGACY_SLUG_REDIRECTS).length,
        audit,
        plannedUpdates,
    };

    const previewPath = path.join(backupsDir, `cleanup-preview-${timestamp}.json`);
    fs.writeFileSync(previewPath, JSON.stringify(report, null, 2), 'utf8');

    console.log(`\n=== CLEANUP SUMMARY (${report.mode}) ===`);
    console.log(`Total products scanned : ${report.totalProducts}`);
    console.log(`Products with changes  : ${report.productsToUpdate}`);
    console.log(`Price anomalies flagged: ${audit.priceAnomalies.length}`);
    console.log(`Potential duplicates   : ${audit.potentialDuplicates.length}`);
    console.log(`Preview report saved   : ${previewPath}\n`);

    if (applyMode && Product) {
        const backupPath = path.join(backupsDir, `products-backup-${timestamp}.json`);
        fs.writeFileSync(backupPath, JSON.stringify(products, null, 2), 'utf8');
        console.log(`Raw MongoDB backup saved: ${backupPath}`);

        let updatedCount = 0;
        for (const item of plannedUpdates) {
            await Product.updateOne({ _id: item._id }, { $set: item.patch });
            updatedCount += 1;
        }
        try {
            const { invalidateSitemapCache } = require('../src/controllers/sitemapController');
            invalidateSitemapCache();
        } catch (e) { }
        console.log(`Successfully updated ${updatedCount} products in MongoDB.`);
    } else {
        console.log('Dry run complete. No database records were modified.');
        console.log('To apply these updates after reviewing the report, run:');
        console.log('  node scripts/cleanProductionProducts.js --apply');
    }

    if (mongoose) {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main().catch(err => {
        console.error('[cleanProductionProducts] Fatal error:', err);
        process.exit(1);
    });
}

module.exports = {
    cleanSingleLine,
    cleanDescriptionText,
    computeProductCleanPatch,
    buildSafetyAudit,
};
