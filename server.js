import express from 'express';
import cors from 'cors';
import pkg from 'pg';
import dotenv from 'dotenv';

dotenv.config();
const { Pool } = pkg;
const app = express();
app.use(express.json());
app.use(cors());

// Conexión a PostgreSQL (Supabase/Neon)
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false } // Requerido para la nube
});

// Función para formatear fechas de Postgres (YYYY-MM-DD)
const formatearFechaSQL = (fecha) => {
    if (!fecha) return null;
    return new Date(fecha).toISOString().split('T')[0];
};

// Función para calcular la edad sumando los meses transcurridos
const calcularEdadReal = (edadInicialMeses, fechaIngreso) => {
    if (!fechaIngreso) return edadInicialMeses; // Por si acaso hay datos antiguos
    
    const hoy = new Date();
    const ingreso = new Date(fechaIngreso);
    
    let mesesTranscurridos = (hoy.getFullYear() - ingreso.getFullYear()) * 12;
    mesesTranscurridos -= ingreso.getMonth();
    mesesTranscurridos += hoy.getMonth();
    
    // Solo sumar si ha pasado al menos un mes completo
    return parseInt(edadInicialMeses) + (mesesTranscurridos > 0 ? mesesTranscurridos : 0);
};

// --- MOTOR DE ESTADOS ---
const evaluarEstadoGanado = (animal, inseminaciones, celos) => {
    if (animal.tipo === 'Vaca' || animal.tipo === 'Vaquillona') {
        const gestacionActiva = inseminaciones.find(ins => ins.nombre_vaca === animal.nombre);
        if (gestacionActiva) {
            const hoy = new Date();
            const fechaSeca = new Date(gestacionActiva.fecha_seca);
            if (animal.tipo === 'Vaca') return hoy >= fechaSeca ? 'Seca' : 'Gestando / En Producción';
            return 'Gestante';
        } else {
            const celoActivo = celos.find(c => c.nombre_vaca === animal.nombre);
            if (celoActivo) return 'En Observación (Celo)';
            return animal.tipo === 'Vaca' ? 'En Producción' : 'Apta para servicio';
        }
    }
    if (animal.tipo === 'Ternera' && animal.edad_meses >= 12) return 'Apta para primer servicio';
    return animal.estado || 'Activo'; 
};

