'use strict';

const https = require('node:https');
const fs = require('node:fs/promises');
const path = require('node:path');
const TTL = 8 * 3600 * 1000;
const MAX_BYTES = 1024 * 1024;

function imageryUrl(z, x, y) {
    if (![z,x,y].every(Number.isInteger) || z < 0 || z > 18 ||
        x < 0 || x >= 2 ** z || y < 0 || y >= 2 ** z) return null;
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`;
}

function lifetime(headers) {
    const policy = headers['cache-control'] || '';
    if (/no-store|no-cache|private/i.test(policy) || headers.vary === '*') return 0;
    const match = policy.match(/\bs-maxage=(\d+)/i) || policy.match(/\bmax-age=(\d+)/i);
    if (!match) return 0;
    const age = Math.max(Number(headers.age || 0), (Date.now() - (Date.parse(headers.date) || Date.now())) / 1000);
    return Math.max(0, Math.min(TTL, (Number(match[1]) - age) * 1000)) || 0;
}

function download(url) {
    return new Promise((resolve, reject) => {
        const request = https.get(url, { signal: AbortSignal.timeout(6000) }, response => {
            if (response.statusCode !== 200 || !/^image\/jpeg\b/i.test(response.headers['content-type'] || '') ||
                response.headers['blank-tile'] === 'true') {
                response.resume();
                return reject(new Error('Imagery unavailable'));
            }
            const chunks = [];
            let size = 0;
            response.on('error', reject);
            response.on('data', chunk => {
                size += chunk.length;
                if (size > MAX_BYTES) response.destroy(new Error('Oversized tile'));
                else chunks.push(chunk);
            });
            response.on('end', () => {
                const data = Buffer.concat(chunks);
                if (data[0] !== 255 || data[1] !== 216 || !response.complete)
                    return reject(new Error('Invalid imagery'));
                resolve({data, ttl: lifetime(response.headers)});
            });
        });
        request.on('error', reject);
    });
}

// One in-flight download per tile across all displays. The regular Dash cache
// owns eviction, with the same disk budget for all providers.
function satelliteHandler({index, directory, account, fetchTile = download}) {
    const pending = new Map();
    async function read(key, url, zoom) {
        const item = index.get(key);
        if (item && Date.now() < item.expiresAt) {
            try {
                const data = await fs.readFile(item.filePath);
                item.lastUsed = Date.now();
                return { data, expiresAt: item.expiresAt, status: 'HIT' };
            } catch { /* An eviction may have occurred during the read. */ }
        }
        const {data, ttl} = await fetchTile(url);
        const now = Date.now();
        const expiresAt = now + ttl;
        const dir = directory();
        if (dir && ttl > 0) {
            const filePath = path.join(dir, key);
            const tmp = filePath + '.tmp';
            try {
                await fs.writeFile(tmp, data);
                // Encode the deadline in mtime so a restart never extends freshness.
                const stamp = new Date(expiresAt - TTL);
                await fs.utimes(tmp, stamp, stamp);
                await fs.rename(tmp, filePath);
                const previous = index.get(key);
                index.set(key, {filePath, size:data.length, zoom, createdAt:now, lastUsed:now, expiresAt});
                account(data.length - (previous?.size || 0));
            } catch {
                await fs.unlink(tmp).catch(() => {});
            }
        }
        return {data, expiresAt, status:'MISS'};
    }
    return async (z, x, y, res) => {
        const url = imageryUrl(z,x,y);
        if (!url) return res.status(400).end();
        const key = `esri-satellite_${z}_${x}_${y}.jpg`;
        try {
            if (!pending.has(key)) pending.set(key, read(key,url,z).finally(() => pending.delete(key)));
            const {data, expiresAt, status} = await pending.get(key);
            const seconds = Math.floor((expiresAt - Date.now()) / 1000);
            res.setHeader('Content-Type', 'image/jpeg');
            res.setHeader('Cache-Control', seconds > 0 ? 'public, max-age=' + seconds : 'no-store');
            res.setHeader('X-Tile-Cache', status);
            res.end(data);
        } catch {
            res.setHeader('Cache-Control','no-store');
            res.status(502).end();
        }
    };
}

module.exports = {satelliteHandler, imageryUrl, lifetime, TTL};
