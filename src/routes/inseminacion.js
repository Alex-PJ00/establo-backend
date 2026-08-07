const express = require('express');
const router = express.Router();
const inseminacionController = require('../controllers/inseminacionController');

router.get('/', inseminacionController.obtenerTodos);
router.get('/:id', inseminacionController.obtenerPorId);
router.post('/', inseminacionController.crear);
router.put('/:id', inseminacionController.actualizar);
router.delete('/:id', inseminacionController.eliminar);

module.exports = router;
