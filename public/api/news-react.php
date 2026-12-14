<?php
/**
 * VTuber Stage v2 — Plug-and-Play Shared News Reactions Backend (PHP)
 * Works out of the box on cPanel, Hostinger, Namecheap, Bluehost, Apache/Nginx+PHP.
 * Zero database required — stores accumulated counts safely with flock() locking.
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

// Optional CORS support if called from a subdomain
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '') {
  header('Access-Control-Allow-Origin: ' . $origin);
  header('Vary: Origin');
  header('Access-Control-Allow-Credentials: true');
  header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
  header('Access-Control-Allow-Headers: Content-Type');
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
  http_response_code(204);
  exit;
}

const VALID_REACTIONS = ['fire', 'heart', 'sparkle', 'party', 'eyes'];
const DB_FILE = __DIR__ . DIRECTORY_SEPARATOR . 'reactions-db.json';

function emptyCounts(): array {
  return ['fire' => 0, 'heart' => 0, 'sparkle' => 0, 'party' => 0, 'eyes' => 0];
}

function getVisitorHash(string $salt, string $clientVid = ''): string {
  $cookieVid = $_COOKIE['v2_rx_vid'] ?? '';
  $vid = preg_replace('/[^a-zA-Z0-9_-]/', '', $cookieVid !== '' ? $cookieVid : $clientVid);
  if (strlen($vid) < 12) {
    $vid = bin2hex(random_bytes(16));
  }
  if ($cookieVid !== $vid) {
    setcookie('v2_rx_vid', $vid, [
      'expires' => time() + 31536000,
      'path' => '/',
      'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
      'httponly' => true,
      'samesite' => 'Lax',
    ]);
  }
  $ip = $_SERVER['HTTP_CF_CONNECTING_IP']
    ?? $_SERVER['HTTP_X_FORWARDED_FOR']
    ?? $_SERVER['REMOTE_ADDR']
    ?? '0.0.0.0';
  $ip = trim(explode(',', $ip)[0]);
  return substr(hash('sha256', $salt . '|' . $ip . '|' . $vid), 0, 24);
}

function loadLockedDb($fp): array {
  rewind($fp);
  $raw = stream_get_contents($fp);
  $parsed = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
  if (!is_array($parsed)) {
    return [
      'salt' => bin2hex(random_bytes(16)),
      'voters' => [],
      'totals' => [],
    ];
  }
  return [
    'salt' => (isset($parsed['salt']) && is_string($parsed['salt']) && $parsed['salt'] !== '')
      ? $parsed['salt']
      : bin2hex(random_bytes(16)),
    'voters' => isset($parsed['voters']) && is_array($parsed['voters']) ? $parsed['voters'] : [],
    'totals' => isset($parsed['totals']) && is_array($parsed['totals']) ? $parsed['totals'] : [],
  ];
}

function saveLockedDb($fp, array $db): void {
  rewind($fp);
  ftruncate($fp, 0);
  fwrite($fp, json_encode($db, JSON_UNESCAPED_SLASHES));
  fflush($fp);
}

$fp = @fopen(DB_FILE, 'c+');
if ($fp === false) {
  http_response_code(500);
  echo json_encode(['ok' => false, 'error' => 'Storage file is not writable.']);
  exit;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET') {
  flock($fp, LOCK_SH);
  $db = loadLockedDb($fp);
  flock($fp, LOCK_UN);
  fclose($fp);

  $clientVid = isset($_GET['vid']) && is_string($_GET['vid']) ? $_GET['vid'] : '';
  $visitorKey = getVisitorHash($db['salt'], $clientVid);
  $mine = [];
  foreach ($db['voters'] as $aid => $map) {
    if (is_array($map) && isset($map[$visitorKey]) && is_string($map[$visitorKey])) {
      $mine[$aid] = $map[$visitorKey];
    }
  }
  echo json_encode([
    'ok' => true,
    'totals' => (object)$db['totals'],
    'mine' => (object)$mine,
  ]);
  exit;
}

if ($method === 'POST') {
  $rawBody = file_get_contents('php://input');
  $body = is_string($rawBody) ? json_decode($rawBody, true) : null;
  if (!is_array($body)) {
    fclose($fp);
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Invalid JSON payload.']);
    exit;
  }

  $articleId = isset($body['articleId']) ? trim((string)$body['articleId']) : '';
  if ($articleId === '' || !preg_match('/^[a-zA-Z0-9._-]{1,80}$/', $articleId)) {
    fclose($fp);
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Invalid articleId.']);
    exit;
  }

  $rxRaw = isset($body['reaction']) && is_string($body['reaction']) ? strtolower(trim($body['reaction'])) : '';
  $nextRx = in_array($rxRaw, VALID_REACTIONS, true) ? $rxRaw : '';
  $clientVid = isset($body['visitorId']) && is_string($body['visitorId']) ? $body['visitorId'] : '';

  if (!flock($fp, LOCK_EX)) {
    fclose($fp);
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'Could not acquire lock.']);
    exit;
  }

  $db = loadLockedDb($fp);
  $visitorKey = getVisitorHash($db['salt'], $clientVid);

  if (!isset($db['voters'][$articleId]) || !is_array($db['voters'][$articleId])) {
    $db['voters'][$articleId] = [];
  }
  if (!isset($db['totals'][$articleId]) || !is_array($db['totals'][$articleId])) {
    $db['totals'][$articleId] = emptyCounts();
  }

  $prevRx = isset($db['voters'][$articleId][$visitorKey]) ? (string)$db['voters'][$articleId][$visitorKey] : '';
  if ($prevRx !== '' && isset($db['totals'][$articleId][$prevRx])) {
    $db['totals'][$articleId][$prevRx] = max(0, (int)$db['totals'][$articleId][$prevRx] - 1);
  }

  if ($nextRx !== '') {
    $db['voters'][$articleId][$visitorKey] = $nextRx;
    $db['totals'][$articleId][$nextRx] = max(0, (int)($db['totals'][$articleId][$nextRx] ?? 0)) + 1;
  } else {
    unset($db['voters'][$articleId][$visitorKey]);
  }

  saveLockedDb($fp, $db);
  flock($fp, LOCK_UN);
  fclose($fp);

  echo json_encode([
    'ok' => true,
    'articleId' => $articleId,
    'mine' => $nextRx !== '' ? $nextRx : null,
    'counts' => $db['totals'][$articleId],
  ]);
  exit;
}

fclose($fp);
http_response_code(405);
echo json_encode(['ok' => false, 'error' => 'Method not allowed.']);
