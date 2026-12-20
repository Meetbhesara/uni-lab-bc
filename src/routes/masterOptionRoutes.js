const express = require('express');
const router = express.Router();
const auth = require('../middlewares/auth');
const verifySuperAdmin = require('../middlewares/verifySuperAdmin');
const {
    getMasterOptions,
    upsertMasterOption,
    hideMasterOption
} = require('../controllers/masterOptionController');

router.get('/', auth, getMasterOptions);
router.post('/', auth, upsertMasterOption);
router.delete('/', auth, verifySuperAdmin, hideMasterOption);

module.exports = router;
