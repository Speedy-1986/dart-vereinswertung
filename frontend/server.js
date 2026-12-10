const fs = require('fs');
const http = require('http');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const API_TARGET_HOST = process.env.API_TARGET_HOST || process.env.BACKEND_HOST || 'backend';
const API_TARGET_PORT = Number(process.env.API_TARGET_PORT || process.env.BACKEND_PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

function send(response, statusCode, body, contentType) {
  response.writeHead(statusCode, {
    'Content-Type': contentType || 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

function proxyApi(request, response) {
  const targetPath = request.url.replace(/^\/api(?=\/|$)/, '/api');
  const proxyRequest = http.request({
    hostname: API_TARGET_HOST,
    port: API_TARGET_PORT,
    path: targetPath,
    method: request.method,
    headers: {
      ...request.headers,
      host: `${API_TARGET_HOST}:${API_TARGET_PORT}`
    }
  }, (proxyResponse) => {
    response.writeHead(proxyResponse.statusCode || 502, {
      ...proxyResponse.headers,
      'Cache-Control': 'no-store'
    });
    proxyResponse.pipe(response);
  });

  proxyRequest.on('error', () => {
    send(response, 502, JSON.stringify({ error: 'API nicht erreichbar' }), 'application/json; charset=utf-8');
  });

  request.pipe(proxyRequest);
}

function safeFilePath(urlPath) {
  const cleanPath = decodeURIComponent(urlPath.split('?')[0]);
  const requested = cleanPath === '/' ? '/index.html' : cleanPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return null;
  return filePath;
}

http.createServer((request, response) => {
  if (request.url === '/api' || request.url.startsWith('/api/')) {
    proxyApi(request, response);
    return;
  }

  const filePath = safeFilePath(request.url);
  if (!filePath) {
    send(response, 403, 'Forbidden');
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (fallbackError, fallbackData) => {
        if (fallbackError) {
          send(response, 404, 'Not found');
          return;
        }
        send(response, 200, fallbackData, 'text/html; charset=utf-8');
      });
      return;
    }

    send(response, 200, data, mimeTypes[path.extname(filePath)] || 'application/octet-stream');
  });
}).listen(PORT, '0.0.0.0', () => {
  console.log(`Dart Frontend läuft auf Port ${PORT}`);
});
