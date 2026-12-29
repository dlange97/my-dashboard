// PoC L1: header echo standing in for the hub, to see exactly which request headers nginx forwards.
import http from 'node:http';

http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers }));
}).listen(8080, () => console.log('echo listening on :8080'));
