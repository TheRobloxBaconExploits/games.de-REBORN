const crypto = require('crypto');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store'
};

function sendJson(res, status, data) {
  res.statusCode = status;
  Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function handleOptions(req, res) {
  if (req.method === 'OPTIONS') {
    Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v));
    res.statusCode = 204;
    res.end();
    return true;
  }
  return false;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function isValidAdminCode(code) {
  if (!code || typeof code !== 'string') return false;
  const expectedHash = (process.env.ADMIN_CODE_SHA256 || '').trim().toLowerCase();
  const plain = (process.env.ADMIN_CODE || '').trim();
  if (expectedHash) return sha256Hex(code.trim()) === expectedHash;
  if (plain) return code.trim() === plain;
  return false;
}

function hasRedis() {
  return !!(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

async function redisCmd(...args) {
  const url = process.env.UPSTASH_REDIS_REST_URL.replace(/\/$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

function makeToken() {
  return crypto.randomBytes(24).toString('hex');
}

function hashPasswordKey(username, key) {
  const pepper = process.env.ACCOUNT_PEPPER || 'gamesde-default-pepper';
  return crypto.scryptSync(`${username}:${key}`, pepper, 64).toString('hex');
}

const LINK_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|gg|ly|me|xyz|co|ru|tk)\b/i;

module.exports = {
  sendJson,
  handleOptions,
  readBody,
  isValidAdminCode,
  hasRedis,
  redisCmd,
  makeToken,
  hashPasswordKey,
  LINK_RE
};
