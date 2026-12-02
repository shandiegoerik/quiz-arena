'use strict';
const path = require('node:path');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || '0.0.0.0';
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'quiz-arena.db');
const bankPath = process.env.BANK_PATH || path.join(__dirname, '..', 'data', 'bank_soal.json');

const { server, seedReport } = createApp({ dbPath, bankPath, adminToken: process.env.ADMIN_TOKEN || '' });
server.listen(PORT, HOST, () => {
  console.log(`Quiz Arena server listening on http://${HOST}:${PORT}`);
  console.log('Seed report:', JSON.stringify({ inserted: seedReport.inserted, skipped: seedReport.skipped, alreadySeeded: Boolean(seedReport.alreadySeeded) }));
});
