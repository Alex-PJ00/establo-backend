import pkg from 'pg';
const { Pool } = pkg;

const pool = new Pool({
    host: 'localhost',
    user: 'postgres',
    password: '1234', // Coloca aquí la contraseña de tu usuario postgres
    database: 'controlestablo',
    port: 5432,
});

// Probamos la conexión para asegurarnos de que todo está en orden
pool.connect()
    .then(() => console.log('✅ Conectado exitosamente a PostgreSQL'))
    .catch(err => console.error('❌ Error de conexión a PostgreSQL', err.stack));

export default pool;