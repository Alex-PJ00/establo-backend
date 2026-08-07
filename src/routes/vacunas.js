const express = require('express');
const router = express.Router();
const vacunasController = require('../controllers/vacunasController');

router.get('/', vacunasController.obtenerTodos);
router.get('/:id', vacunasController.obtenerPorId);
router.post('/', vacunasController.crear);
router.put('/:id', vacunasController.actualizar);
router.delete('/:id', vacunasController.eliminar);

module.exports = router;
