/**
 * WeChat API Proxy Service
 * Runs inside WeChat Cloud Hosting to bypass IP whitelist requirement.
 * 
 * Key: Inside cloud hosting container, we call http://api.weixin.qq.com
 * WITHOUT access_token - the cloud hosting handles authentication automatically.
 */

const express = require('express');
const fetch = require('node-fetch');
const FormData = require('form-data');

const app = express();
const PORT = process.env.PORT || 80;

// Middleware
app.use(express.json({ limit: '10mb' }));

// CORS - allow Chrome extension to call this service
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// Health check
app.get('/', (req, res) => {
    res.send('WeChat Proxy Service OK');
});

/**
 * Upload cover image (permanent material)
 * POST /api/wechat/material/add
 * Body: { filename: string, data: string (base64), mimeType: string }
 */
app.post('/api/wechat/material/add', async (req, res) => {
    try {
        const { filename, data, mimeType } = req.body;

        if (!data || !filename) {
            return res.status(400).json({ errcode: -1, errmsg: 'Missing data or filename' });
        }

        const buffer = Buffer.from(data, 'base64');
        const form = new FormData();
        form.append('media', buffer, {
            filename: filename,
            contentType: mimeType || 'image/jpeg'
        });

        // Call WeChat API - no access_token needed inside cloud hosting!
        const response = await fetch(
            'http://api.weixin.qq.com/cgi-bin/material/add_material?type=image',
            { method: 'POST', body: form, headers: form.getHeaders() }
        );

        const result = await response.json();
        console.log('[material/add]', filename, result.errcode || 'success');
        res.json(result);
    } catch (error) {
        console.error('[material/add] error:', error);
        res.status(500).json({ errcode: -1, errmsg: error.message });
    }
});

/**
 * Upload article image (buffer/temporary)
 * POST /api/wechat/media/uploadimg
 * Body: { filename: string, data: string (base64), mimeType: string }
 */
app.post('/api/wechat/media/uploadimg', async (req, res) => {
    try {
        const { filename, data, mimeType } = req.body;

        if (!data || !filename) {
            return res.status(400).json({ errcode: -1, errmsg: 'Missing data or filename' });
        }

        const buffer = Buffer.from(data, 'base64');
        const form = new FormData();
        form.append('media', buffer, {
            filename: filename,
            contentType: mimeType || 'image/jpeg'
        });

        const response = await fetch(
            'http://api.weixin.qq.com/cgi-bin/media/uploadimg',
            { method: 'POST', body: form, headers: form.getHeaders() }
        );

        const result = await response.json();
        console.log('[media/uploadimg]', filename, result.errcode || 'success');
        res.json(result);
    } catch (error) {
        console.error('[media/uploadimg] error:', error);
        res.status(500).json({ errcode: -1, errmsg: error.message });
    }
});

/**
 * Create draft
 * POST /api/wechat/draft/add
 * Body: { articles: [...] } - same as WeChat API format
 */
app.post('/api/wechat/draft/add', async (req, res) => {
    try {
        const response = await fetch('http://api.weixin.qq.com/cgi-bin/draft/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(req.body),
        });

        const result = await response.json();
        console.log('[draft/add]', result.media_id || result.errmsg);
        res.json(result);
    } catch (error) {
        console.error('[draft/add] error:', error);
        res.status(500).json({ errcode: -1, errmsg: error.message });
    }
});

/**
 * Update draft
 * POST /api/wechat/draft/update
 * Body: { media_id, index, articles } - same as WeChat API format
 */
app.post('/api/wechat/draft/update', async (req, res) => {
    try {
        const response = await fetch('http://api.weixin.qq.com/cgi-bin/draft/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(req.body),
        });

        const result = await response.json();
        console.log('[draft/update]', result.errcode === 0 ? 'success' : result.errmsg);
        res.json(result);
    } catch (error) {
        console.error('[draft/update] error:', error);
        res.status(500).json({ errcode: -1, errmsg: error.message });
    }
});

// Start server
app.listen(PORT, () => {
    console.log(`WeChat Proxy Service running on port ${PORT}`);
});
