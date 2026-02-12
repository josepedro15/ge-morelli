const { Client } = require('pg');
const fs = require('fs');
const path = require('path');

const client = new Client({
  host: 'db.ieqcpoanxalnheurofcz.supabase.co',
  port: 5432,
  database: 'postgres',
  user: 'postgres',
  password: 'ZemV6NIqDeKCcis0',
  ssl: { rejectUnauthorized: false }
});

async function run() {
  try {
    console.log('Conectando ao Supabase RolaMais...');
    await client.connect();
    console.log('Conectado!\n');

    const schemaSQL = fs.readFileSync(
      path.join(__dirname, 'rolamais_schema.sql'),
      'utf8'
    );

    // Split by statements but keep multi-line ones (functions, triggers) together
    // We'll execute the whole file at once
    console.log('Executando schema completo...');
    await client.query(schemaSQL);
    console.log('Schema criado com sucesso!\n');

    // Verify tables created
    const res = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      ORDER BY table_name
    `);
    
    console.log(`Total de tabelas criadas: ${res.rows.length}`);
    res.rows.forEach(r => console.log(`  - ${r.table_name}`));

  } catch (err) {
    console.error('ERRO:', err.message);
    if (err.message.includes('already exists')) {
      console.log('\n(Algumas tabelas/objetos já existiam - isso é normal com IF NOT EXISTS)');
    }
  } finally {
    await client.end();
    console.log('\nConexão encerrada.');
  }
}

run();