// ==========================================
// INVENTARIO
// ==========================================
app.get('/api/inventario', async (req, res) => {
    try {
        const { rows: inv } = await pool.query('SELECT * FROM inventario ORDER BY id DESC');
        const { rows: ins } = await pool.query('SELECT * FROM inseminaciones');
        const { rows: cls } = await pool.query('SELECT * FROM celos');
        
        const inventarioActualizado = inv.map(a => {
            // 1. Calculamos la edad real primero
            const edadActual = calcularEdadReal(a.edad_meses, a.fecha_ingreso);
            let tipoActual = a.tipo;

            // 2. REGLA AUTOMÁTICA: Ternero mayor o igual a 15 meses pasa a ser Toro
            if (tipoActual === 'Ternero' && edadActual >= 15) {
                tipoActual = 'Toro';
            }

            // 3. Devolvemos el animal con sus datos actualizados
            return { 
                ...a, 
                tipo: tipoActual,
                edad_meses: edadActual, 
                // Le pasamos el objeto con el "tipo" actualizado para que el estado también sea preciso
                estado: evaluarEstadoGanado({ ...a, tipo: tipoActual, edad_meses: edadActual }, ins, cls) 
            };
        });
        
        res.json(inventarioActualizado);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/inventario', async (req, res) => {
    try {
        // Añadimos el campo origen aquí
        const { nombre, tipo, raza, nro_partos, edad_meses, origen } = req.body;
        const query = `INSERT INTO inventario (nombre, tipo, raza, nro_partos, edad_meses, origen) 
                       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`;
        const valores = [
            nombre.trim(), 
            tipo, 
            raza || 'No especificada', 
            tipo === 'Vaca' ? parseInt(nro_partos) || 1 : 0, 
            parseInt(edad_meses) || 0,
            origen || null // Guardamos el origen si existe, sino null
        ];
        
        const { rows } = await pool.query(query, valores);
        res.status(201).json(rows[0]);
    } catch (err) {
        if (err.code === '23505') return res.status(400).json({ error: 'El nombre ya existe.' });
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/inventario/:id', async (req, res) => {
    try {
        // Añadimos el campo origen aquí
        const { nombre, tipo, raza, nro_partos, edad_meses, origen } = req.body;
        const nroPartosFinal = tipo === 'Vaca' ? parseInt(nro_partos) || 0 : 0;
        
        const query = `UPDATE inventario SET nombre=$1, tipo=$2, raza=$3, nro_partos=$4, edad_meses=$5, origen=$6 
                       WHERE id=$7 RETURNING *`;
        const { rows } = await pool.query(query, [
            nombre.trim(), 
            tipo, 
            raza, 
            nroPartosFinal, 
            parseInt(edad_meses) || 0, 
            origen || null, // Actualizamos el origen
            req.params.id
        ]);
        
        res.json(rows[0]);
    } catch (err) {
        if (err.code === '23505') return res.status(400).json({ error: 'El nombre ya está en uso.' });
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/inventario/:id', async (req, res) => {
    await pool.query('DELETE FROM inventario WHERE id=$1', [req.params.id]);
    res.json({ mensaje: 'Animal eliminado' });
});

// ==========================================
// INSEMINACIÓN
// ==========================================
app.get('/api/inseminacion', async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM inseminaciones ORDER BY id DESC');
        const formateados = rows.map(r => ({
            ...r,
            fecha_inseminacion: formatearFechaSQL(r.fecha_inseminacion),
            fecha_probable_parto: formatearFechaSQL(r.fecha_probable_parto),
            fecha_seca: formatearFechaSQL(r.fecha_seca),
            estado: 'Gestante'
        }));
        res.json(formateados);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/inseminacion', async (req, res) => {
    try {
        const { nombre_vaca, tipo_inseminacion, nombre_toro, fecha_inseminacion } = req.body;
        
        // Calcular fechas
        const fInsem = new Date(fecha_inseminacion);
        const fParto = new Date(fInsem); fParto.setDate(fParto.getDate() + 275);
        const fSeca = new Date(fParto); fSeca.setDate(fSeca.getDate() - 60);

        // Ascender a Vaquillona si era ternera
        await pool.query(`UPDATE inventario SET tipo='Vaquillona' WHERE nombre=$1 AND tipo='Ternera'`, [nombre_vaca]);
        // Limpiar celos
        await pool.query(`DELETE FROM celos WHERE nombre_vaca=$1`, [nombre_vaca]);

        const query = `INSERT INTO inseminaciones (nombre_vaca, tipo_inseminacion, nombre_toro, fecha_inseminacion, fecha_probable_parto, fecha_seca) 
                       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`;
        const { rows } = await pool.query(query, [nombre_vaca, tipo_inseminacion, nombre_toro, fecha_inseminacion, fParto.toISOString().split('T')[0], fSeca.toISOString().split('T')[0]]);
        
        res.status(201).json(rows[0]);
    } catch (err) {
        if (err.code === '23505') return res.status(400).json({ error: 'La vaca ya está gestando.' });
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/inseminacion/:id', async (req, res) => {
    try {
        const { nombre_vaca, tipo_inseminacion, nombre_toro, fecha_inseminacion } = req.body;
        const fInsem = new Date(fecha_inseminacion);
        const fParto = new Date(fInsem); fParto.setDate(fParto.getDate() + 275);
        const fSeca = new Date(fParto); fSeca.setDate(fSeca.getDate() - 60);

        const query = `UPDATE inseminaciones SET nombre_vaca=$1, tipo_inseminacion=$2, nombre_toro=$3, fecha_inseminacion=$4, fecha_probable_parto=$5, fecha_seca=$6 WHERE id=$7 RETURNING *`;
        const { rows } = await pool.query(query, [nombre_vaca, tipo_inseminacion, nombre_toro, fecha_inseminacion, fParto.toISOString().split('T')[0], fSeca.toISOString().split('T')[0], req.params.id]);
        res.json(rows[0]);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/inseminacion/:id', async (req, res) => {
    try {
        await pool.query('DELETE FROM inseminaciones WHERE id=$1', [req.params.id]);
        res.json({ mensaje: 'Inseminación eliminada/cancelada' });
    } catch (err) { 
        res.status(500).json({ error: err.message }); 
    }
});

// ==========================================
// PARTOS
// ==========================================
app.post('/api/partos', async (req, res) => {
    try {
        const { id_inseminacion, fecha_parto } = req.body;
        const { rows: insRows } = await pool.query('SELECT * FROM inseminaciones WHERE id=$1', [id_inseminacion]);
        if (insRows.length === 0) return res.status(404).json({ error: 'Registro no encontrado' });
        const ins = insRows[0];

        // Sumar partos y volverla vaca
        await pool.query(`UPDATE inventario SET tipo='Vaca', nro_partos = nro_partos + 1 WHERE nombre=$1`, [ins.nombre_vaca]);

        // Mover a historial
        await pool.query(`INSERT INTO historial (tipo_registro, fecha_archivo, fecha_parto, nombre_animal, nombre_toro, tipo_inseminacion, fecha_inseminacion) 
                          VALUES ('Parto', CURRENT_DATE, $1, $2, $3, $4, $5)`, 
                          [fecha_parto, ins.nombre_vaca, ins.nombre_toro, ins.tipo_inseminacion, formatearFechaSQL(ins.fecha_inseminacion)]);

        // Eliminar gestación
        await pool.query('DELETE FROM inseminaciones WHERE id=$1', [id_inseminacion]);
        res.json({ mensaje: 'Parto registrado' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// VENTAS
// ==========================================
app.post('/api/ventas', async (req, res) => {
    try {
        const { nombre_animal, categoria, motivo } = req.body;
        const { rows: inv } = await pool.query('SELECT * FROM inventario WHERE nombre=$1 AND tipo=$2', [nombre_animal, categoria]);
        if (inv.length === 0) return res.status(404).json({ error: 'Animal no encontrado' });

        await pool.query('DELETE FROM inventario WHERE id=$1', [inv[0].id]);
        
        await pool.query(`INSERT INTO historial (tipo_registro, fecha_archivo, nombre_animal, categoria_animal, raza, motivo) 
                          VALUES ('Venta/Salida', CURRENT_DATE, $1, $2, $3, $4)`, 
                          [inv[0].nombre, inv[0].tipo, inv[0].raza, motivo]);
        
        res.json({ mensaje: 'Vendido y archivado' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// CELOS
// ==========================================
app.get('/api/celos', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM celos ORDER BY id DESC');
    res.json(rows.map(r => ({...r, fecha_celo: formatearFechaSQL(r.fecha_celo), fecha_proximo_min: formatearFechaSQL(r.fecha_proximo_min), fecha_proximo_max: formatearFechaSQL(r.fecha_proximo_max)})));
});

app.post('/api/celos', async (req, res) => {
    try {
        const { nombre_vaca, fecha_celo, observacion } = req.body;
        
        const fCelo = new Date(fecha_celo);
        const fMin = new Date(fCelo); fMin.setDate(fMin.getDate() + 20);
        const fMax = new Date(fCelo); fMax.setDate(fMax.getDate() + 23);

        await pool.query('DELETE FROM celos WHERE nombre_vaca=$1', [nombre_vaca]);
        const { rows } = await pool.query(`INSERT INTO celos (nombre_vaca, fecha_celo, fecha_proximo_min, fecha_proximo_max, observacion) 
                                           VALUES ($1, $2, $3, $4, $5) RETURNING *`, 
                                           [nombre_vaca, fecha_celo, fMin.toISOString().split('T')[0], fMax.toISOString().split('T')[0], observacion]);
        res.status(201).json(rows[0]);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/celos/:id', async (req, res) => {
    await pool.query('DELETE FROM celos WHERE id=$1', [req.params.id]);
    res.json({ mensaje: 'Celo eliminado' });
});

// ==========================================
// VACUNAS
// ==========================================
app.get('/api/vacunas', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM vacunas ORDER BY id DESC');
    res.json(rows.map(r => ({...r, fecha_aplicacion: formatearFechaSQL(r.fecha_aplicacion), fecha_proxima: formatearFechaSQL(r.fecha_proxima)})));
});

app.post('/api/vacunas', async (req, res) => {
    try {
        const { nombre_animal, nombres_animales, nombre_vacuna, fecha_aplicacion, fecha_proxima } = req.body;
        
        if (nombres_animales && Array.isArray(nombres_animales)) {
            for (const nombre of nombres_animales) {
                await pool.query(`INSERT INTO vacunas (nombre_animal, nombre_vacuna, fecha_aplicacion, fecha_proxima) VALUES ($1, $2, $3, $4)`, 
                                 [nombre, nombre_vacuna, fecha_aplicacion, fecha_proxima || null]);
            }
            return res.status(201).json({ mensaje: 'Lote registrado', cantidad: nombres_animales.length });
        }

        const { rows } = await pool.query(`INSERT INTO vacunas (nombre_animal, nombre_vacuna, fecha_aplicacion, fecha_proxima) VALUES ($1, $2, $3, $4) RETURNING *`, 
                                          [nombre_animal, nombre_vacuna, fecha_aplicacion, fecha_proxima || null]);
        res.status(201).json(rows[0]);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/vacunas/:id', async (req, res) => {
    const { nombre_animal, nombre_vacuna, fecha_aplicacion, fecha_proxima } = req.body;
    const { rows } = await pool.query(`UPDATE vacunas SET nombre_animal=$1, nombre_vacuna=$2, fecha_aplicacion=$3, fecha_proxima=$4 WHERE id=$5 RETURNING *`, 
                                      [nombre_animal, nombre_vacuna, fecha_aplicacion, fecha_proxima || null, req.params.id]);
    res.json(rows[0]);
});

app.delete('/api/vacunas/:id', async (req, res) => {
    await pool.query('DELETE FROM vacunas WHERE id=$1', [req.params.id]);
    res.json({ mensaje: 'Vacuna eliminada' });
});

// ==========================================
// HISTORIAL
// ==========================================
app.get('/api/historial', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM historial ORDER BY id DESC');
    res.json(rows.map(r => ({
        ...r, 
        fecha_archivo: formatearFechaSQL(r.fecha_archivo), 
        fecha_parto: formatearFechaSQL(r.fecha_parto), 
        fecha_inseminacion: formatearFechaSQL(r.fecha_inseminacion)
    })));
});

// Crear tabla para el token del teléfono si no existe
pool.query(`
  CREATE TABLE IF NOT EXISTS push_tokens (
    token TEXT PRIMARY KEY,
    actualizado_en TIMESTAMP DEFAULT NOW()
  );
`).catch(err => console.error('Error creando tabla push_tokens:', err));

// 1. Guardar el token del celular al abrir la app
app.post('/api/push-token', async (req, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: 'Token requerido' });
  try {
    await pool.query(
      `INSERT INTO push_tokens (token, actualizado_en) VALUES ($1, NOW())
       ON CONFLICT (token) DO UPDATE SET actualizado_en = NOW()`,
      [token]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Función auxiliar para enviar Push vía Expo
async function enviarPushExpo(titulo, mensaje) {
  const { rows } = await pool.query('SELECT token FROM push_tokens');
  if (rows.length === 0) return { enviados: 0 };

  const mensajes = rows.map(r => ({
    to: r.token,
    sound: 'default',
    priority: 'high',
    title: titulo,
    body: mensaje,
    channelId: 'establo-alertas',
  }));

  const resp = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mensajes),
  });
  return resp.json();
}

// 2. Ruta de prueba inmediata desde el servidor
app.get('/api/notificaciones/probar', async (req, res) => {
  try {
    const resultado = await enviarPushExpo(
      '✅ Prueba desde Render',
      'Las notificaciones Push funcionan con la app cerrada.'
    );
    res.json({ ok: true, resultado });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Revisión diaria de Seca, Parto (-7 días) y Celo (Hora Perú)
app.get('/api/notificaciones/revisar-hoy', async (req, res) => {
  try {
    const alertas = [];

    // Vacas con fecha de seca hoy
    const secas = await pool.query(`
      SELECT nombre_vaca FROM inseminaciones
      WHERE fecha_seca::date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date
    `);
    for (const row of secas.rows) {
      alertas.push(enviarPushExpo('🛑 Día de Seca', `Hoy debes secar a la vaca ${row.nombre_vaca}.`));
    }

    // Vacas a 7 días del parto probable
    const partos = await pool.query(`
      SELECT nombre_vaca FROM inseminaciones
      WHERE (fecha_probable_parto::date - INTERVAL '7 days')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date
    `);
    for (const row of partos.rows) {
      alertas.push(enviarPushExpo('🐄 Parto Próximo', `Falta 1 semana para el parto probable de ${row.nombre_vaca}.`));
    }

    // Vacas que entran en ventana de celo hoy (día 20)
    const celos = await pool.query(`
      SELECT nombre_vaca FROM celos
      WHERE fecha_proximo_min::date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date
    `);
    for (const row of celos.rows) {
      alertas.push(enviarPushExpo('🔥 Celo Programado', `La vaca ${row.nombre_vaca} entra hoy en ventana de observación de celo.`));
    }

    await Promise.all(alertas);
    res.json({ ok: true, alertasEnviadas: alertas.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Listar próximas alertas en los siguientes 30 días (Hora Perú)
app.get('/api/notificaciones/proximas', async (req, res) => {
  try {
    const proximas = [];

    // Próximas fechas de seca (hoy hasta +30 días)
    const secas = await pool.query(`
      SELECT nombre_vaca, fecha_seca::date AS fecha
      FROM inseminaciones
      WHERE fecha_seca::date BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date
                                 AND ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date + INTERVAL '30 days')::date
    `);
    for (const row of secas.rows) {
      proximas.push({
        tipo: '🛑 Seca',
        vaca: row.nombre_vaca,
        fecha: formatearFechaSQL(row.fecha),
      });
    }

    // Próximos avisos de parto (-7 días, entre hoy y +30 días)
    const partos = await pool.query(`
      SELECT nombre_vaca, (fecha_probable_parto::date - INTERVAL '7 days')::date AS fecha
      FROM inseminaciones
      WHERE (fecha_probable_parto::date - INTERVAL '7 days')::date BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date
                                                                      AND ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date + INTERVAL '30 days')::date
    `);
    for (const row of partos.rows) {
      proximas.push({
        tipo: '🐄 Parto (-7d)',
        vaca: row.nombre_vaca,
        fecha: formatearFechaSQL(row.fecha),
      });
    }

    // Próximas ventanas de celo (hoy hasta +30 días)
    const celos = await pool.query(`
      SELECT nombre_vaca, fecha_proximo_min::date AS fecha
      FROM celos
      WHERE fecha_proximo_min::date BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date
                                        AND ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Lima')::date + INTERVAL '30 days')::date
    `);
    for (const row of celos.rows) {
      proximas.push({
        tipo: '🔥 Celo',
        vaca: row.nombre_vaca,
        fecha: formatearFechaSQL(row.fecha),
      });
    }

    // Ordenar de la más cercana a la más lejana
    proximas.sort((a, b) => a.fecha.localeCompare(b.fecha));

    res.json({ ok: true, proximas });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/ping', (req, res) => {
  res.status(200).json({ ok: true, status: 'awake' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`Backend con PostgreSQL en puerto ${PORT} 🚀`));