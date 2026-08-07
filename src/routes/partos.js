const express = require('express');
const router = express.Router();
const partosController = require('../controllers/partosController');

router.get('/', partosController.obtenerTodos);
router.get('/:id', partosController.obtenerPorId);
router.post('/', partosController.crear);
router.put('/:id', partosController.actualizar);
router.delete('/:id', partosController.eliminar);

module.exports = router;
