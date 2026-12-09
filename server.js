const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const { Pool } = require('pg');

// Manually load .env variables
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (match) {
      const key = match[1];
      let value = match[2] || '';
      if (value.length > 0 && value.charAt(0) === '"' && value.charAt(value.length - 1) === '"') {
        value = value.substring(1, value.length - 1);
      } else if (value.length > 0 && value.charAt(0) === "'" && value.charAt(value.length - 1) === "'") {
        value = value.substring(1, value.length - 1);
      }
      process.env[key] = value.trim();
    }
  });
}

const app = express();
app.set('case sensitive routing', false);
const PORT = process.env.PORT || 3000;

// Health check endpoints for Railway
app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));
app.get('/api/health', (req, res) => res.status(200).json({ status: 'ok' }));

// Unified FLOW Production DB Pool — single authoritative database for all OVRLOAD reads and writes
const FLOW_DATABASE_URL = process.env.FLOW_DATABASE_URL || "postgresql://postgres.ilrlychrraagugntqdfr:7fs0%26cUGaX4j04kc3AzR@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres";
const FLOW_RESTAURANT_ID = process.env.FLOW_RESTAURANT_ID || "79256f11-a9f8-4fec-901d-69baf929762d";
const FLOW_BRANCH_ID = process.env.FLOW_BRANCH_ID || "9c214659-9cc7-4f33-b115-cbbb8a823a94";
const FLOW_OVRLOAD_BRANCH_ID = process.env.FLOW_OVRLOAD_BRANCH_ID || "b6657434-9c49-43f6-8d8d-aeec69a261db";
const FLOW_OVRLOAD_CONCEPT_ID = process.env.FLOW_OVRLOAD_CONCEPT_ID || "00000000-0000-0000-0000-000000000002";

const flowPool = new Pool({
  connectionString: FLOW_DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  },
  max: 10,
  idleTimeoutMillis: 20000,
  connectionTimeoutMillis: 10000
});

flowPool.on('error', (err) => {
  console.error('Unexpected idle flowPool client error:', err.message);
});

// Alias pool -> flowPool so all endpoints read/write exclusively from FLOW DB
const pool = flowPool;

// Universal Phone Number Normalizer (handles Arabic numerals, 0-prefixes, +961 0..., international)
function normalizePhone(input) {
  if (!input) return "";

  // 1. Convert Eastern Arabic numerals (٠-٩) and Persian numerals (۰-۹) to standard ASCII digits
  let normalized = String(input)
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));

  // 2. Strip all non-digit characters
  let digits = normalized.replace(/\D/g, "");
  if (!digits) return "";

  // 3. Strip international prefix '00'
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }

  // 4. Handle Lebanese numbers with country code 961
  if (digits.startsWith("961")) {
    let rest = digits.slice(3);
    // Remove leading zero if entered e.g. +961 03 xxx xxx or +961 070 xxx xxx
    if (rest.startsWith("0")) {
      rest = rest.slice(1);
    }
    return `961${rest}`;
  }

  // 5. Handle domestic Lebanese numbers starting with 0 (e.g. 03..., 070..., 071..., 076..., 081..., 01..., etc.)
  if (digits.startsWith("0")) {
    return `961${digits.slice(1)}`;
  }

  // 6. Handle 7 or 8 digit local Lebanese numbers without leading 0 or country code (e.g. 3123456, 70123456, 71123456, 81123456)
  if (digits.length === 7 || digits.length === 8) {
    return `961${digits}`;
  }

  // 7. Otherwise return cleaned digits for international numbers (e.g. 1..., 33..., 971..., etc.)
  return digits;
}



app.use(express.json());
app.use(cookieParser());

// ── Main Customer PWA ─────────────────────────────────────────
app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});

app.get('/manifest.json', (req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(__dirname, 'public', 'manifest.json'));
});

app.use(express.static(path.join(__dirname, 'public')));

// ── Driver PWA ────────────────────────────────────────────────

// PWA Icons (SVG — Chrome 93+ supports SVG in manifest)
app.get('/driver-icon.svg', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <rect width="512" height="512" rx="100" fill="#0a0a0a"/>
    <rect x="20" y="20" width="472" height="472" rx="80" fill="#e66e19"/>
    <text x="256" y="320" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="260" fill="#fff">🛵</text>
  </svg>`);
});

// Manifest for PWA installability
app.get('/driver-manifest.json', (req, res) => {
  res.json({
    name: 'OVR LOAD — Driver',
    short_name: 'Driver',
    description: 'OVR LOAD Driver Dispatch App',
    start_url: '/driver',
    scope: '/driver',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#e66e19',
    orientation: 'portrait',
    icons: [
      { src: '/driver-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }
    ],
    shortcuts: [
      { name: 'View Orders', url: '/driver', icons: [{ src: '/driver-icon.svg', sizes: 'any' }] }
    ]
  });
});

// Driver PWA — full page
app.get('/driver', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'driver.html'));
});

// Service worker — network-first, fallback to cache
app.get('/driver-sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.send(`
const CACHE = 'driver-v5';
const SHELL = ['/driver', '/driver-manifest.json', '/driver-icon.svg', 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  // Never cache API calls — always go to network
  if (e.request.url.includes('/api/')) return;
  // Network-first for everything else, fall back to cache
  e.respondWith(
    fetch(e.request)
      .then(r => { caches.open(CACHE).then(c => c.put(e.request, r.clone())); return r; })
      .catch(() => caches.match(e.request))
  );
});
`);
});

// Page Routes

app.get('/admin', (req, res) => {
  const cookiePasscode = req.cookies.admin_passcode;
  const adminPasscode = process.env.ADMIN_PASSCODE;
  
  if (adminPasscode && cookiePasscode === adminPasscode) {
    res.sendFile(path.join(__dirname, 'private', 'admin.html'));
  } else {
    res.redirect('/login');
  }
});

app.get('/login', (req, res) => {
  const cookiePasscode = req.cookies.admin_passcode;
  const adminPasscode = process.env.ADMIN_PASSCODE;
  
  if (adminPasscode && cookiePasscode === adminPasscode) {
    res.redirect('/admin');
  } else {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
  }
});

// Authentication check middleware
function requireAuth(req, res, next) {
  const adminPasscode = process.env.ADMIN_PASSCODE;
  if (!adminPasscode) {
    return res.status(500).json({ error: 'Server configuration error' });
  }

  const authHeader = req.headers['authorization'];
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.replace('Bearer ', '').trim();
  }

  const customHeader = req.headers['x-admin-passcode'];
  const cookiePasscode = req.cookies['admin_passcode'];

  if (
    token === adminPasscode ||
    (customHeader && customHeader.trim() === adminPasscode) ||
    cookiePasscode === adminPasscode
  ) {
    return next();
  }

  res.status(401).json({ error: 'Unauthorized' });
}

// API Routes

// GET /api/products — reads OVRLOAD menu directly from FLOW DB (product_concept_configurations + products + categories)
app.get('/api/products', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const result = await flowPool.query(
      `SELECT
        p.id,
        COALESCE(NULLIF(pcc.display_name, ''), p.name) as name,
        COALESCE(NULLIF(pcc.description, ''), p.description) as description,
        COALESCE(c.name, 'Uncategorized') as category,
        COALESCE(pcc.selling_price, p.price, p.unit_price_usd, 0)::float as unit_price_usd,
        COALESCE(NULLIF(pcc.main_image_url, ''), p.image_url) as image_url,
        COALESCE(pcc.display_order, p.display_order, 0) as sort_order,
        CASE WHEN pcc.is_available = false THEN 'Out of Stock' ELSE COALESCE(p.status, 'Available') END as status,
        p.created_at,
        COALESCE(
          (SELECT json_agg(json_build_object(
            'id', pc.id,
            'name', pc.ingredient,
            'customization_type', pc.customization_type,
            'price', COALESCE(pc.price, 0)::float,
            'option_group_name', COALESCE(pc.option_group_name, ci.option_group_name),
            'is_required', COALESCE(pc.is_required, ci.is_required, false),
            'is_multi_select', COALESCE(pc.is_multi_select, ci.is_multi_select, false)
          ) ORDER BY pc.id ASC)
           FROM public.product_customizations pc
           LEFT JOIN public.customization_items ci ON pc.customization_item_id = ci.id
           WHERE pc.product_id = p.id AND pc.is_active = true
          ), '[]'::json
        ) as customizations
       FROM public.product_concept_configurations pcc
       JOIN public.products p ON p.id::text = pcc.product_id::text
       LEFT JOIN public.categories c ON c.id::text = COALESCE(NULLIF(pcc.menu_category_id::text, ''), p.category_id::text)
       WHERE pcc.concept_id = $1
         AND pcc.is_active = true
         AND p.is_active = true
         AND (p.status IS NULL OR p.status != 'Hide from Menu')
       ORDER BY
         CASE WHEN c.concept_id = $1 THEN 0 ELSE 1 END ASC,
         COALESCE(c.display_order, 9999) ASC,
         c.name ASC,
         COALESCE(pcc.display_order, p.display_order, 0) ASC,
         COALESCE(NULLIF(pcc.display_name, ''), p.name) ASC`,
      [FLOW_OVRLOAD_CONCEPT_ID]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching products:', error);
    res.status(500).json({ error: 'Database Connection Error: ' + error.message });
  }
});

// GET /api/pos/products — reads OVRLOAD catalog & settings from FLOW DB
app.get('/api/pos/products', async (req, res) => {
  try {
    const categoriesResult = await flowPool.query(
      `SELECT DISTINCT c.id, c.name, c.image_url, c.display_order, c.is_active,
              CASE WHEN c.concept_id = $1 THEN 0 ELSE 1 END as concept_rank
       FROM public.categories c
       WHERE c.is_active = true
         AND (
           c.concept_id = $1
           OR c.id::text IN (
             SELECT COALESCE(NULLIF(pcc.menu_category_id::text, ''), p.category_id::text)
             FROM public.product_concept_configurations pcc
             JOIN public.products p ON p.id::text = pcc.product_id::text
             WHERE pcc.concept_id = $1 AND pcc.is_active = true AND p.is_active = true
           )
         )
       ORDER BY concept_rank ASC, c.display_order ASC, c.name ASC`,
      [FLOW_OVRLOAD_CONCEPT_ID]
    );

    const productsResult = await flowPool.query(
      `SELECT
        p.id,
        COALESCE(NULLIF(pcc.display_name, ''), p.name) as name,
        COALESCE(NULLIF(pcc.description, ''), p.description) as description,
        COALESCE(pcc.selling_price, p.price, p.unit_price_usd, 0)::float as unit_price_usd,
        COALESCE(NULLIF(pcc.main_image_url, ''), p.image_url) as image_url,
        COALESCE(c.id, p.category_id) as category_id,
        COALESCE(c.name, 'Uncategorized') as category_name,
        COALESCE(pcc.display_order, p.display_order, 0) as sort_order,
        CASE WHEN pcc.is_available = false THEN 'Out of Stock' ELSE COALESCE(p.status, 'Available') END as status,
        COALESCE(
          (SELECT json_agg(json_build_object(
            'id', pc.id,
            'ingredient', pc.ingredient,
            'name', pc.ingredient,
            'customization_type', pc.customization_type,
            'price', COALESCE(pc.price, 0)::float,
            'option_group_name', COALESCE(pc.option_group_name, ci.option_group_name),
            'is_required', COALESCE(pc.is_required, ci.is_required, false),
            'is_multi_select', COALESCE(pc.is_multi_select, ci.is_multi_select, false)
          ) ORDER BY pc.id ASC)
           FROM public.product_customizations pc
           LEFT JOIN public.customization_items ci ON pc.customization_item_id = ci.id
           WHERE pc.product_id = p.id AND pc.is_active = true
          ), '[]'::json
        ) as customizations
       FROM public.product_concept_configurations pcc
       JOIN public.products p ON p.id::text = pcc.product_id::text
       LEFT JOIN public.categories c ON c.id::text = COALESCE(NULLIF(pcc.menu_category_id::text, ''), p.category_id::text)
       WHERE pcc.concept_id = $1
         AND pcc.is_active = true
         AND p.is_active = true
         AND (p.status IS NULL OR p.status != 'Hide from Menu')
       ORDER BY
         CASE WHEN c.concept_id = $1 THEN 0 ELSE 1 END ASC,
         COALESCE(c.display_order, 9999) ASC,
         c.name ASC,
         COALESCE(pcc.display_order, p.display_order, 0) ASC,
         COALESCE(NULLIF(pcc.display_name, ''), p.name) ASC`,
      [FLOW_OVRLOAD_CONCEPT_ID]
    );

    let settingsObj = {};
    try {
      const settingsResult = await flowPool.query('SELECT setting_key, setting_value FROM public.app_settings');
      (settingsResult.rows || []).forEach(row => {
        settingsObj[row.setting_key] = row.setting_value;
      });
    } catch (e) {
      console.warn("Could not query app_settings:", e.message);
    }

    res.json({
      categories: categoriesResult.rows || [],
      products: productsResult.rows || [],
      settings: {
        toters_discount_percent: parseFloat(settingsObj.toters_discount_percent || "15"),
        noknok_discount_percent: parseFloat(settingsObj.noknok_discount_percent || "15"),
        print_server_ip: settingsObj.print_server_ip || "",
        print_server_port: settingsObj.print_server_port || "9191"
      }
    });
  } catch (error) {
    console.error('Error fetching POS products:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET /api/pos/orders — reads OVRLOAD orders from FLOW DB (pos_orders)
app.get('/api/pos/orders', async (req, res) => {
  try {
    const type = req.query.type || 'all';
    const restaurantId = req.query.restaurant_id || req.headers['x-restaurant-id'] || null;
    const branchId = req.query.branch_id || null;

    const whereConditions = ['o.concept_id = $1'];
    const params = [FLOW_OVRLOAD_CONCEPT_ID];

    if (type === 'pending') {
      whereConditions.push("o.status = 'pending'");
    } else if (type === 'held') {
      whereConditions.push("o.status = 'held'");
    }

    if (restaurantId) {
      params.push(restaurantId);
      whereConditions.push(`o.restaurant_id::text = $${params.length}`);
    }

    if (branchId) {
      params.push(String(branchId));
      whereConditions.push(`o.branch_id::text = $${params.length}`);
    }

    const whereClause = ` WHERE ${whereConditions.join(' AND ')}`;

    const query = `
      SELECT
        o.id,
        o.branch_id,
        o.restaurant_id,
        o.order_type,
        o.order_source,
        o.payment_method,
        o.delivery_address,
        o.customer_name,
        o.customer_phone,
        o.subtotal_amount::float,
        o.delivery_fee::float,
        o.discount_amount::float,
        o.total_amount::float,
        o.status,
        o.special_instructions,
        o.cancellation_reason as void_reason,
        o.created_at,
        COALESCE(
          (SELECT json_agg(json_build_object(
            'id', oi.id,
            'product_id', oi.product_id,
            'quantity', oi.quantity,
            'unit_price', oi.unit_price::float,
            'total_price', oi.total_price::float,
            'customizations', oi.customizations,
            'comment', oi.comment,
            'product_name', COALESCE(oi.product_name, p.name, 'Item')
          ))
           FROM public.pos_order_items oi
           LEFT JOIN public.products p ON oi.product_id::text = p.id::text
           WHERE oi.order_id = o.id
          ), '[]'::json
        ) as items
      FROM public.pos_orders o
      ${whereClause}
      ORDER BY o.created_at DESC
      LIMIT 50
    `;

    const result = await flowPool.query(query, params);
    res.json({ orders: result.rows || [] });
  } catch (error) {
    console.error('Error fetching POS orders:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/pos/orders — writes OVRLOAD POS orders to FLOW DB (pos_orders)
app.post('/api/pos/orders', async (req, res) => {
  const client = await flowPool.connect();
  try {
    const {
      branchId = FLOW_BRANCH_ID,
      restaurantId = FLOW_RESTAURANT_ID,
      orderType = "pickup",
      orderSource = "POS",
      paymentMethod = "Cash",
      customerName = "",
      customerPhone = "",
      deliveryAddress = "",
      specialInstructions = "",
      status = "preparing",
      items = [],
      subtotal = 0,
      deliveryFee = 0,
      discountAmount = 0,
      total = 0
    } = req.body;

    const activeRestId = restaurantId || req.headers['x-restaurant-id'] || FLOW_RESTAURANT_ID;
    const activeBranchId = String(branchId || FLOW_BRANCH_ID);
    const itemsCount = items.reduce((sum, it) => sum + parseInt(it.quantity || it.qty || 1, 10), 0);

    if (!items || items.length === 0) {
      return res.status(400).json({ error: "Cannot create an empty order" });
    }

    await client.query('BEGIN');
    const orderResult = await client.query(
      `INSERT INTO public.pos_orders (
        branch_id, restaurant_id, concept_id, order_type, order_source, sales_channel, payment_method,
        customer_name, customer_phone, delivery_address, special_instructions,
        status, subtotal_amount, delivery_fee, discount_amount, total_amount,
        items_count, version, inventory_status, data_provenance, source_system, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14, $15, $16,
        $17, 1, 'PENDING', 'GENUINE_OPERATIONAL', 'OVRLOAD_WEB', NOW(), NOW()
      )
      RETURNING id, created_at`,
      [
        activeBranchId, activeRestId, FLOW_OVRLOAD_CONCEPT_ID, orderType, orderSource, orderSource, paymentMethod,
        customerName || 'Walk-in', customerPhone || '', deliveryAddress || '', specialInstructions || '',
        status, subtotal, deliveryFee, discountAmount, total, itemsCount
      ]
    );

    const newOrder = orderResult.rows[0];
    const orderId = newOrder.id;

    for (const item of items) {
      const unitPrice = parseFloat(item.unit_price || item.unit_price_usd || 0);
      const qty = parseInt(item.quantity || item.qty || 1, 10);
      const totalPrice = unitPrice * qty;
      const custText = Array.isArray(item.customizations)
        ? item.customizations.map(c => typeof c === "string" ? c : (c.ingredient || c.name)).join(", ")
        : (item.customizations || null);
      const commentText = item.comment || item.note || null;
      const prodName = item.name || item.product_name || null;

      await client.query(
        `INSERT INTO public.pos_order_items (order_id, product_id, product_name, quantity, unit_price, total_price, customizations, comment, concept_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [orderId, String(item.product_id || item.id || ''), prodName, qty, unitPrice, totalPrice, custText, commentText, FLOW_OVRLOAD_CONCEPT_ID]
      );
    }

    await client.query('COMMIT');

    if (customerPhone && (status === 'preparing' || status === 'confirmed' || status === 'accepted')) {
      try {
        await sendCustomerPreparingNotification(orderId, customerPhone, total);
      } catch (notifErr) {
        console.error('Error sending order_preparing notification from POS order creation:', notifErr.message);
      }
    }

    res.json({
      success: true,
      orderId,
      order: {
        id: orderId,
        restaurant_id: activeRestId,
        order_source: orderSource,
        payment_method: paymentMethod,
        total_amount: total,
        status,
        created_at: newOrder.created_at
      }
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error("Error in POST /api/pos/orders:", error);
    res.status(500).json({ error: error.message });
  } finally {
    client.release();
  }
});

