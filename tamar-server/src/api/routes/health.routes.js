/**
 * Health HTTP entry points
 *
 * GET /api/health
 * GET /api/health/ready
 */
const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const controller = require('../controllers/HealthController.js');

const router = Router();

router.get('/', controller.alive);
router.get('/ready', asyncHandler(controller.ready));

module.exports = router;
