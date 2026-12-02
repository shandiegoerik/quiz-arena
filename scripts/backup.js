'use strict';
/** Backup SQLite DB (online backup via VACUUM INTO) + optional restore check. */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'quiz-arena.db');
const outDir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'data', 'backups');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = path.join(outDir, `quiz-arena-${stamp}.db`);
const db = new DatabaseSync(dbPath);
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
const check = new DatabaseSync(out);
const questions = check.prepare('SELECT COUNT(*) AS n FROM questions').get().n;
const matches = check.prepare('SELECT COUNT(*) AS n FROM matches').get().n;
check.close();
console.log(JSON.stringify({ backup: out, questions, matches }));