// POST /api/products (Admin only)
app.post('/api/products', requireAuth, async (req, res) => {
  try {
    const { name, description, category, unit_price_usd, image_url, sort_order } = req.body;

    if (!name || !category || unit_price_usd === undefined || unit_price_usd === null) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const price = parseFloat(unit_price_usd);
    if (isNaN(price) || price < 0) {
      return res.status(400).json({ error: 'Invalid price value' });
    }

    const sortOrderVal = parseInt(sort_order, 10);
    const sortOrder = isNaN(sortOrderVal) ? 0 : sortOrderVal;

    const result = await pool.query(
      'INSERT INTO ovrload_products (name, description, category, unit_price_usd, image_url, sort_order) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, description, category, unit_price_usd::float as unit_price_usd, image_url, sort_order, created_at',
      [name.trim(), description?.trim() || '', category.trim(), price, image_url?.trim() || '', sortOrder]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error creating product:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PUT /api/products/reorder (Admin only) — bulk update display_order in FLOW DB
app.put('/api/products/reorder', requireAuth, async (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items array is required' });
  }

  const client = await flowPool.connect();
  try {
    await client.query('BEGIN');
    let updated = 0;
    for (const item of items) {
      if (item.id === undefined || item.id === null) continue;
      const sortOrder = parseInt(item.sort_order, 10);
      if (isNaN(sortOrder)) continue;
      const r = await client.query(
        `UPDATE public.product_concept_configurations
         SET display_order = $1, updated_at = NOW()
         WHERE product_id::text = $2::text AND concept_id = $3`,
        [sortOrder, String(item.id), FLOW_OVRLOAD_CONCEPT_ID]
      );
      updated += r.rowCount || 0;
    }
    await client.query('COMMIT');
    res.json({ success: true, updated });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error reordering products:', error);
    res.status(500).json({ error: 'Failed to reorder products: ' + error.message });
  } finally {
    client.release();
  }
});

// PUT /api/products/:id (Admin only) — updates FLOW DB product_concept_configurations
app.put('/api/products/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, category, unit_price_usd, image_url, sort_order } = req.body;

    if (!name || !category || unit_price_usd === undefined || unit_price_usd === null) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const price = parseFloat(unit_price_usd);
    if (isNaN(price) || price < 0) {
      return res.status(400).json({ error: 'Invalid price value' });
    }

    const sortOrderVal = parseInt(sort_order, 10);
    const sortOrder = isNaN(sortOrderVal) ? 0 : sortOrderVal;

    const checkProduct = await flowPool.query(
      `SELECT id FROM public.product_concept_configurations
       WHERE product_id::text = $1::text AND concept_id = $2`,
      [String(id), FLOW_OVRLOAD_CONCEPT_ID]
    );
    if (checkProduct.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    // Resolve category id if category name matches an active category
    let categoryId = null;
    const catRes = await flowPool.query(
      `SELECT id FROM public.categories
       WHERE LOWER(name) = LOWER($1) AND is_active = true
       ORDER BY CASE WHEN concept_id = $2 THEN 0 ELSE 1 END ASC
       LIMIT 1`,
      [category.trim(), FLOW_OVRLOAD_CONCEPT_ID]
    );
    if (catRes.rows.length > 0) {
      categoryId = catRes.rows[0].id;
    }

    await flowPool.query(
      `UPDATE public.product_concept_configurations
       SET display_name = $1,
           description = $2,
           selling_price = $3,
           main_image_url = $4,
           display_order = $5,
           menu_category_id = COALESCE($6, menu_category_id),
           updated_at = NOW()
       WHERE product_id::text = $7::text AND concept_id = $8`,
      [
        name.trim(),
        description?.trim() || '',
        price,
        image_url?.trim() || '',
        sortOrder,
        categoryId,
        String(id),
        FLOW_OVRLOAD_CONCEPT_ID
      ]
    );

    res.json({
      id: isNaN(Number(id)) ? id : Number(id),
      name: name.trim(),
      description: description?.trim() || '',
      category: category.trim(),
      unit_price_usd: price,
      image_url: image_url?.trim() || '',
      sort_order: sortOrder
    });
  } catch (error) {
    console.error('Error updating product:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// DELETE /api/products/:id (Admin only)
app.delete('/api/products/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;

    const checkProduct = await pool.query('SELECT id FROM ovrload_products WHERE id = $1', [id]);
    if (checkProduct.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    await pool.query('DELETE FROM ovrload_products WHERE id = $1', [id]);
    res.json({ message: 'Product deleted successfully' });
  } catch (error) {
    console.error('Error deleting product:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/reports/category-summary — Category totals (items & amount per category) from FLOW DB
app.get('/api/reports/category-summary', async (req, res) => {
  try {
    const invRes = await flowPool.query(`
      SELECT
        COALESCE(c.name, 'Uncategorized') as category,
        COUNT(p.id)::int as total_products,
        COALESCE(SUM(COALESCE(pcc.selling_price, p.price)::numeric), 0)::float as total_inventory_amount
      FROM public.product_concept_configurations pcc
      JOIN public.products p ON p.id::text = pcc.product_id::text
      LEFT JOIN public.categories c ON c.id::text = COALESCE(NULLIF(pcc.menu_category_id::text, ''), p.category_id::text)
      WHERE pcc.concept_id = $1 AND pcc.is_active = true AND p.is_active = true AND COALESCE(p.status, 'Available') = 'Available'
      GROUP BY COALESCE(c.name, 'Uncategorized')
    `, [FLOW_OVRLOAD_CONCEPT_ID]);

    const salesRes = await flowPool.query(`
      SELECT
        COALESCE(c.name, 'Uncategorized') as category,
        COALESCE(SUM(oi.quantity), 0)::int as total_items_sold,
        COALESCE(SUM(oi.total_price::numeric), 0)::float as total_sales_amount
      FROM public.pos_order_items oi
      JOIN public.pos_orders o ON oi.order_id = o.id
      LEFT JOIN public.products p ON oi.product_id::text = p.id::text
      LEFT JOIN public.categories c ON p.category_id = c.id
      WHERE o.concept_id = $1 AND COALESCE(o.status, '') != 'cancelled' AND COALESCE(o.is_canceled, false) = false
      GROUP BY COALESCE(c.name, 'Uncategorized')
    `, [FLOW_OVRLOAD_CONCEPT_ID]);

    const categoryMap = {};

    invRes.rows.forEach(r => {
      categoryMap[r.category] = {
        category: r.category,
        total_products: parseInt(r.total_products, 10) || 0,
        total_inventory_amount: parseFloat(r.total_inventory_amount) || 0,
        total_items_sold: 0,
        total_sales_amount: 0
      };
    });

    salesRes.rows.forEach(r => {
      if (!categoryMap[r.category]) {
        categoryMap[r.category] = {
          category: r.category,
          total_products: 0,
          total_inventory_amount: 0,
          total_items_sold: 0,
          total_sales_amount: 0
        };
      }
      categoryMap[r.category].total_items_sold = parseInt(r.total_items_sold, 10) || 0;
      categoryMap[r.category].total_sales_amount = parseFloat(r.total_sales_amount) || 0;
    });

    const categories = Object.values(categoryMap).sort((a, b) => a.category.localeCompare(b.category));

    const totals = categories.reduce((acc, cat) => {
      acc.total_products += cat.total_products;
      acc.total_inventory_amount += cat.total_inventory_amount;
      acc.total_items_sold += cat.total_items_sold;
      acc.total_sales_amount += cat.total_sales_amount;
      return acc;
    }, { total_products: 0, total_inventory_amount: 0, total_items_sold: 0, total_sales_amount: 0 });

    res.json({ categories, totals });
  } catch (error) {
    console.error('Error generating category report:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/categories — reads OVRLOAD categories from FLOW DB
app.get('/api/categories', async (req, res) => {
  try {
    const result = await flowPool.query(
      `SELECT DISTINCT c.name, c.display_order as sort_order,
              CASE WHEN c.concept_id = $1 THEN 0 ELSE 1 END as concept_rank
       FROM public.categories c
       WHERE c.is_active = true
         AND (
           c.concept_id = $1
           OR c.id::text IN (
             SELECT COALESCE(NULLIF(pcc.menu_category_id::text, ''), p.category_id::text)
             FROM public.product_concept_configurations pcc
             JOIN public.products p ON p.id::text = pcc.product_id::text
             WHERE pcc.concept_id = $1 AND pcc.is_active = true AND p.is_active = true
           )
         )
       ORDER BY concept_rank ASC, c.display_order ASC, c.name ASC`,
      [FLOW_OVRLOAD_CONCEPT_ID]
    );
    res.json(result.rows.map(r => ({ name: r.name, sort_order: r.sort_order })));
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// POST /api/categories (Admin only) — updates display_order in FLOW DB public.categories
app.post('/api/categories', requireAuth, async (req, res) => {
  try {
    const { name, sort_order } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Category name is required' });
    }

    const sortOrderVal = parseInt(sort_order, 10);
    const sortOrder = isNaN(sortOrderVal) ? 0 : sortOrderVal;

    const result = await flowPool.query(
      `UPDATE public.categories
       SET display_order = $1
       WHERE LOWER(name) = LOWER($2)
         AND is_active = true
         AND (
           concept_id = $3
           OR id::text IN (
             SELECT COALESCE(NULLIF(pcc.menu_category_id::text, ''), p.category_id::text)
             FROM public.product_concept_configurations pcc
             JOIN public.products p ON p.id::text = pcc.product_id::text
             WHERE pcc.concept_id = $3 AND pcc.is_active = true AND p.is_active = true
           )
         )
       RETURNING name, display_order as sort_order`,
      [sortOrder, name.trim(), FLOW_OVRLOAD_CONCEPT_ID]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Category not found' });
    }

    res.status(200).json(result.rows[0]);
  } catch (error) {
    console.error('Error saving category:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// POST /api/auth
app.post('/api/auth', (req, res) => {
  const { passcode } = req.body;
  const adminPasscode = process.env.ADMIN_PASSCODE;

  if (!adminPasscode) {
    return res.status(500).json({ error: 'Server configuration error' });
  }

  if (passcode === adminPasscode) {
    res.cookie('admin_passcode', passcode, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 1000 * 60 * 60 * 24 * 7 // 7 days
    });
    return res.json({ authenticated: true });
  }

  res.status(401).json({ authenticated: false, error: 'Invalid passcode' });
});

// GET /api/auth
app.get('/api/auth', (req, res) => {
  const adminPasscode = process.env.ADMIN_PASSCODE;
  const cookiePasscode = req.cookies['admin_passcode'];

  if (adminPasscode && cookiePasscode === adminPasscode) {
    return res.json({ authenticated: true });
  }

  res.status(401).json({ authenticated: false });
});

// GET /api/branches — reads OVRLOAD Cloud Kitchen branch from FLOW DB
app.get('/api/branches', async (req, res) => {
  try {
    const result = await flowPool.query(
      `SELECT id, name, phone, location, latitude, longitude, delivery_start_time, delivery_end_time, orders_active,
              COALESCE(operational_status, 'open') as operational_status, closure_reason, weekday_schedule
       FROM public.branches
       WHERE id = $1 AND is_active = true AND COALESCE(operational_status, 'open') != 'closed' AND COALESCE(orders_active, true) = true
       ORDER BY name ASC`,
      [FLOW_OVRLOAD_BRANCH_ID]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching branches:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

function getBeirutDateStr(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Beirut',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function setBranchStatusCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
}

app.options('/api/branch-status', (req, res) => {
  setBranchStatusCors(res);
  res.status(204).end();
});

// GET /api/branch-status — fetch active operational status & schedule for customer app from FLOW DB
// Respects same-day POS manual override (open or closed), automatically reverting to saved schedule after the day ends.
app.get('/api/branch-status', async (req, res) => {
  setBranchStatusCors(res);
  try {
    const result = await flowPool.query(
      `SELECT id, name, phone, is_active, orders_active,
              LEFT(COALESCE(opening_time::text, '12:00'), 5) as opening_time,
              LEFT(COALESCE(closing_time::text, '23:00'), 5) as closing_time,
              COALESCE(operational_status, 'open') as operational_status,
              closure_reason, weekday_schedule
       FROM public.branches
       WHERE id = $1 LIMIT 1`,
      [FLOW_OVRLOAD_BRANCH_ID]
    );
    if (result.rows.length === 0) {
      return res.json({ isOpen: true, operational_status: 'open', manual_override: null });
    }
    const branch = result.rows[0];
    const todayBeirut = getBeirutDateStr();

    // Check same-day POS manual override in FLOW app_settings
    let override = null;
    try {
      const ovRes = await flowPool.query(
        "SELECT setting_value FROM public.app_settings WHERE setting_key IN ('ovrload_pos_store_status_override', 'pos_store_status_override') ORDER BY CASE WHEN setting_key = 'ovrload_pos_store_status_override' THEN 0 ELSE 1 END LIMIT 1"
      );
      if (ovRes.rows.length > 0 && ovRes.rows[0].setting_value) {
        override = JSON.parse(ovRes.rows[0].setting_value);
      }
    } catch (ovErr) {
      console.warn('[branch-status] Could not parse ovrload_pos_store_status_override:', ovErr.message);
    }

    if (override && override.date) {
      const isExpiredDay = override.date !== todayBeirut;
      const isExpiredHour = override.status === 'closed_hour' && override.expiresAt && Date.now() >= new Date(override.expiresAt).getTime();

      if (isExpiredDay || isExpiredHour) {
        // Day finished (or 1-hour pause elapsed) -> revert automatically to initial saved schedule settings
        try {
          await flowPool.query("DELETE FROM public.app_settings WHERE setting_key = 'ovrload_pos_store_status_override'");
          await flowPool.query(
            `UPDATE public.branches
             SET operational_status = 'open',
                 closure_reason = NULL,
                 orders_active = true,
                 is_active = true,
                 updated_at = NOW()
             WHERE id = $1`,
            [FLOW_OVRLOAD_BRANCH_ID]
          );
          branch.operational_status = 'open';
          branch.closure_reason = null;
          branch.orders_active = true;
          branch.is_active = true;
        } catch (resetErr) {
          console.warn('[branch-status] Auto-reset warning:', resetErr.message);
        }
        override = null;
      }
    }

    if (override && override.status) {
      branch.manual_override = override.status;
      branch.override_date = override.date;
      branch.operational_status = override.status;
      branch.closure_reason = override.status === 'open' ? null : (override.reason || branch.closure_reason || null);
      branch.orders_active = override.status === 'open';
      branch.is_active = override.status !== 'closed';
    } else {
      branch.manual_override = null;
      branch.override_date = null;
      if ((branch.orders_active === false || branch.is_active === false) && branch.operational_status === 'open') {
        branch.operational_status = 'closed';
      }
    }

    res.json(branch);
  } catch (error) {
    console.error('Error fetching branch status:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PUT /api/branch-status — Set same-day POS manual override in FLOW DB (open / closed / closed_hour / closed_today)
app.put('/api/branch-status', async (req, res) => {
  setBranchStatusCors(res);
  try {
    const body = req.body || {};
    const allowed = ['open', 'closed', 'closed_hour', 'closed_today'];
    const status = allowed.includes(body.operational_status) ? body.operational_status : 'open';
    const finalReason = status !== 'open' ? (body.closure_reason || 'Overloaded') : null;
    const todayBeirut = getBeirutDateStr();
    const expiresAt = status === 'closed_hour' ? new Date(Date.now() + 60 * 60 * 1000).toISOString() : null;

    const overridePayload = JSON.stringify({
      status,
      reason: finalReason,
      date: todayBeirut,
      expiresAt,
      updatedAt: new Date().toISOString()
    });

    // Save same-day override in FLOW app_settings
    const updSetting = await flowPool.query(
      "UPDATE public.app_settings SET setting_value = $1, updated_at = NOW() WHERE setting_key = 'ovrload_pos_store_status_override'",
      [overridePayload]
    );
    if (updSetting.rowCount === 0) {
      await flowPool.query(
        "INSERT INTO public.app_settings (setting_key, setting_value, restaurant_id, created_at, updated_at) VALUES ('ovrload_pos_store_status_override', $1, $2, NOW(), NOW())",
        [overridePayload, FLOW_RESTAURANT_ID]
      );
    }

    // Update Cloud Kitchen row in FLOW branches
    const updBranch = await flowPool.query(
      `UPDATE public.branches
       SET operational_status = $1,
           closure_reason = $2,
           orders_active = $3,
           is_active = $4,
           updated_at = NOW()
       WHERE id = $5
       RETURNING id, name, phone, is_active, orders_active,
                 LEFT(COALESCE(opening_time::text, '12:00'), 5) as opening_time,
                 LEFT(COALESCE(closing_time::text, '23:00'), 5) as closing_time,
                 operational_status, closure_reason, weekday_schedule`,
      [status, finalReason, status === 'open', status !== 'closed', FLOW_OVRLOAD_BRANCH_ID]
    );

    const branch = updBranch.rows[0] || {
      id: FLOW_OVRLOAD_BRANCH_ID,
      name: body.name || 'Cloud Kitchen',
      operational_status: status,
      closure_reason: finalReason,
      orders_active: status === 'open',
      is_active: status !== 'closed'
    };

    res.json({
      success: true,
      branch: {
        ...branch,
        manual_override: status,
        override_date: todayBeirut
      }
    });
  } catch (error) {
    console.error('Error updating branch status:', error);
    res.status(500).json({ error: 'Failed to update branch status: ' + error.message });
  }
});

// Cache concept WhatsApp sender numbers from FLOW DB (concept_messaging_configurations)
const conceptSenderCache = new Map();
const CONCEPT_SENDER_CACHE_TTL_MS = 5 * 60 * 1000;

async function resolveConceptWhatsAppSender(conceptId) {
  const defaultOvrloadSender = (process.env.INFOBIP_WHATSAPP_SENDER || '96181202607').replace('+', '').trim();
  if (!conceptId) return defaultOvrloadSender;

  const key = String(conceptId).trim().toLowerCase();
  const cached = conceptSenderCache.get(key);
  if (cached && (Date.now() - cached.ts) < CONCEPT_SENDER_CACHE_TTL_MS) {
    return cached.sender;
  }

  let resolvedSender = null;
  try {
    const res = await flowPool.query(
      `SELECT whatsapp_sender_number FROM public.concept_messaging_configurations WHERE concept_id = $1 LIMIT 1`,
      [conceptId]
    );
    if (res.rows.length > 0 && res.rows[0].whatsapp_sender_number) {
      const digits = String(res.rows[0].whatsapp_sender_number).replace(/\D/g, '');
      if (digits.length >= 8) {
        resolvedSender = digits;
      }
    }
  } catch (err) {
    console.warn('[resolveConceptWhatsAppSender] DB lookup warning:', err.message);
  }

  if (!resolvedSender) {
    if (key === '00000000-0000-0000-0000-000000000002' || key === 'ovrload') {
      resolvedSender = defaultOvrloadSender;
    } else if (key === '00000000-0000-0000-0000-000000000001' || key === 'neo') {
      resolvedSender = '96176489078';
    }
  }

  conceptSenderCache.set(key, { sender: resolvedSender, ts: Date.now() });
  return resolvedSender;
}

// OPTIONS /api/pos/dispatch-driver — CORS preflight for POS driver dispatch
app.options('/api/pos/dispatch-driver', (req, res) => {
  setBranchStatusCors(res);
  res.status(204).end();
});

// POST /api/pos/dispatch-driver — Send WhatsApp driver request via Infobip approved 'driver_request' template
app.post('/api/pos/dispatch-driver', async (req, res) => {
  setBranchStatusCors(res);
  try {
    const { orderId, conceptId, etaMinutes, phone, driverPhone, messageText: clientMessageText } = req.body || {};
    const rawTarget = driverPhone || phone || '9613826136';
    const targetPhone = normalizePhone(rawTarget) || '9613826136';
    const senderNumber = (await resolveConceptWhatsAppSender(conceptId)) || (process.env.INFOBIP_WHATSAPP_SENDER || '96181202607').replace('+', '').trim();

    const isNow = etaMinutes === 'Now' || etaMinutes === 0 || etaMinutes === '0';
    const cleanMins = String(etaMinutes || '').replace(/[^0-9]/g, '');
    const mins = cleanMins ? parseInt(cleanMins, 10) : 15;
    const etaText = isNow ? 'Now' : `in ${mins}'`;

    const orderNum = orderId ? (String(orderId).trim().startsWith('#') ? String(orderId).trim() : `#${String(orderId).trim()}`) : '';
    const templateParam = orderNum ? `${orderNum} ${etaText}`.trim() : etaText;
    const messageText = clientMessageText || `Hello, driver needed for Order ${templateParam}\nThank you`;

    let usedTemplate = false;
    let apiResult = null;

    // 1. Send via approved Infobip WhatsApp template 'driver_request'
    try {
      const tplRes = await sendWhatsAppTemplate({
        to: targetPhone,
        templateName: 'driver_request',
        placeholders: [templateParam],
        language: 'en',
        sender: senderNumber
      });
      if (tplRes && (tplRes.ok || tplRes.success)) {
        usedTemplate = true;
        apiResult = tplRes;
      }
    } catch (tplErr) {
      console.warn('[pos/dispatch-driver] Template send failed, falling back to free-form:', tplErr.message);
    }

    // 2. Fallback to free-form WhatsApp text ONLY if template failed
    if (!usedTemplate) {
      const apiKey = process.env.INFOBIP_API_KEY || "d42824b2b707759420c14250c320ec7b-449822b8-55e1-4d67-906f-8a19af1d302e";
      const baseUrl = (process.env.INFOBIP_BASE_URL || "https://y4r1q1.api.infobip.com").replace(/\/$/, "");
      const ffRes = await fetch(`${baseUrl}/whatsapp/1/message/text`, {
        method: 'POST',
        headers: {
          'Authorization': `App ${apiKey}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          from: senderNumber,
          to: targetPhone,
          content: { text: messageText }
        })
      });
      apiResult = await ffRes.json().catch(() => ({}));
    }

    return res.json({
      success: true,
      usedTemplate,
      senderNumber,
      targetPhone,
      templateParamSent: templateParam,
      messageText,
      result: apiResult
    });
  } catch (error) {
    console.error('[pos/dispatch-driver] Error:', error);
    return res.status(500).json({ success: false, error: 'Failed to dispatch driver: ' + error.message });
  }
});

// OPTIONS /api/pos/notify-customer — CORS preflight for multi-concept customer WhatsApp status notifications
app.options('/api/pos/notify-customer', (req, res) => {
  setBranchStatusCors(res);
  res.status(204).end();
});

// POST /api/pos/notify-customer — Concept-aware Infobip WhatsApp customer lifecycle notifications
app.post('/api/pos/notify-customer', async (req, res) => {
  setBranchStatusCors(res);
  try {
    const {
      orderId,
      conceptId,
      event,
      customerPhone,
      orderType,
      orderSource,
      totalAmount,
      orderDetails
    } = req.body || {};

    const srcLower = String(orderSource || '').toLowerCase();
    if (srcLower.includes('toter') || srcLower.includes('nok')) {
      return res.json({ success: true, skipped: true, reason: 'Aggregator order' });
    }

    const targetPhone = normalizePhone(customerPhone);
    if (!targetPhone) {
      return res.json({ success: true, skipped: true, reason: 'No customer phone' });
    }

    const senderNumber = await resolveConceptWhatsAppSender(conceptId);
    if (!senderNumber) {
      return res.json({ success: true, skipped: true, reason: 'Concept WhatsApp sender not configured' });
    }

    const ev = String(event || '').toLowerCase();
    const oType = String(orderType || '').toLowerCase();
    const orderNumTag = `#${String(orderId || '').replace(/^#/, '')}`;

    let templateName = null;
    let placeholders = [];

    if (ev === 'order_confirmation' || ev === 'created' || ev === 'new') {
      templateName = 'order_confirmation';
      placeholders = [String(orderId || ''), 'OVRLOAD'];
    } else if (ev === 'preparing') {
      templateName = 'order_preparing';
      placeholders = [`$${Number(totalAmount || 0).toFixed(2)}`];
    } else if (ev === 'ready') {
      templateName = 'order_ready';
      placeholders = [orderNumTag];
    } else if (ev === 'completed' || ev === 'delivered' || ev === 'out_for_delivery') {
      if (oType !== 'delivery') {
        return res.json({ success: true, skipped: true, reason: 'Not a delivery order' });
      }
      templateName = 'out_for_delivery';
      placeholders = [orderNumTag];
    } else {
      return res.json({ success: true, skipped: true, reason: `No customer template for event '${ev}'` });
    }

    const tplRes = await sendWhatsAppTemplate({
      to: targetPhone,
      templateName,
      placeholders,
      language: 'en',
      sender: senderNumber
    });

    return res.json({
      success: Boolean(tplRes && (tplRes.ok || tplRes.success)),
      templateName,
      senderNumber,
      targetPhone,
      placeholders,
      result: tplRes
    });
  } catch (error) {
    console.error('[pos/notify-customer] Error:', error);
    return res.status(500).json({ success: false, error: 'Failed to notify customer: ' + error.message });
  }
});

// GET /api/order-settings — reads OVRLOAD delivery cost & WhatsApp discount from FLOW DB
app.get('/api/order-settings', async (req, res) => {
  try {
    const deliveryResult = await flowPool.query(
      `SELECT setting_value FROM public.app_settings
       WHERE setting_key IN ('ovrload_delivery_cost', 'delivery_cost')
       ORDER BY CASE WHEN setting_key = 'ovrload_delivery_cost' THEN 0 ELSE 1 END
       LIMIT 1`
    );
    const discountResult = await flowPool.query(
      `SELECT setting_value FROM public.app_settings
       WHERE setting_key IN ('ovrload_whatsapp_discount_percentage', 'whatsapp_discount_percentage')
       ORDER BY CASE WHEN setting_key = 'ovrload_whatsapp_discount_percentage' THEN 0 ELSE 1 END
       LIMIT 1`
    );

    const deliveryCost = deliveryResult.rows.length > 0 ? parseFloat(deliveryResult.rows[0].setting_value) : 3.0;
    const discountPercent = discountResult.rows.length > 0 ? parseFloat(discountResult.rows[0].setting_value) : 15.0;

    res.json({
      deliveryCost,
      discountPercent
    });
  } catch (error) {
    console.error('Error fetching order settings:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Helper to calculate Haversine distance in km
function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371; // km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Helper: get real road distance via OSRM (falls back to Haversine)
async function getRoadDistanceKm(lat1, lon1, lat2, lon2) {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${lon1},${lat1};${lon2},${lat2}?overview=false`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    const data = await res.json();
    if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
      return data.routes[0].distance / 1000; // metres → km
    }
  } catch (e) {
    console.warn('OSRM unavailable, falling back to Haversine:', e.message);
  }
  return haversineDistanceKm(lat1, lon1, lat2, lon2);
}

// POST /api/calculate-delivery
app.post('/api/calculate-delivery', async (req, res) => {
  try {
    const { latitude, longitude } = req.body;

    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);

    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({ error: 'Latitude and longitude are required' });
    }

    // Get Cloud Kitchen branch coordinates from FLOW DB
    const branchRes = await flowPool.query(
      'SELECT location, latitude, longitude FROM public.branches WHERE id = $1 LIMIT 1',
      [FLOW_OVRLOAD_BRANCH_ID]
    );

    let branchLat = 33.876514; // Default Badaro coordinates (OVR LOAD Cloud Kitchen)
    let branchLng = 35.517225;

    if (branchRes.rows.length > 0) {
      const bRow = branchRes.rows[0];
      if (bRow.latitude && bRow.longitude) {
        branchLat = parseFloat(bRow.latitude);
        branchLng = parseFloat(bRow.longitude);
      } else if (bRow.location) {
        const coords = bRow.location.match(/(-?\d+\.?\d*),\s*(-?\d+\.?\d*)/);
        if (coords) {
          branchLat = parseFloat(coords[1]);
          branchLng = parseFloat(coords[2]);
        }
      }
    }

    // Calculate real road distance (OSRM) — falls back to Haversine
    const distanceKm = await getRoadDistanceKm(lat, lng, branchLat, branchLng);

    // Find active pricing rule from FLOW DB — most specific match (highest min wins)
    const ruleRes = await flowPool.query(
      `SELECT id, delivery_cost, min_distance_km, max_distance_km
       FROM public.delivery_pricing_rules
       WHERE is_active = true
         AND (restaurant_id = $2 OR restaurant_id IS NULL)
         AND min_distance_km::float <= $1
         AND max_distance_km::float > $1
       ORDER BY min_distance_km::float DESC
       LIMIT 1`,
      [distanceKm, FLOW_RESTAURANT_ID]
    );

    if (ruleRes.rows.length > 0) {
      const rule = ruleRes.rows[0];
      return res.json({
        fee: parseFloat(rule.delivery_cost),
        distanceKm: parseFloat(distanceKm.toFixed(2)),
        inDeliveryZone: true
      });
    }

    // Check if out of delivery zone (distance is greater than max active rule distance)
    const maxRes = await flowPool.query(
      `SELECT MAX(max_distance_km::float) as max_distance
       FROM public.delivery_pricing_rules
       WHERE is_active = true
         AND (restaurant_id = $1 OR restaurant_id IS NULL)`,
      [FLOW_RESTAURANT_ID]
    );

    const maxDistance = maxRes.rows[0].max_distance ? parseFloat(maxRes.rows[0].max_distance) : 0;

    if (maxDistance > 0 && distanceKm > maxDistance) {
      return res.json({
        fee: 0,
        distanceKm: parseFloat(distanceKm.toFixed(2)),
        inDeliveryZone: false,
        error: `Address is outside our delivery zone (maximum distance is ${maxDistance} km)`
      });
    }

    // Default fallback fee on no matched rule
    return res.json({
      fee: 5.0,
      distanceKm: parseFloat(distanceKm.toFixed(2)),
      inDeliveryZone: true
    });

  } catch (error) {
    console.error('Error calculating delivery fee:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/orders/pending-delivery — delivery orders not yet picked up (from FLOW DB pos_orders)
// No auth required — driver app runs on Android with no admin session
app.get('/api/orders/pending-delivery', async (req, res) => {
  const client = await flowPool.connect();
  try {
    const result = await client.query(`
      SELECT
        o.id, o.status, o.order_type, o.delivery_address, o.total_amount::float as total_amount,
        o.created_at, o.customer_name, o.customer_phone, NULL::text as driver_phone,
        o.order_source, o.payment_method,
        COALESCE(
          json_agg(json_build_object(
            'quantity', oi.quantity,
            'product_name', COALESCE(oi.product_name, p.name, 'Item'),
            'total_price', oi.total_price::float
          ) ORDER BY oi.id) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::json
        ) AS items
      FROM public.pos_orders o
      LEFT JOIN public.pos_order_items oi ON oi.order_id = o.id
      LEFT JOIN public.products p ON oi.product_id::text = p.id::text
      WHERE o.concept_id = $1
        AND (o.order_type ILIKE 'delivery' OR (o.delivery_address IS NOT NULL AND o.delivery_address != ''))
        AND o.status NOT IN ('cancelled', 'delivered', 'completed')
        AND COALESCE(o.is_canceled, false) = false
        AND o.created_at >= NOW() - INTERVAL '24 hours'
        AND COALESCE(o.order_source, '') NOT ILIKE '%toter%'
        AND COALESCE(o.order_source, '') NOT ILIKE '%noknok%'
        AND COALESCE(o.order_source, '') NOT ILIKE '%nok_nok%'
        AND COALESCE(o.customer_name, '') NOT ILIKE '%toters%'
        AND COALESCE(o.customer_name, '') NOT ILIKE '%noknok%'
      GROUP BY o.id
      ORDER BY o.created_at DESC
    `, [FLOW_OVRLOAD_CONCEPT_ID]);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching pending delivery orders:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  } finally {
    client.release();
  }
});

// GET /api/orders/picked-up — delivery orders already picked up / delivered (from FLOW DB pos_orders)
app.get('/api/orders/picked-up', async (req, res) => {
  const client = await flowPool.connect();
  try {
    const result = await client.query(`
      SELECT
        o.id, o.status, o.order_type, o.delivery_address, o.total_amount::float as total_amount,
        o.created_at, o.customer_name, o.customer_phone, NULL::text as driver_phone,
        o.order_source, o.payment_method,
        COALESCE(
          json_agg(json_build_object(
            'quantity', oi.quantity,
            'product_name', COALESCE(oi.product_name, p.name, 'Item'),
            'total_price', oi.total_price::float
          ) ORDER BY oi.id) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::json
        ) AS items
      FROM public.pos_orders o
      LEFT JOIN public.pos_order_items oi ON oi.order_id = o.id
      LEFT JOIN public.products p ON oi.product_id::text = p.id::text
      WHERE o.concept_id = $1
        AND (o.order_type ILIKE 'delivery' OR (o.delivery_address IS NOT NULL AND o.delivery_address != ''))
        AND o.status IN ('delivered', 'completed')
        AND COALESCE(o.is_canceled, false) = false
        AND o.created_at >= NOW() - INTERVAL '7 days'
        AND COALESCE(o.order_source, '') NOT ILIKE '%toter%'
        AND COALESCE(o.order_source, '') NOT ILIKE '%noknok%'
        AND COALESCE(o.order_source, '') NOT ILIKE '%nok_nok%'
        AND COALESCE(o.customer_name, '') NOT ILIKE '%toters%'
        AND COALESCE(o.customer_name, '') NOT ILIKE '%noknok%'
      GROUP BY o.id
      ORDER BY o.created_at DESC
      LIMIT 100
    `, [FLOW_OVRLOAD_CONCEPT_ID]);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching picked up delivery orders:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  } finally {
    client.release();
  }
});

// GET /api/orders/:id — single order detail from FLOW DB pos_orders (used by QR modal)
app.get('/api/orders/:id', requireAuth, async (req, res) => {
  const client = await flowPool.connect();
  try {
    const result = await client.query(
      `SELECT * FROM public.pos_orders WHERE id = $1 LIMIT 1`,
      [Number(req.params.id)]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Order not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Error fetching order:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  } finally {
    client.release();
  }
});

// Status update paths supported for POS, driver, and admin (constrained to numeric IDs to never collide with /api/orders/save)
const statusUpdatePaths = [
  '/api/orders/:id(\\d+)/status',
  '/api/orders/:id(\\d+)',
  '/api/orders/admin/:id(\\d+)',
  '/api/pos/orders/:id(\\d+)/status',
  '/api/pos/orders/:id(\\d+)'
];

// ── Beirut Time & Operational Hours Helpers ─────────────────────────────────
// Kitchen opening hours: Monday–Saturday: 12:00 PM to 11:00 PM (Asia/Beirut). Sunday: Closed.
// Allow dispatch window from 11:00 AM until 11:30 PM (allows order pickup right before closing).
// Between 11:30 PM and 11:00 AM, driver dispatches & automated WhatsApp notifications are blocked.
function isKitchenOpenForDispatch(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Beirut',
    weekday: 'long',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
    hourCycle: 'h23'
  });
  const parts = formatter.formatToParts(date);
  const getPart = (t) => parts.find(p => p.type === t)?.value;
  const weekday = getPart('weekday');
  const hour = parseInt(getPart('hour'), 10);
  const minute = parseInt(getPart('minute'), 10);

  if (weekday === 'Sunday') {
    return { allowed: false, reason: 'Kitchen is closed on Sundays' };
  }
  if (hour < 11) {
    return { allowed: false, reason: `Kitchen is closed (opens at 12:00 PM Beirut time). Current hour: ${hour}:${String(minute).padStart(2, '0')}` };
  }
  if (hour > 23 || (hour === 23 && minute >= 30)) {
    return { allowed: false, reason: `Kitchen closed at 11:00 PM Beirut time. Dispatch cutoff is 11:30 PM. Current time: ${hour}:${String(minute).padStart(2, '0')}` };
  }
  return { allowed: true };
}

function isOrderFromToday(createdAt, now = new Date()) {
  if (!createdAt) return false;
  const orderDate = new Date(createdAt);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Beirut',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(orderDate) === formatter.format(now);
}

function isOrderTooOld(createdAt, maxHours = 4, now = new Date()) {
  if (!createdAt) return true;
  const orderTime = new Date(createdAt).getTime();
  return (now.getTime() - orderTime) > maxHours * 60 * 60 * 1000;
}

async function handleOrderStatusUpdate(req, res) {
  const { status, driverPhone, phone, customerPhone } = req.body;
  const allowed = ['pending', 'accepted', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'completed', 'cancelled'];
  if (!status || !allowed.includes(status)) {
    return res.status(400).json({ error: `Invalid status. Must be one of: ${allowed.join(', ')}` });
  }
  const client = await flowPool.connect();
  try {
    if (status === 'preparing') {
      const checkRes = await client.query(
        "SELECT ((created_at AT TIME ZONE 'Asia/Beirut')::date = (NOW() AT TIME ZONE 'Asia/Beirut')::date) as is_today FROM public.pos_orders WHERE id = $1",
        [Number(req.params.id)]
      );
      if (checkRes.rows.length && !checkRes.rows[0].is_today) {
        return res.status(400).json({ error: 'Only orders created today can be reversed to Preparing.' });
      }
    }

    // Fetch previous status to prevent duplicate notifications
    const prevRes = await client.query(
      "SELECT status, customer_phone FROM public.pos_orders WHERE id = $1",
      [Number(req.params.id)]
    );
    if (!prevRes.rows.length) return res.status(404).json({ error: 'Order not found' });
    const prevStatus = prevRes.rows[0].status;

    const rawPhone = driverPhone || phone;
    const isCompleted = status === 'completed' || status === 'delivered';
    const result = await client.query(
      `UPDATE public.pos_orders
       SET status = $1,
           completed_at = CASE WHEN $2 THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $3
       RETURNING id, status, customer_phone, created_at, total_amount::float as total_amount`,
      [status, isCompleted, Number(req.params.id)]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Order not found' });

    const updatedOrder = {
      ...result.rows[0],
      driver_phone: rawPhone ? normalizePhone(rawPhone) : null
    };
    const targetCustomerPhone = updatedOrder.customer_phone || customerPhone;

    // Send "We are preparing your items now!" when accepted/confirmed/preparing from POS or Admin (only once on transition)
    const isPreparingOrAccepted = status === 'confirmed' || status === 'preparing' || status === 'accepted';
    const wasPreparingOrAccepted = prevStatus === 'confirmed' || prevStatus === 'preparing' || prevStatus === 'accepted';
    if (isPreparingOrAccepted && !wasPreparingOrAccepted && targetCustomerPhone) {
      await sendCustomerPreparingNotification(updatedOrder.id, targetCustomerPhone, updatedOrder.total_amount);
    }

    // Send "Your order {{1}} is out for delivery." when marked as completed/delivered/out_for_delivery (e.g. driver pickup, POS, Admin)
    const isPickupOrDelivery = status === 'completed' || status === 'delivered' || status === 'out_for_delivery';
    const wasPickupOrDelivery = prevStatus === 'completed' || prevStatus === 'delivered' || prevStatus === 'out_for_delivery';
    if (isPickupOrDelivery && !wasPickupOrDelivery && targetCustomerPhone) {
      await sendCustomerOutForDeliveryNotification(updatedOrder.id, targetCustomerPhone);
    }

    if (status === 'cancelled' && prevStatus !== 'cancelled' && targetCustomerPhone) {
      await sendCustomerCancelledNotification(updatedOrder.id, targetCustomerPhone);
    }

    res.json({ success: true, order: updatedOrder });
  } catch (err) {
    console.error('Error updating order status:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  } finally {
    client.release();
  }
}

app.patch(statusUpdatePaths, handleOrderStatusUpdate);
app.post(statusUpdatePaths, handleOrderStatusUpdate);
app.put(statusUpdatePaths, handleOrderStatusUpdate);


// Generic Helper to send approved Meta WhatsApp Templates via Infobip
async function sendWhatsAppTemplate({ to, templateName, placeholders, language = "en", sender: overrideSender = null }) {
  if (!to) return null;
  const target = normalizePhone(to);
  if (!target) return null;

  const apiKey = process.env.INFOBIP_API_KEY || "d42824b2b707759420c14250c320ec7b-449822b8-55e1-4d67-906f-8a19af1d302e";
  const baseUrl = (process.env.INFOBIP_BASE_URL || "https://y4r1q1.api.infobip.com").replace(/\/$/, "");
  const sender = String(overrideSender || process.env.INFOBIP_WHATSAPP_SENDER || "96181202607").replace("+", "").trim();

  const cleanPlaceholders = (placeholders || []).map(p =>
    String(p || "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim()
  );

  try {
    const tplRes = await fetch(`${baseUrl}/whatsapp/1/message/template`, {
      method: "POST",
      headers: {
        "Authorization": `App ${apiKey}`,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({
        messages: [
          {
            from: sender,
            to: target,
            content: {
              templateName,
              templateData: {
                body: {
                  placeholders: cleanPlaceholders
                }
              },
              language
            }
          }
        ]
      })
    });
    const tplData = await tplRes.json().catch(() => ({}));
    tplData.ok = tplRes.ok;
    console.log(`[infobip_template] Sent ${templateName} (${language}) to ${target}: status=${tplRes.status}`, JSON.stringify(tplData));

    if (!tplRes.ok && language === "en") {
      // Fallback with en_US
      return await sendWhatsAppTemplate({ to, templateName, placeholders, language: "en_US", sender });
    }
    return tplData;
  } catch (err) {
    console.error(`[infobip_template] Error sending ${templateName} to ${target}:`, err);
    return null;
  }
}

// In-memory idempotency guard to ensure each orderId only dispatches customer confirmation once
const dispatchedOrderConfirmations = new Map();
const ORDER_CONFIRMATION_DEDUP_TTL_MS = 10 * 60 * 1000;

// Helper function to send automated WhatsApp notifications via Infobip API
async function sendInfobipOrderNotifications({
  orderId,
  customerName,
  customerPhone,
  deliveryAddress,
  deliveryTime,
  items,
  subtotal,
  discountAmount,
  deliveryFee,
  total,
  orderType,
  lat = null,
  lng = null
}) {
  const dedupKey = String(orderId || "");
  const now = Date.now();
  for (const [k, ts] of dispatchedOrderConfirmations.entries()) {
    if (now - ts > ORDER_CONFIRMATION_DEDUP_TTL_MS) {
      dispatchedOrderConfirmations.delete(k);
    }
  }
  if (dedupKey && dispatchedOrderConfirmations.has(dedupKey)) {
    console.warn(`[infobip_dispatch] Duplicate dispatch suppressed for Order #${orderId}`);
    return;
  }
  if (dedupKey) {
    dispatchedOrderConfirmations.set(dedupKey, now);
  }
  console.log(`[infobip_dispatch] START for Order #${orderId}`);
  const apiKey = process.env.INFOBIP_API_KEY || "d42824b2b707759420c14250c320ec7b-449822b8-55e1-4d67-906f-8a19af1d302e";
  const baseUrl = (process.env.INFOBIP_BASE_URL || "https://y4r1q1.api.infobip.com").replace(/\/$/, "");
  const sender = (process.env.INFOBIP_WHATSAPP_SENDER || "96181202607").replace("+", "").trim();

  // Multi-line items list matching order layout exactly
  let itemsText = "";
  (items || []).forEach((item) => {
    itemsText += `* ${item.qty || 1}x ${item.name || "Item"}\r\n`;
    if (item.customizations && item.customizations.length > 0) {
      const custs = item.customizations.map(c => typeof c === 'string' ? c : (c.type === 'remove' ? ('Remove ' + String(c.name || '').trim().replace(/^remove\s+/i, '').replace(/\b\w/g, ch => ch.toUpperCase())) : (c.name || c.ingredient))).join(', ');
      itemsText += `  + ${custs}\r\n`;
    }
  });

  // Separate address & Maps link if present
  let cleanAddress = (deliveryAddress || "").trim();
  let mapsPinUrl = "";
  const mapsMatch = cleanAddress.match(/\[Maps Pin:\s*(.*?)\]/i);
  if (mapsMatch) {
    mapsPinUrl = mapsMatch[1].trim();
    cleanAddress = cleanAddress.replace(/\[Maps Pin:\s*.*?\]/gi, "").trim();
  }
  if (!mapsPinUrl && lat && lng) {
    mapsPinUrl = `https://www.google.com/maps?q=${lat},${lng}`;
  }

  // Base Order Info Layout
  let baseOrderInfo = `NEW ORDER #${orderId} - OVRLOAD\r\n`;
  baseOrderInfo += `================================\r\n\r\n`;
  baseOrderInfo += `Customer Details:\r\n`;
  baseOrderInfo += `* Order ID: #${orderId}\r\n`;
  baseOrderInfo += `* Name: ${customerName || "Customer"}\r\n`;
  baseOrderInfo += `* Phone: ${customerPhone || "N/A"}\r\n`;
  baseOrderInfo += `* Order Type: ${orderType === 'pickup' ? 'Pickup' : 'Delivery'}\r\n`;
  if (orderType !== 'pickup') {
    if (cleanAddress && mapsPinUrl) {
      baseOrderInfo += `* Delivery Address: ${cleanAddress}\r\n`;
      baseOrderInfo += `* Location: ${mapsPinUrl}\r\n`;
    } else if (cleanAddress) {
      baseOrderInfo += `* Delivery Address: ${cleanAddress}\r\n`;
    } else if (mapsPinUrl) {
      baseOrderInfo += `* Delivery Address: Pinned Location\r\n`;
      baseOrderInfo += `* Location: ${mapsPinUrl}\r\n`;
    } else {
      baseOrderInfo += `* Delivery Address: Not specified\r\n`;
    }
  }
  baseOrderInfo += `* Requested Time: ${deliveryTime || 'ASAP'}\r\n\r\n`;

  baseOrderInfo += `Items Ordered:\r\n`;
  baseOrderInfo += itemsText + `\r\n`;

  baseOrderInfo += `Payment Summary:\r\n`;
  baseOrderInfo += `* Subtotal: $${Number(subtotal || 0).toFixed(2)}\r\n`;
  if (Number(discountAmount || 0) > 0) {
    const discountPct = Number(subtotal) > 0 ? Math.round((Number(discountAmount) / Number(subtotal)) * 100) : 15;
    baseOrderInfo += `* WhatsApp Discount (${discountPct}%): -$${Number(discountAmount || 0).toFixed(2)}\r\n`;
  }
  baseOrderInfo += `* Delivery Fee: $${Number(deliveryFee || 0).toFixed(2)}\r\n`;
  baseOrderInfo += `* Total Amount: $${Number(total || 0).toFixed(2)}`;

  const clientConfirmationText = `${baseOrderInfo}\r\n\r\nYour order #${orderId} has been received at OVRLOAD and is awaiting confirmation!\r\nThank you for ordering from OVRLOAD`;

  // 1. Send single clean formatted Order Confirmation to Customer
  const clientTarget = normalizePhone(customerPhone);
  if (clientTarget && clientTarget !== sender) {
    let textSent = false;
    try {
      const textRes = await fetch(`${baseUrl}/whatsapp/1/message/text`, {
        method: "POST",
        headers: {
          "Authorization": `App ${apiKey}`,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          from: sender,
          to: clientTarget,
          content: { text: clientConfirmationText }
        })
      });
      const textData = await textRes.json().catch(() => ({}));
      const groupName = textData?.status?.groupName || textData?.messages?.[0]?.status?.groupName;
      textSent = textRes.ok && groupName !== "REJECTED";
      console.log(`[infobip_dispatch] Customer order confirmation text to ${clientTarget} for order #${orderId}: status=${textRes.status}`, JSON.stringify(textData));
    } catch (textErr) {
      console.warn(`[infobip_dispatch] Full text receipt error for customer ${clientTarget}:`, textErr.message);
    }

    // Fallback ONLY if the free-form text send failed synchronously
    if (!textSent) {
      console.log(`[infobip_dispatch] Free-form text failed; sending fallback order_confirmation template to customer ${clientTarget} for order #${orderId}`);
      try {
        const templateResult = await sendWhatsAppTemplate({
          to: clientTarget,
          templateName: "order_confirmation",
          placeholders: [String(orderId), "OVRLOAD"],
          sender
        });
        console.log(`[infobip_dispatch] Sent fallback order_confirmation template to customer ${clientTarget} for order #${orderId}:`, JSON.stringify(templateResult));
      } catch (tplErr) {
        console.error(`[infobip_dispatch] Error sending fallback order_confirmation template to ${clientTarget}:`, tplErr);
      }
    }
  }

  // 2. Send Full Order Details to Store / Kitchen WhatsApp
  // Note: Meta rejects sending from sender to sender (code 7006: UNDELIVERABLE_REJECTED_OPERATOR).
  // Therefore we filter out 'sender' (96181202607) and dispatch to external store notification phones (e.g. STORE_NOTIFICATION_PHONE: 96181927007).
  const rawStorePhones = [
    ...(process.env.STORE_NOTIFICATION_PHONE ? process.env.STORE_NOTIFICATION_PHONE.split(',') : []),
    ...(process.env.KITCHEN_NOTIFICATION_PHONE ? process.env.KITCHEN_NOTIFICATION_PHONE.split(',') : [])
  ];
  const storePhones = rawStorePhones
    .map(p => normalizePhone(p))
    .filter((p, idx, arr) => p && p !== sender && arr.indexOf(p) === idx);

  if (storePhones.length === 0) {
    console.warn(`[infobip_dispatch] Note: No external store notification phone configured. Cannot send from ${sender} to itself (Meta code 7006).`);
  }

  for (const storePhone of storePhones) {
    console.log(`[infobip_dispatch] Sending order details message to store phone: ${storePhone}`);
    try {
      const storeRes = await fetch(`${baseUrl}/whatsapp/1/message/text`, {
        method: "POST",
        headers: {
          "Authorization": `App ${apiKey}`,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          from: sender,
          to: storePhone,
          content: { text: baseOrderInfo }
        })
      });
      const storeData = await storeRes.json().catch(() => ({}));
      console.log(`[infobip_dispatch] Store order notification to ${storePhone}: status=${storeRes.status}`, JSON.stringify(storeData));
    } catch (storeErr) {
      console.warn(`[infobip_dispatch] Store notification error to ${storePhone}:`, storeErr.message);
    }
  }
}

// Helper function to send "We are preparing your items now! your order total amount  is {{1}} including delivery" WhatsApp notification to customer via Infobip template
async function sendCustomerPreparingNotification(orderId, customerPhone, totalAmount) {
  if (!customerPhone) return null;
  const target = normalizePhone(customerPhone);
  if (!target) return null;

  const numTotal = Number(totalAmount || 0);
  const formattedTotal = `$${numTotal % 1 === 0 ? numTotal.toFixed(0) : numTotal.toFixed(2)}`;

  console.log(`[preparing_notification] Sending order_preparing WhatsApp to customer ${target} for order #${orderId} (Total: ${formattedTotal})`);

  // Direct Meta Template dispatch (order_preparing) - sends exactly one message
  return await sendWhatsAppTemplate({
    to: target,
    templateName: "order_preparing",
    placeholders: [formattedTotal]
  });
}

// Helper function to send "Out for Delivery" WhatsApp notification to customer
async function sendCustomerOutForDeliveryNotification(orderId, customerPhone) {
  if (!customerPhone) return;
  const target = normalizePhone(customerPhone);
  if (!target) return;

  const orderTag = String(orderId).startsWith('#') ? String(orderId) : `#${orderId}`;
  console.log(`[out_for_delivery] Sending template to customer ${target} for order ${orderTag}`);

  // Direct Meta Template dispatch (out_for_delivery) - content: "Your order {{1}} is out for delivery."
  return await sendWhatsAppTemplate({
    to: target,
    templateName: "out_for_delivery",
    placeholders: [orderTag]
  });
}

// Helper function to send "rejected_order" WhatsApp notification to customer
async function sendCustomerCancelledNotification(orderId, customerPhone) {
  if (!customerPhone) return;
  const target = normalizePhone(customerPhone);
  if (!target) return;

  console.log(`[cancelled_notification] Sending rejected_order WhatsApp to customer ${target} for order #${orderId}`);
  return await sendWhatsAppTemplate({
    to: target,
    templateName: "rejected_order",
    placeholders: [String(orderId)]
  });
}

// POST /api/orders/save — Save a WhatsApp order directly into the unified FLOW DB (pos_orders)
app.post('/api/orders/save', async (req, res) => {
  const {
    customerName,
    customerPhone,
    deliveryAddress,
    deliveryTime,
    items,          // Array of { id, name, qty, unit_price_usd, customizations }
    subtotal,
    discountAmount,
    deliveryFee,
    total,
    lat,
    lng,
    orderType
  } = req.body;

  if (!items || items.length === 0) {
    return res.status(400).json({ error: 'No items in order.' });
  }

  const cleanCustomerPhone = normalizePhone(customerPhone) || customerPhone;
  const resolvedOrderType = orderType === 'pickup' ? 'pickup' : 'delivery';
  const itemsCount = items.reduce((sum, it) => sum + Number(it.qty || 1), 0);

  let finalDeliveryAddress = (deliveryAddress || '').trim();
  if (resolvedOrderType === 'delivery' && lat && lng && !/\[Maps Pin:/i.test(finalDeliveryAddress)) {
    const pinTag = `[Maps Pin: https://www.google.com/maps?q=${lat},${lng}]`;
    finalDeliveryAddress = finalDeliveryAddress ? `${finalDeliveryAddress} ${pinTag}` : pinTag;
  }

  const client = await flowPool.connect();
  try {
    await client.query('BEGIN');

    // Compose special_instructions with delivery time info
    const specialInstructions = `Delivery Time: ${deliveryTime || 'ASAP'}`;

    // Map incoming storefront item names to canonical FLOW OVRLOAD product IDs
    const prodRes = await client.query(
      `SELECT id, name FROM public.products WHERE concept_id = $1`,
      [FLOW_OVRLOAD_CONCEPT_ID]
    );
    const exactProdMap = new Map();
    const normProdMap = new Map();
    const normKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    for (const p of prodRes.rows) {
      const lower = String(p.name || '').trim().toLowerCase();
      if (lower && !exactProdMap.has(lower)) exactProdMap.set(lower, String(p.id));
      const nk = normKey(p.name);
      if (nk && !normProdMap.has(nk)) normProdMap.set(nk, String(p.id));
    }

    // Insert order into FLOW public.pos_orders as a new WhatsApp order
    const orderResult = await client.query(
      `INSERT INTO public.pos_orders
        (restaurant_id, branch_id, concept_id, order_type, order_source, sales_channel,
         payment_method, customer_name, customer_phone, delivery_address, special_instructions,
         status, subtotal_amount, delivery_fee, discount_amount, discount_label, total_amount,
         tendered_amount, tendered_currency, change_amount, change_currency, exchange_rate,
         waiter_name, cashier_name, terminal_id, items_count, version,
         inventory_status, data_provenance, source_system, created_at, updated_at, completed_at)
       VALUES
        ($1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         $12, $13, $14, $15, $16, $17,
         0, 'USD', 0, 'USD', 90000,
         'Online Store', 'Online Store', 'OVRLOAD-WEB', $18, 1,
         'PENDING', 'GENUINE_OPERATIONAL', 'OVRLOAD_WEB', NOW(), NOW(), NULL)
       RETURNING id`,
      [
        FLOW_RESTAURANT_ID,                                          // $1 restaurant_id
        FLOW_BRANCH_ID,                                              // $2 branch_id
        FLOW_OVRLOAD_CONCEPT_ID,                                     // $3 concept_id
        resolvedOrderType,                                           // $4 order_type
        'WhatsApp',                                                  // $5 order_source
        'WHATSAPP',                                                  // $6 sales_channel
        'Cash USD',                                                  // $7 payment_method
        customerName || 'WhatsApp Customer',                         // $8 customer_name
        cleanCustomerPhone || null,                                  // $9 customer_phone
        finalDeliveryAddress || null,                                // $10 delivery_address
        specialInstructions,                                         // $11 special_instructions
        'new',                                                       // $12 status (arrives in POS NEW tab)
        Number(subtotal || 0),                                       // $13 subtotal_amount
        Number(deliveryFee || 0),                                    // $14 delivery_fee
        Number(discountAmount || 0),                                 // $15 discount_amount
        Number(discountAmount || 0) > 0 ? 'WhatsApp Discount' : null,// $16 discount_label
        Number(total || 0),                                          // $17 total_amount
        itemsCount                                                   // $18 items_count
      ]
    );

    const orderId = orderResult.rows[0].id;

    // Insert order items into FLOW public.pos_order_items
    for (const item of items) {
      const qty = Number(item.qty || 1);
      const unitPrice = Number(item.unit_price_usd || 0);
      const itemTotal = unitPrice * qty;
      const itemName = item.name || 'Item';
      const resolvedProductId =
        exactProdMap.get(String(itemName).trim().toLowerCase()) ||
        normProdMap.get(normKey(itemName)) ||
        String(item.id || '');

      const rawCusts = Array.isArray(item.customizations) ? item.customizations : [];
      const customizationsText = rawCusts.length > 0
        ? rawCusts.map(c => typeof c === 'string' ? c : (c.type === 'remove' ? ('Remove ' + String(c.name || '').trim().replace(/^remove\s+/i, '').replace(/\b\w/g, ch => ch.toUpperCase())) : (c.name || c.ingredient || ''))).filter(Boolean).join(', ')
        : null;
      const lineItemId = crypto.randomUUID ? crypto.randomUUID() : `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      await client.query(
        `INSERT INTO public.pos_order_items
          (order_id, concept_id, line_item_id, product_id, product_name, quantity,
           unit_price, total_price, customizations, customizations_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, NOW())`,
        [
          orderId,
          FLOW_OVRLOAD_CONCEPT_ID,
          lineItemId,
          resolvedProductId,
          itemName,
          qty,
          unitPrice,
          itemTotal,
          customizationsText,
          JSON.stringify(rawCusts)
        ]
      );
    }

    await client.query('COMMIT');

    // Trigger automated Infobip WhatsApp dispatch to customer and store
    try {
      await sendInfobipOrderNotifications({
        orderId,
        customerName,
        customerPhone: cleanCustomerPhone,
        deliveryAddress: finalDeliveryAddress,
        deliveryTime,
        items,
        subtotal,
        discountAmount,
        deliveryFee,
        total,
        orderType: resolvedOrderType,
        lat,
        lng
      });
    } catch (notifyErr) {
      console.error('[orders/save] Infobip notification error:', notifyErr);
    }

    res.json({ success: true, orderId });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error saving order to FLOW DB:', error);
    res.status(500).json({ error: 'Failed to save order.' });
  } finally {
    client.release();
  }
});

// GET /driver/scan - Driver Scan Landing Page
app.get('/driver/scan', (req, res) => {
  const lines = [
    '<!DOCTYPE html><html lang="en"><head>',
    '<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">',
    '<title>OVR LOAD - Driver Dispatch</title>',
    '<style>',
    '* { box-sizing:border-box; margin:0; padding:0; }',
    'body { font-family:-apple-system,BlinkMacSystemFont,sans-serif; background:#0a0a0a; color:#fff; display:flex; justify-content:center; align-items:center; min-height:100vh; padding:20px; }',
    '.card { background:#161616; border:1px solid #2a2a2a; border-radius:20px; padding:28px 24px; max-width:380px; width:100%; text-align:center; }',
    '.logo { font-size:1rem; font-weight:800; margin-bottom:20px; } .logo span { color:#e66e19; }',
    'h2 { color:#fff; font-size:1.2rem; margin-bottom:8px; }',
    '.oid { color:#e66e19; font-size:1.6rem; font-weight:800; margin-bottom:16px; }',
    'p { color:#8e8e93; font-size:0.88rem; line-height:1.6; margin-bottom:20px; }',
    'input { width:100%; padding:14px; border-radius:12px; border:1px solid #333; background:#1e1e1e; color:#fff; font-size:1.1rem; text-align:center; outline:none; }',
    'input:focus { border-color:#e66e19; }',
    '.btn { width:100%; padding:15px; background:#25d366; color:#fff; font-weight:700; font-size:1rem; border:none; border-radius:12px; cursor:pointer; margin-top:12px; }',
    '.btn:disabled { opacity:0.6; }',
    '.err { color:#ff4a4a; font-size:0.82rem; margin-top:8px; display:none; }',
    '.spinner { width:44px; height:44px; border:3px solid #333; border-top-color:#25d366; border-radius:50%; animation:spin 0.8s linear infinite; margin:0 auto 16px; }',
    '@keyframes spin { to { transform:rotate(360deg); } }',
    '.sub { color:#5e5e62; font-size:0.82rem; margin-bottom:20px; }',
    '.chg { color:#e66e19; font-size:0.82rem; cursor:pointer; background:none; border:none; text-decoration:underline; font-family:inherit; }',
    '.ok-icon { font-size:3rem; margin-bottom:12px; }',
    '.ok-title { font-size:1.2rem; font-weight:700; color:#25d366; margin-bottom:8px; }',
    '[data-s] { display:none; } [data-s].on { display:block; }',
    '</style></head><body>',
    '<div class="card">',
    '<div class="logo"><span>OVR</span>LOAD</div>',
    '<div data-s="form" class="on">',
    '<h2>&#x1F6F5; Delivery Order</h2>',
    '<div class="oid">#<span id="o1"></span></div>',
    '<p>Enter your phone number once to receive delivery details on WhatsApp.</p>',
    '<input type="tel" id="ph" placeholder="e.g. 70 123 456" inputmode="tel" />',
    '<div class="err" id="er">Please enter a valid phone number.</div>',
    '<button class="btn" id="sb" onclick="send()">&#x1F4F2; Send to my WhatsApp</button>',
    '</div>',
    '<div data-s="confirm">',
    '<h2>&#x1F6F5; Delivery Order</h2>',
    '<div class="oid">#<span id="o2"></span></div>',
    '<p style="margin-bottom:8px;">Ready to pick up this order?</p>',
    '<div id="an" style="font-size:1.1rem;font-weight:700;color:#25d366;margin-bottom:16px;"></div>',
    '<button class="btn" id="cb" onclick="confirmDispatch()">&#x1F6F5; Confirm Pick Up &amp; Dispatch</button>',
    '<div style="margin-top:14px;"><button class="chg" onclick="chg()">Not you? Change number</button></div>',
    '</div>',
    '<div data-s="loading">',
    '<div class="spinner"></div>',
    '<h2>&#x1F6F5; Delivery Order</h2>',
    '<div class="oid">#<span id="o-load"></span></div>',
    '<div class="sub">Dispatching delivery details...</div>',
    '</div>',
    '<div data-s="done">',
    '<div class="ok-icon" id="done-icon">&#x2705;</div>',
    '<h2>&#x1F6F5; Delivery Order</h2>',
    '<div class="oid">#<span id="o3"></span></div>',
    '<div class="ok-title" id="done-title">Sent to WhatsApp!</div>',
    '<p id="done-msg">Check WhatsApp for address and delivery details.</p>',
    '<div id="order-details" style="text-align:left;background:#1e1e1e;border-radius:12px;padding:16px;margin-top:12px;font-size:0.88rem;line-height:1.9;display:none;"></div>',
    '</div>',
    '</div>',
    '<script>',
    'var p=new URLSearchParams(location.search),oid=p.get("orderId")||p.get("id")||"?";',
    'document.getElementById("o1").textContent=oid;',
    'document.getElementById("o2").textContent=oid;',
    'document.getElementById("o3").textContent=oid;',
    'document.getElementById("o-load").textContent=oid;',
    'function show(n){document.querySelectorAll("[data-s]").forEach(function(e){e.classList.remove("on")});var el=document.querySelector("[data-s="+n+"]");if(el)el.classList.add("on");}',
    'var KEY="ovrload_driver_phone",sv=localStorage.getItem(KEY);',
    'if(oid=="?"||!oid){show("form");document.getElementById("er").textContent="No order specified in QR code.";document.getElementById("er").style.display="block";document.getElementById("sb").disabled=true;}',
    'else if(sessionStorage.getItem("ovr_dispatched_"+oid)){show("done");document.getElementById("done-icon").textContent="\u2705";document.getElementById("done-title").textContent="Already Dispatched";document.getElementById("done-msg").textContent="Order #"+oid+" was already dispatched.";}',
    'else if(sv){document.getElementById("an").textContent=sv;show("confirm");}',
    'else{show("form");}',
    'function confirmDispatch(){document.getElementById("cb").disabled=true;show("loading");go(sv);}',
    'function chg(){localStorage.removeItem(KEY);show("form");}',
    'function send(){var v=document.getElementById("ph").value.trim();if(!v||v.length<5){document.getElementById("er").style.display="block";return;}document.getElementById("er").style.display="none";document.getElementById("sb").disabled=true;document.getElementById("sb").textContent="Sending...";localStorage.setItem(KEY,v);sv=v;show("loading");go(v);}',
    'function go(phone){fetch("/api/driver/scan",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderId:oid,driverPhone:phone})}).then(function(r){return r.json();}).then(function(d){show("done");sessionStorage.setItem("ovr_dispatched_"+oid,"1");try{window.history.replaceState({},"",location.pathname);}catch(e){}if(d.alreadyDispatched||d.alreadyCompleted){document.getElementById("done-icon").textContent="\u2139\uFE0F";document.getElementById("done-title").textContent="Already Completed";document.getElementById("done-msg").textContent=d.message||"This order was already dispatched.";}else if(d.error){document.getElementById("done-icon").textContent="\u26A0\uFE0F";document.getElementById("done-title").textContent="Notice";document.getElementById("done-msg").textContent=d.error;}else if(d.sentVia){document.getElementById("done-icon").textContent="\u2705";document.getElementById("done-title").textContent="Sent to WhatsApp!";document.getElementById("done-msg").textContent="Check WhatsApp for delivery details.";}else{document.getElementById("done-icon").textContent="\uD83D\uDCCB";document.getElementById("done-title").textContent="Delivery Details";document.getElementById("done-msg").textContent="";}if(d.orderDetails){var od=d.orderDetails;var el=document.getElementById("order-details");el.style.display="block";el.innerHTML="<b>Order #"+od.id+"</b><br>Customer: "+od.customerName+"<br>Phone: "+od.customerPhone+"<br>Address: "+od.address+"<br><br><b>Items:</b><br>"+od.items+"<br><br><b>Collect: $"+od.total+"</b>";}}).catch(function(){show("done");document.getElementById("done-icon").textContent="\u26A0\uFE0F";document.getElementById("done-title").textContent="Error";document.getElementById("done-msg").textContent="Connection error. Please try again.";});}',
    '</script></body></html>'
  ];
  res.send(lines.join('\n'));
});

// POST /api/driver/scan — Send delivery details to driver via Infobip WhatsApp template
app.post('/api/driver/scan', async (req, res) => {
  const { orderId, driverPhone, phone } = req.body;
  const phoneNum = driverPhone || phone;
  if (!orderId || !phoneNum) {
    return res.status(400).json({ error: 'Order ID and phone are required.' });
  }



  const client = await flowPool.connect();
  try {
    const orderRes = await client.query('SELECT * FROM public.pos_orders WHERE id = $1 LIMIT 1', [Number(orderId)]);
    if (orderRes.rows.length === 0) return res.status(404).json({ error: 'Order not found.' });
    const order = orderRes.rows[0];

    // Guard against Toters / Noknok orders
    const src = ((order.order_source || '') + ' ' + (order.customer_name || '') + ' ' + (order.delivery_address || '')).toLowerCase();
    if (src.includes('toter') || src.includes('noknok') || src.includes('nok nok')) {
      return res.status(400).json({ error: 'This order is for Toters / Noknok and is handled by their own driver.' });
    }

    // 2. Order Age Check: Suppress stale orders created > 4 hours ago or from a previous day
    if (isOrderTooOld(order.created_at, 4) || !isOrderFromToday(order.created_at)) {
      console.warn(`[driver_scan] Stale order #${orderId} scan suppressed (created: ${order.created_at})`);
      return res.json({
        success: true,
        alreadyCompleted: true,
        alreadyDispatched: true,
        message: `Order #${orderId} was completed earlier and is now closed. No notifications sent.`,
        orderId: order.id
      });
    }

    // 3. Idempotency Check: If order is already completed / delivered
    const target = normalizePhone(phoneNum);
    const isAlreadyDispatched = (order.status === 'completed' || order.status === 'delivered') && Boolean(order.completed_at);
    if (isAlreadyDispatched) {
      console.log(`[driver_scan] Order #${orderId} already dispatched. Suppressing duplicate notifications.`);
      return res.json({
        success: true,
        alreadyDispatched: true,
        message: `Order #${orderId} was already dispatched.`,
        orderId: order.id,
        orderDetails: {
          id: order.id,
          customerName: order.customer_name || '-',
          customerPhone: order.customer_phone || 'N/A',
          address: String(order.delivery_address || 'Pickup').replace(/\[Maps Pin:[^\]]*\]/gi, '').replace(/[\r\n]+/g, ' ').trim() || 'Pickup',
          items: '',
          total: Number(order.total_amount || 0).toFixed(2)
        }
      });
    }

    const itemsRes = await client.query(
      'SELECT i.*, COALESCE(i.product_name, p.name, \'Item\') as product_name FROM public.pos_order_items i LEFT JOIN public.products p ON i.product_id::text = p.id::text WHERE i.order_id = $1',
      [Number(orderId)]
    );
    const items = itemsRes.rows;

    const cleanAddr = String(order.delivery_address || 'Pickup')
      .replace(/\[Maps Pin:[^\]]*\]/gi, '').replace(/[\r\n]+/g, ' ').trim() || 'Pickup';

    // Extract Maps Pin URL if present
    const mapsMatch = String(order.delivery_address || '').match(/\[Maps Pin:\s*(https?:\/\/[^\]]+)\]/i);
    const mapsUrl = mapsMatch ? mapsMatch[1].trim() : null;

    // Infobip placeholders cannot contain newlines — use single-line compact format
    const itemsSingle = items
      .map(i => i.quantity + 'x ' + (i.product_name || 'Item'))
      .join(', ');

    const deliveryFee = Number(order.delivery_fee || 0);

    const driverText = '🛵 OVRLOAD DELIVERY'
      + ' | Order #' + order.id
      + ' | ' + (order.customer_name || '-')
      + ' | ' + (order.customer_phone || 'N/A')
      + ' | ' + cleanAddr
      + (mapsUrl ? ' | 📍 ' + mapsUrl : '')
      + ' | ' + itemsSingle
      + (deliveryFee > 0 ? ' | Delivery: $' + deliveryFee.toFixed(2) : '')
      + ' | Collect: $' + Number(order.total_amount || 0).toFixed(2);

    // Mark order as completed in FLOW DB pos_orders
    await client.query(
      "UPDATE public.pos_orders SET status = 'completed', completed_at = COALESCE(completed_at, NOW()), updated_at = NOW() WHERE id = $1",
      [Number(orderId)]
    );

    // Send "out_for_delivery" WhatsApp notification to customer
    if (order.customer_phone) {
      try {
        await sendCustomerOutForDeliveryNotification(order.id, order.customer_phone);
      } catch (err) {
        console.error('[driver_scan] Failed to notify customer:', err.message);
      }
    }

    const apiKey = process.env.INFOBIP_API_KEY || 'd42824b2b707759420c14250c320ec7b-449822b8-55e1-4d67-906f-8a19af1d302e';
    const baseUrl = (process.env.INFOBIP_BASE_URL || 'https://y4r1q1.api.infobip.com').replace(/\/$/, '');
    const sender = (process.env.INFOBIP_WHATSAPP_SENDER || '96181202607').replace('+', '').trim();

    // wa.me fallback keeps full multiline format
    const waUrl = 'https://wa.me/' + target + '?text=' + encodeURIComponent(driverText);

    let sentVia = null;
    try {
      // Template message — works without an active session
      const tplRes = await fetch(baseUrl + '/whatsapp/1/message/template', {
        method: 'POST',
        headers: { 'Authorization': 'App ' + apiKey, 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          messages: [{
            from: sender,
            to: target,
            content: {
              templateName: 'order_to_driver',
              templateData: { body: { placeholders: [driverText] } },
              language: 'en'
            }
          }]
        })
      });
      const tplData = await tplRes.json().catch(() => ({}));
      const tplStatus = tplData && tplData.messages && tplData.messages[0] ? tplData.messages[0].status : null;
      console.log('[driver_scan] Template result:', tplRes.status, JSON.stringify(tplStatus));
      if (tplRes.ok && tplStatus && tplStatus.groupId !== 2) {
        sentVia = 'template';
      } else {
        console.log('[driver_scan] Template failed, no text fallback. groupId:', tplStatus && tplStatus.groupId, 'name:', tplStatus && tplStatus.name);
      }
    } catch (e) {
      console.error('[driver_scan] Infobip error:', e.message);
    }

    // Return order details so scan page can display them if WhatsApp wasn't sent
    res.json({
      success: true,
      orderId: order.id,
      sentVia,
      waUrl,
      orderDetails: {
        id: order.id,
        customerName: order.customer_name || '-',
        customerPhone: order.customer_phone || 'N/A',
        address: cleanAddr,
        items: items.map(i => i.quantity + 'x ' + (i.product_name || 'Item')).join(', '),
        total: Number(order.total_amount || 0).toFixed(2)
      }
    });
  } catch (err) {
    console.error('Error dispatching to driver:', err);
    res.status(500).json({ error: 'Failed to dispatch.' });
  } finally {
    client.release();
  }
});




// Handle wildcard routing for frontend pages
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server locally (skip if running as a Vercel serverless function)
if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
  });
}

module.exports = app;
