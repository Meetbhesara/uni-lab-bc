const express = require('express');
const router = express.Router();
const auth = require('../middlewares/auth');
const verifyAdmin = require('../middlewares/verifyAdmin');
const {
    getDailySchedule,
    getScheduleAdmins,
    saveDailySchedule,
} = require('../controllers/dailyScheduleController');

router.get('/admins', auth, verifyAdmin, getScheduleAdmins);
router.get('/', auth, verifyAdmin, getDailySchedule);
router.put('/', auth, verifyAdmin, saveDailySchedule);

module.exports = router;
