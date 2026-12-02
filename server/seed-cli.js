'use strict';
/** CLI seed import + audit report (plan §15 step 1–2). */
const path = require('node:path');
const fs = require('node:fs');
const { openDb, importBank, listCategories } = require('./db');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'quiz-arena.db');
const bankPath = process.env.BANK_PATH || path.join(__dirname, '..', 'data', 'bank_soal.json');
const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
const db = openDb(dbPath);
const report = importBank(db, bank, { status: 'seed' });
console.log(JSON.stringify({ report, categories: listCategories(db) }, null, 2));
