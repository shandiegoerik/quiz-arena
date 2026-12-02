'use strict';
/**
 * SQLite storage (Node built-in node:sqlite, WAL mode).
 * Answer keys live only here on the server — never shipped to clients (plan §12).
 */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const PLAYABLE_STATUSES = ['seed', 'published'];

function openDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL REFERENCES categories(id),
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_index INTEGER NOT NULL CHECK (correct_index BETWEEN 0 AND 3),
      difficulty TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard')),
      explanation TEXT,
      status TEXT NOT NULL DEFAULT 'review',
      verified INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_questions_cat_status ON questions(category_id, status);
    CREATE TABLE IF NOT EXISTS guest_sessions (
      id TEXT PRIMARY KEY,
      nickname TEXT NOT NULL,
      avatar TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      room_code TEXT NOT NULL,
      mode TEXT NOT NULL,
      category_id TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      question_count INTEGER NOT NULL,
      timer_seconds INTEGER NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE TABLE IF NOT EXISTS match_players (
      match_id TEXT NOT NULL REFERENCES matches(id),
      user_id TEXT NOT NULL,
      nickname TEXT NOT NULL,
      avatar TEXT NOT NULL,
      score INTEGER NOT NULL,
      correct_count INTEGER NOT NULL,
      total_correct_ms INTEGER NOT NULL,
      rank INTEGER NOT NULL,
      PRIMARY KEY (match_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS match_answers (
      match_id TEXT NOT NULL REFERENCES matches(id),
      round_index INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      option_id TEXT,
      correct INTEGER NOT NULL,
      elapsed_ms INTEGER,
      points INTEGER NOT NULL,
      PRIMARY KEY (match_id, round_index, user_id)
    );
  `);
  return db;
}

/** Validate one question record; returns list of problems (empty = valid). */
function validateQuestion(q, categoryIds) {
  const problems = [];
  if (!q || typeof q !== 'object') return ['bukan objek'];
  if (!q.id || typeof q.id !== 'string') problems.push('id kosong');
  if (!categoryIds.has(q.category_id)) problems.push(`kategori tidak valid: ${q.category_id}`);
  if (!q.question || typeof q.question !== 'string' || !q.question.trim()) problems.push('soal kosong');
  if (!Array.isArray(q.options) || q.options.length !== 4) {
    problems.push('opsi harus tepat 4');
  } else {
    const texts = q.options.map(o => String(o).trim());
    if (texts.some(t => !t)) problems.push('opsi kosong');
    if (new Set(texts).size !== 4) problems.push('opsi duplikat');
  }
  if (!Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index > 3) {
    problems.push('correct_index di luar 0-3');
  }
  if (!['easy', 'medium', 'hard'].includes(q.difficulty)) problems.push('difficulty tidak valid');
  return problems;
}

/**
 * Import a question bank ({categories, questions}).
 * Seed rows are playable for casual MVP play but flagged verified=0:
 * the bank has not been fact-checked one by one (plan §14/§16).
 */
function importBank(db, bank, { status = 'seed' } = {}) {
  const categoryIds = new Set((bank.categories || []).map(c => c.id));
  const report = { categories: 0, inserted: 0, skipped: 0, problems: [] };
  const insertCat = db.prepare('INSERT OR IGNORE INTO categories (id, name) VALUES (?, ?)');
  for (const c of bank.categories || []) {
    insertCat.run(c.id, c.name);
    report.categories += 1;
  }
  const seenIds = new Set();
  const seenText = new Set();
  const insertQ = db.prepare(`
    INSERT OR IGNORE INTO questions
      (id, category_id, question, options_json, correct_index, difficulty, explanation, status, verified)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`);
  for (const q of bank.questions || []) {
    const problems = validateQuestion(q, categoryIds);
    if (seenIds.has(q.id)) problems.push('id duplikat dalam bank');
    const textKey = `${q.category_id}|${String(q.question || '').trim().toLowerCase()}`;
    if (seenText.has(textKey)) problems.push('teks soal duplikat dalam kategori');
    seenIds.add(q.id);
    seenText.add(textKey);
    if (problems.length) {
      report.skipped += 1;
      report.problems.push({ id: q.id || '(tanpa id)', problems });
      continue;
    }
    const res = insertQ.run(
      q.id, q.category_id, q.question.trim(), JSON.stringify(q.options.map(o => String(o))),
      q.correct_index, q.difficulty, q.explanation || null, status
    );
    if (res.changes > 0) report.inserted += 1;
    else report.skipped += 1;
  }
  return report;
}

function listCategories(db) {
  const rows = db.prepare(`
    SELECT c.id, c.name,
      SUM(CASE WHEN q.status IN ('seed','published') THEN 1 ELSE 0 END) AS playable,
      COUNT(q.id) AS total
    FROM categories c LEFT JOIN questions q ON q.category_id = c.id
    GROUP BY c.id ORDER BY c.name`).all();
  return rows.map(r => ({ id: r.id, name: r.name, playable: r.playable || 0, total: r.total || 0 }));
}

/** Draw a question snapshot for a match. Returns rows incl. correct_index (server-only). */
function drawQuestions(db, { categoryId, difficulty, count, questionCount }) {
  const limit = count ?? questionCount ?? 10;
  const where = ["status IN ('seed','published')"];
  const params = [];
  if (categoryId && categoryId !== 'all') { where.push('category_id = ?'); params.push(categoryId); }
  if (difficulty && difficulty !== 'all') { where.push('difficulty = ?'); params.push(difficulty); }
  const rows = db.prepare(
    `SELECT id, category_id, question, options_json, correct_index, difficulty, explanation
     FROM questions WHERE ${where.join(' AND ')} ORDER BY RANDOM() LIMIT ?`
  ).all(...params, limit);
  return rows.map(r => ({
    id: r.id,
    categoryId: r.category_id,
    question: r.question,
    options: JSON.parse(r.options_json),
    correctIndex: r.correct_index,
    difficulty: r.difficulty,
    explanation: r.explanation
  }));
}

function poolSize(db, { categoryId, difficulty }) {
  const where = ["status IN ('seed','published')"];
  const params = [];
  if (categoryId && categoryId !== 'all') { where.push('category_id = ?'); params.push(categoryId); }
  if (difficulty && difficulty !== 'all') { where.push('difficulty = ?'); params.push(difficulty); }
  const row = db.prepare(`SELECT COUNT(*) AS n FROM questions WHERE ${where.join(' AND ')}`).get(...params);
  return row.n;
}

module.exports = { openDb, validateQuestion, importBank, listCategories, drawQuestions, poolSize, PLAYABLE_STATUSES };
