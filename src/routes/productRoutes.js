const express = require('express');
const router = express.Router();
const productController = require('../controllers/productController');
const verifyAdmin = require('../middlewares/verifyAdmin');
const upload = require('../middlewares/upload');

// Configure upload fields
const cpUpload = upload.fields([
    { name: 'images', maxCount: 50 },
    { name: 'pdf', maxCount: 1 },
    { name: 'photos', maxCount: 50 },
    { name: 'videos', maxCount: 50 }
]);

router.get('/', productController.getProducts);
router.get('/fuzzy-search', productController.fuzzySearchProducts);
router.get('/subcategories', productController.getSubcategories);
router.get('/count', productController.getProductCount);
router.get('/slug/:slug', productController.getProductBySlug);
router.get('/:id', productController.getProductById);

const auth = require('../middlewares/auth');

router.post('/subcategories', auth, productController.saveSubcategories);
router.post('/', auth, verifyAdmin, cpUpload, productController.createProduct);
router.put('/:id', auth, verifyAdmin, cpUpload, productController.updateProduct);
router.delete('/:id', auth, verifyAdmin, productController.deleteProduct);

module.exports = router;
