const router = require('express').Router();
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const controller = require('../app/common/controller/settingController');
const db = require('../config/database');
const maintenanceStatus = require('../utils/maintenanceStatus');

router.use(authenticateToken, authorizeRoles('rm', 'admin', 'vendor_manager'));
// Return saved flags separately from effective status so editing company details
// cannot accidentally persist a schedule-derived maintenance flag.
router.get('/', async (_req, res, next) => {
  try {
    const [[settings]] = await db.execute('SELECT * FROM app_settings ORDER BY id ASC LIMIT 1');
    if (!settings) return res.status(404).json({ success: false, message: 'Settings not found' });
    res.json({ success: true, data: settings, effective_status: maintenanceStatus(settings) });
  } catch (error) { next(error); }
});
router.patch('/', controller.updateAppSettings);
module.exports = router;
