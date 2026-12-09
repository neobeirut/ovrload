document.addEventListener('DOMContentLoaded', () => {
  let products = [];
  let selectedCategory = 'All';
  let searchQuery = '';
  
  // Shopping Cart & Order settings state
  let cart = JSON.parse(localStorage.getItem('ovrload_cart')) || [];
  let orderType = 'delivery';
  let deliveryCost = 0.00;
  let discountPercent = 15.00;
  let currentProductInDrawer = null;
  let drawerQty = 1;
  let userCoords = null;

  // DOM Elements
  const productList = document.getElementById('product-list');
  const categoryScroller = document.getElementById('category-scroller');
  const detailOverlay = document.getElementById('detail-overlay');
  const drawerTitle = document.getElementById('drawer-title');
  const drawerPrice = document.getElementById('drawer-price');
  const drawerCategory = document.getElementById('drawer-category');
  const drawerDesc = document.getElementById('drawer-desc');
  const drawerImage = document.getElementById('drawer-image');
  const closeDrawerBtn = document.getElementById('close-drawer-btn');
  const drawerCustomizations = document.getElementById('drawer-customizations');

  // Quantity elements in details drawer
  const detailQtyVal = document.getElementById('detail-qty-val');
  const detailQtyMinus = document.getElementById('detail-qty-minus');
  const detailQtyPlus = document.getElementById('detail-qty-plus');
  const addToCartBtn = document.getElementById('add-to-cart-btn');

  function areCustomizationsEqual(c1, c2) {
    if (!c1 && !c2) return true;
    if (!c1 || !c2) return false;
    if (c1.length !== c2.length) return false;
    for (let i = 0; i < c1.length; i++) {
      if (c1[i].id !== c2[i].id) return false;
    }
    return true;
  }

  // Cart Preview Bar elements
  const cartPreviewBar = document.getElementById('cart-preview-bar');
  const cartPreviewCount = document.getElementById('cart-preview-count');
  const cartPreviewTotal = document.getElementById('cart-preview-total');
  const btnViewCart = document.getElementById('btn-view-cart');

  // Cart Drawer elements
  const cartOverlay = document.getElementById('cart-overlay');
  const closeCartBtn = document.getElementById('close-cart-btn');
  const cartItemsContainer = document.getElementById('cart-items-container');
  const cartSubtotal = document.getElementById('cart-subtotal');
  const cartDiscountRow = document.getElementById('cart-discount-row');
  const cartDiscountPercent = document.getElementById('cart-discount-percent');
  const cartDiscountVal = document.getElementById('cart-discount-val');
  const cartDeliveryVal = document.getElementById('cart-delivery-val');
  const cartTotalVal = document.getElementById('cart-total-val');

  // Form elements
  const checkoutForm = document.getElementById('checkout-form');
  const orderName = document.getElementById('order-name');
  const orderPhone = document.getElementById('order-phone');
  const orderLocation = document.getElementById('order-location');
  const orderLocationGroup = document.getElementById('order-location-group');
  const btnTypePickup = document.getElementById('btn-type-pickup');
  const btnTypeDelivery = document.getElementById('btn-type-delivery');
  const orderTimeType = document.getElementById('order-time-type');
  const scheduledTimeGroup = document.getElementById('scheduled-time-group');
  const orderTime = document.getElementById('order-time');
  const btnGpsLocation = document.getElementById('btn-gps-location');
  
  // Order Type Toggle Handlers (Pickup on the LEFT, Delivery on the RIGHT)
  if (btnTypePickup && btnTypeDelivery) {
    btnTypePickup.addEventListener('click', () => {
      orderType = 'pickup';
      deliveryCost = 0.00;
      btnTypePickup.classList.add('active');
      btnTypeDelivery.classList.remove('active');
      if (orderLocationGroup) orderLocationGroup.style.display = 'none';
      if (orderLocation) orderLocation.required = false;
      renderCart();
    });

    btnTypeDelivery.addEventListener('click', () => {
      orderType = 'delivery';
      btnTypeDelivery.classList.add('active');
      btnTypePickup.classList.remove('active');
      if (orderLocationGroup) orderLocationGroup.style.display = 'block';
      if (orderLocation) orderLocation.required = false;
      if (userCoords) {
        recalculateDelivery(userCoords.lat, userCoords.lng);
      } else {
        deliveryCost = 0.00;
        renderCart();
      }
    });
  }

  // Set copyright year
  document.getElementById('year').textContent = new Date().getFullYear();

  // Branch operational state
  let isBranchOpen = true;
  let branchClosureMessage = '';

  async function fetchBranchStatus() {
    try {
      const res = await fetch('api/branch-status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      
      let status = data.operational_status || 'open';
      if (!data.manual_override && (data.orders_active === false || data.is_active === false) && status === 'open') {
        status = 'closed';
      }
      const rawReason = (data.closure_reason || '').trim();
      const reasonText = rawReason ? ` (${rawReason})` : '';
      
      isBranchOpen = true;
      branchClosureMessage = '';

      // PRIORITY 0: Same-day POS manual override takes precedence over scheduled hours/weekdays
      // Automatically reverts to saved schedule when the day finishes (handled server-side).
      if (data.manual_override === 'open') {
        isBranchOpen = true;
        branchClosureMessage = '';
        renderBranchNoticeBanner();
        return;
      } else if (data.manual_override === 'closed') {
        isBranchOpen = false;
        branchClosureMessage = `Store is Closed${reasonText}`;
        renderBranchNoticeBanner();
        return;
      } else if (data.manual_override === 'closed_hour') {
        isBranchOpen = false;
        branchClosureMessage = `Store is Closed For an Hour${reasonText}`;
        renderBranchNoticeBanner();
        return;
      } else if (data.manual_override === 'closed_today') {
        isBranchOpen = false;
        branchClosureMessage = `Store is Closed For Today${reasonText}`;
        renderBranchNoticeBanner();
        return;
      }

      // Get current Beirut time details (HH:mm 24h format and weekday name)
      const nowBeirutWeekday = new Date().toLocaleDateString('en-US', { timeZone: 'Asia/Beirut', weekday: 'long' }).toLowerCase();
      const currentHHMM = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Beirut', hour: '2-digit', minute: '2-digit' });

      // Parse weekday schedule if present
      let sched = data.weekday_schedule;
      if (typeof sched === 'string') {
        try { sched = JSON.parse(sched); } catch(e){}
      }

      // Determine today's operating hours
      let openTime = (data.opening_time || '12:00').slice(0, 5);
      let closeTime = (data.closing_time || '23:00').slice(0, 5);
      let isWeekdayActive = true;

      if (sched && typeof sched === 'object' && sched[nowBeirutWeekday]) {
        const dayConfig = sched[nowBeirutWeekday];
        if (dayConfig.active === false) {
          isWeekdayActive = false;
        } else {
          if (dayConfig.open) openTime = dayConfig.open.slice(0, 5);
          if (dayConfig.close) closeTime = dayConfig.close.slice(0, 5);
        }
      }

      const capitalizedDay = nowBeirutWeekday.charAt(0).toUpperCase() + nowBeirutWeekday.slice(1);
      const isOutsideHours = (currentHHMM < openTime || currentHHMM >= closeTime);

      // PRIORITY 1: Closed (Indefinitely closed / hidden from customer in Admin)
      if (status === 'closed') {
        isBranchOpen = false;
        branchClosureMessage = `Store is Closed${reasonText}`;
      } 
      // PRIORITY 2: Weekday Closed for today
      else if (!isWeekdayActive) {
        isBranchOpen = false;
        branchClosureMessage = `Kitchen Closed on ${capitalizedDay}${reasonText}`;
      }
      // PRIORITY 3: Outside Operating Hours (Before openTime or After closeTime)
      else if (isOutsideHours) {
        isBranchOpen = false;
        if (currentHHMM < openTime) {
          branchClosureMessage = `Store is Closed (Opens today at ${openTime})`;
        } else {
          branchClosureMessage = `Store is Closed (Operating Hours: ${openTime} - ${closeTime})`;
        }
      }
      // PRIORITY 4: Operational Closures during Opening Hours (closed_hour or closed_today)
      else if (status === 'closed_hour') {
        isBranchOpen = false;
        branchClosureMessage = `Store is Closed For an Hour${reasonText}`;
      } else if (status === 'closed_today') {
        isBranchOpen = false;
        branchClosureMessage = `Store is Closed For Today${reasonText}`;
      }

      renderBranchNoticeBanner();
    } catch(err) {
      console.error('Error fetching branch status:', err);
    }
  }

  function renderBranchNoticeBanner() {
    const bannerEl = document.getElementById('branch-notice-banner');
    if (!bannerEl) return;

    if (!isBranchOpen) {
      bannerEl.style.display = 'flex';
      bannerEl.innerHTML = `
        <span style="font-size: 1.2rem;">⚠️</span>
        <div>
          <div style="font-weight: 800; font-size: 0.9rem;">Store Notice</div>
          <div style="font-size: 0.8rem; opacity: 0.95;">${branchClosureMessage}. Ordering is temporarily paused.</div>
        </div>
      `;
    } else {
      bannerEl.style.display = 'none';
    }
  }

  // Load backend order settings
  async function loadOrderSettings() {
    try {
      const res = await fetch('api/order-settings');
      if (res.ok) {
        const settings = await res.json();
        discountPercent = settings.discountPercent;
        if (orderType === 'delivery' && userCoords) {
          recalculateDelivery(userCoords.lat, userCoords.lng);
        } else {
          deliveryCost = 0.00;
        }
        renderCart();
      }
    } catch (err) {
      console.error('Error fetching order settings:', err);
    }
  }



  // Load products
  async function loadProducts() {
    try {
      const res = await fetch('api/products', { cache: 'no-store' });
      if (res.ok) {
        products = await res.json();
        
        // Fallback to 'All' if the default category is not found in database products
        const hasDefaultCategory = products.some(p => p.category && p.category.toLowerCase() === selectedCategory.toLowerCase());
        if (!hasDefaultCategory) {
          selectedCategory = 'All';
        }

        renderCategories();
        renderProducts();
      } else {
        productList.innerHTML = '<p class="no-products">Failed to load lineup.</p>';
      }
    } catch (err) {
      console.error('Error fetching products:', err);
      productList.innerHTML = '<p class="no-products">Connection error.</p>';
    }
  }

  // Render categories pills dynamically
  function renderCategories() {
    const uniqueCategories = ['All', ...new Set(products.map(p => p.category).filter(Boolean))];
    categoryScroller.innerHTML = uniqueCategories.map(cat => `
      <button class="category-tab ${cat.toLowerCase() === selectedCategory.toLowerCase() ? 'active' : ''}" data-category="${cat}">
        ${cat}
      </button>
    `).join('');

    // Attach click events
    categoryScroller.querySelectorAll('.category-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        selectedCategory = tab.getAttribute('data-category');
        categoryScroller.querySelectorAll('.category-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        renderProducts();
      });
    });
  }

  // Render product lineup
  function renderProducts() {
    const filtered = products.filter(product => {
      const matchesCategory = selectedCategory === 'All' || (product.category && product.category.toLowerCase() === selectedCategory.toLowerCase());
      const matchesSearch = product.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            (product.description && product.description.toLowerCase().includes(searchQuery.toLowerCase()));
      return matchesCategory && matchesSearch;
    });

    if (filtered.length > 0) {
      productList.innerHTML = filtered.map(product => {
        const isUnavailable = product.status && product.status !== 'Available';
        const statusLabel = isUnavailable ? (product.status || 'Unavailable Today') : '';

        return `
        <article class="product-card glass ${isUnavailable ? 'unavailable' : ''}" data-id="${product.id}">
          ${product.image_url ? `<img src="${escapeHtml(product.image_url)}" class="card-img" alt="${escapeHtml(product.name)}">` : ''}
          <div class="card-header">
            <h2 class="card-title">${escapeHtml(product.name)}</h2>
            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:0.25rem;">
              <span class="card-category">${escapeHtml(product.category)}</span>
              ${isUnavailable ? `<span class="card-status-badge unavailable">${escapeHtml(statusLabel)}</span>` : ''}
            </div>
          </div>
          ${product.description ? `<p class="card-description">${escapeHtml(product.description)}</p>` : ''}
          <div class="product-card-footer">
            <span class="card-price">$${product.unit_price_usd.toFixed(2)}</span>
            ${isUnavailable ? `
              <button type="button" class="btn-quick-add unavailable" disabled>
                Unavailable
              </button>
            ` : `
              <button type="button" class="btn-quick-add" data-id="${product.id}">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px; vertical-align: middle; display: inline-block;">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
                Add
              </button>
            `}
          </div>
        </article>
      `;
      }).join('');

      // Attach detail drawer click events
      productList.querySelectorAll('.product-card').forEach(card => {
        card.addEventListener('click', () => {
          const id = parseInt(card.getAttribute('data-id'));
          const product = products.find(p => p.id === id);
          if (product) openDrawer(product);
        });
      });

      // Attach quick add button click events
      productList.querySelectorAll('.btn-quick-add:not([disabled])').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation(); // Prevent triggering card click (opening drawer)
          const id = parseInt(btn.getAttribute('data-id'));
          const product = products.find(p => p.id === id);
          if (!product || (product.status && product.status !== 'Available')) return;

          // If the product has customizations, we must open the drawer so they can choose options
          if (product.customizations && product.customizations.length > 0) {
            openDrawer(product);
          } else {
            // Add directly to cart
            const existingIndex = cart.findIndex(item => item.id === product.id && (!item.customizations || item.customizations.length === 0));
            if (existingIndex > -1) {
              cart[existingIndex].qty += 1;
            } else {
              cart.push({
                id: product.id,
                name: product.name,
                unit_price_usd: product.unit_price_usd,
                image_url: product.image_url,
                qty: 1,
                customizations: []
              });
            }
            saveCart();
            renderCart();
            
            // Animate floating cart preview bar for visual feedback
            const bar = document.getElementById('cart-preview-bar');
            if (bar) {
              bar.style.transform = 'translateX(-50%) scale(1.05)';
              setTimeout(() => {
                bar.style.transform = 'translateX(-50%) scale(1)';
              }, 150);
            }
          }
        });
      });
    } else {
      productList.innerHTML = `
        <div class="no-products">
          <div class="no-products-icon">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="8" y1="12" x2="16" y2="12"></line>
            </svg>
          </div>
          <p>No items found matching "${escapeHtml(searchQuery)}"</p>
        </div>
      `;
    }
  }

  // Drawer modal management
  function openDrawer(product) {
    currentProductInDrawer = product;
    drawerQty = 1;
    detailQtyVal.textContent = drawerQty;

    drawerTitle.textContent = product.name;
    drawerCategory.textContent = product.category;
    drawerDesc.textContent = product.description || 'No additional details provided.';
    
    if (product.image_url) {
      drawerImage.src = product.image_url;
      drawerImage.alt = product.name;
      drawerImage.style.display = 'block';
    } else {
      drawerImage.src = '';
      drawerImage.style.display = 'none';
    }

    const isUnavailable = product.status && product.status !== 'Available';
    const existingAlert = drawerDesc.parentNode.querySelector('.unavailable-drawer-alert');
    if (existingAlert) existingAlert.remove();

    if (isUnavailable) {
      const alertDiv = document.createElement('div');
      alertDiv.className = 'unavailable-drawer-alert';
      alertDiv.textContent = `⚠️ This item is currently ${product.status || 'Unavailable Today'}`;
      drawerDesc.parentNode.insertBefore(alertDiv, drawerDesc.nextSibling);

      addToCartBtn.disabled = true;
      addToCartBtn.style.opacity = '0.5';
      addToCartBtn.style.cursor = 'not-allowed';
      addToCartBtn.textContent = product.status || 'Unavailable Today';
      detailQtyMinus.disabled = true;
      detailQtyPlus.disabled = true;
    } else {
      addToCartBtn.disabled = false;
      addToCartBtn.style.opacity = '1';
      addToCartBtn.style.cursor = 'pointer';
      addToCartBtn.textContent = 'Add to Order';
      detailQtyMinus.disabled = false;
      detailQtyPlus.disabled = false;
    }

    // Render customizations
    drawerCustomizations.innerHTML = '';
    if (product.customizations && product.customizations.length > 0) {
      const groups = {};
      product.customizations.forEach(c => {
        let groupName = c.option_group_name;
        if (!groupName) {
          if (c.customization_type === 'remove') {
            groupName = 'Remove Ingredients';
          } else {
            groupName = 'Custom Options';
          }
        }
        if (!groups[groupName]) {
          groups[groupName] = [];
        }
        groups[groupName].push(c);
      });

      for (const [groupName, options] of Object.entries(groups)) {
        const groupDiv = document.createElement('div');
        groupDiv.className = 'customization-group';

        const title = document.createElement('div');
        title.className = 'customization-group-title';
        title.textContent = groupName;
        groupDiv.appendChild(title);

        const optionsDiv = document.createElement('div');
        optionsDiv.className = 'customization-options';

        // "Remove" groups are always optional multi-select checkboxes with no default selection
        const isRemoveGroup = options.every(o => o.customization_type === 'remove') || /remove/i.test(groupName);
        const isMultiSelect = isRemoveGroup || options[0].is_multi_select;
        const inputType = isMultiSelect ? 'checkbox' : 'radio';
        const radioGroupName = `custom-group-${groupName.replace(/\s+/g, '-').toLowerCase()}`;

        options.forEach(opt => {
          const optId = `opt-${opt.id}`;
          
          const input = document.createElement('input');
          input.className = 'custom-option-input';
          input.type = inputType;
          input.id = optId;
          input.name = isMultiSelect ? optId : radioGroupName;
          input.value = opt.id;
          input.dataset.name = opt.name;
          input.dataset.price = opt.price || 0;
          input.dataset.type = opt.customization_type;
          input.dataset.group = groupName;

          if (!isMultiSelect && opt.is_default) {
            input.checked = true;
          }

          const label = document.createElement('label');
          label.className = 'custom-option-label';
          label.htmlFor = optId;

          const textSpan = document.createElement('span');
          if (opt.customization_type === 'remove') {
            textSpan.textContent = ('Remove ' + String(opt.name || '').trim().replace(/^remove\s+/i, '').replace(/\b\w/g, ch => ch.toUpperCase()));
          } else {
            textSpan.textContent = opt.name;
          }
          label.appendChild(textSpan);

          if (opt.price > 0) {
            const priceSpan = document.createElement('span');
            priceSpan.className = 'custom-option-price';
            priceSpan.textContent = `(+$${opt.price.toFixed(2)})`;
            label.appendChild(priceSpan);
          }

          optionsDiv.appendChild(input);
          optionsDiv.appendChild(label);
          input.addEventListener('change', updateDrawerPrice);
        });

        if (!isMultiSelect) {
          const checked = optionsDiv.querySelector('input:checked');
          if (!checked && optionsDiv.querySelector('input')) {
            optionsDiv.querySelector('input').checked = true;
          }
        }

        groupDiv.appendChild(optionsDiv);
        drawerCustomizations.appendChild(groupDiv);
      }
    }
    
    updateDrawerPrice();
    detailOverlay.style.display = 'flex';
  }

  function updateDrawerPrice() {
    if (!currentProductInDrawer) return;

    let basePrice = currentProductInDrawer.unit_price_usd;
    let extraPrice = 0;

    const checkedInputs = drawerCustomizations.querySelectorAll('input:checked');
    checkedInputs.forEach(input => {
      const price = parseFloat(input.dataset.price || 0);
      extraPrice += price;
    });

    const totalPrice = (basePrice + extraPrice) * drawerQty;
    drawerPrice.textContent = `$${totalPrice.toFixed(2)}`;
  }

  function closeDrawer() {
    detailOverlay.style.animation = 'fadeIn 0.2s reverse'; // Quick fadeout animation
    setTimeout(() => {
      detailOverlay.style.display = 'none';
      detailOverlay.style.animation = ''; // Reset animation
    }, 200);
  }

  closeDrawerBtn.addEventListener('click', closeDrawer);
  detailOverlay.addEventListener('click', (e) => {
    if (e.target === detailOverlay) closeDrawer();
  });

  // Quantity modification in Details Drawer
  detailQtyMinus.addEventListener('click', () => {
    if (drawerQty > 1) {
      drawerQty--;
      detailQtyVal.textContent = drawerQty;
      updateDrawerPrice();
    }
  });

  detailQtyPlus.addEventListener('click', () => {
    drawerQty++;
    detailQtyVal.textContent = drawerQty;
    updateDrawerPrice();
  });

  // Add to Cart implementation
  addToCartBtn.addEventListener('click', () => {
    if (!currentProductInDrawer) return;
    if (currentProductInDrawer.status && currentProductInDrawer.status !== 'Available') return;

    const selectedCustomizations = [];
    const checkedInputs = drawerCustomizations.querySelectorAll('input:checked');
    checkedInputs.forEach(input => {
      selectedCustomizations.push({
        id: parseInt(input.value),
        name: input.dataset.name,
        price: parseFloat(input.dataset.price || 0),
        type: input.dataset.type,
        group: input.dataset.group
      });
    });
    selectedCustomizations.sort((a, b) => a.id - b.id);

    let extraPrice = 0;
    selectedCustomizations.forEach(c => extraPrice += c.price);
    const itemUnitPrice = currentProductInDrawer.unit_price_usd + extraPrice;

    const existingIndex = cart.findIndex(item => 
      item.id === currentProductInDrawer.id && 
      areCustomizationsEqual(item.customizations, selectedCustomizations)
    );

    if (existingIndex > -1) {
      cart[existingIndex].qty += drawerQty;
    } else {
      cart.push({
        id: currentProductInDrawer.id,
        name: currentProductInDrawer.name,
        category: currentProductInDrawer.category,
        image_url: currentProductInDrawer.image_url,
        unit_price_usd: itemUnitPrice,
        base_price_usd: currentProductInDrawer.unit_price_usd,
        qty: drawerQty,
        customizations: selectedCustomizations
      });
    }

    saveCart();
    renderCart();
    closeDrawer();

    // Subtle bounce animation on the cart preview bar
    cartPreviewBar.classList.add('bounce');
    setTimeout(() => cartPreviewBar.classList.remove('bounce'), 300);
  });

  // Cart operations
  function saveCart() {
    localStorage.setItem('ovrload_cart', JSON.stringify(cart));
  }

  function updateCartQuantity(index, delta) {
    const item = cart[index];
    if (item) {
      item.qty += delta;
      if (item.qty <= 0) {
        cart.splice(index, 1);
      }
      saveCart();
      renderCart();
    }
  }

  function removeFromCart(index) {
    cart.splice(index, 1);
    saveCart();
    renderCart();
  }

  // Render cart details
  function renderCart() {
    let subtotal = 0;
    let totalItemsCount = 0;

    if (cart.length === 0) {
      cartItemsContainer.innerHTML = `
        <div class="no-products" style="padding: 2rem 0;">
          <div class="no-products-icon">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="9" cy="21" r="1"></circle>
              <circle cx="20" cy="21" r="1"></circle>
              <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>
            </svg>
          </div>
          <p>Your cart is empty.</p>
        </div>
      `;
      cartPreviewBar.classList.remove('active');
      setTimeout(() => { if (cart.length === 0) cartPreviewBar.style.display = 'none'; }, 400);
    } else {
      cartPreviewBar.style.display = 'block';
      setTimeout(() => { if (cart.length > 0) cartPreviewBar.classList.add('active'); }, 50);

      cartItemsContainer.innerHTML = cart.map((item, index) => {
        subtotal += item.unit_price_usd * item.qty;
        totalItemsCount += item.qty;
        
        let customizationsText = '';
        if (item.customizations && item.customizations.length > 0) {
          const names = item.customizations.map(c => {
            if (c.type === 'remove') {
              return ('Remove ' + String(c.name || '').trim().replace(/^remove\s+/i, '').replace(/\b\w/g, ch => ch.toUpperCase()));
            }
            return c.name;
          });
          customizationsText = `<div class="cart-item-customizations">${escapeHtml(names.join(', '))}</div>`;
        }
        
        return `
          <div class="cart-item">
            ${item.image_url ? `<img src="${escapeHtml(item.image_url)}" class="cart-item-img" alt="${escapeHtml(item.name)}">` : ''}
            <div class="cart-item-details">
              <span class="cart-item-name">${escapeHtml(item.name)}</span>
              ${customizationsText}
              <span class="cart-item-price">$${(item.unit_price_usd * item.qty).toFixed(2)}</span>
            </div>
            <div class="cart-item-actions">
              <div class="cart-item-qty-selector">
                <button type="button" class="cart-item-qty-btn btn-minus" data-index="${index}">−</button>
                <span class="cart-item-qty-val">${item.qty}</span>
                <button type="button" class="cart-item-qty-btn btn-plus" data-index="${index}">+</button>
              </div>
              <button type="button" class="cart-item-delete-btn" data-index="${index}">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
              </button>
            </div>
          </div>
        `;
      }).join('');

      // Attach button handlers inside cart list
      cartItemsContainer.querySelectorAll('.btn-minus').forEach(btn => {
        btn.addEventListener('click', () => {
          const index = parseInt(btn.getAttribute('data-index'));
          updateCartQuantity(index, -1);
        });
      });
      cartItemsContainer.querySelectorAll('.btn-plus').forEach(btn => {
        btn.addEventListener('click', () => {
          const index = parseInt(btn.getAttribute('data-index'));
          updateCartQuantity(index, 1);
        });
      });
      cartItemsContainer.querySelectorAll('.cart-item-delete-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const index = parseInt(btn.getAttribute('data-index'));
          removeFromCart(index);
        });
      });
    }

    // Calculations
    const effectiveDeliveryFee = orderType === 'delivery' ? deliveryCost : 0;
    const discountVal = discountPercent > 0 ? (subtotal * (discountPercent / 100)) : 0;
    const finalTotal = subtotal - discountVal + (cart.length > 0 ? effectiveDeliveryFee : 0);

    // Update Cost Summaries
    cartSubtotal.textContent = `$${subtotal.toFixed(2)}`;
    
    if (discountPercent > 0 && cart.length > 0) {
      cartDiscountPercent.textContent = discountPercent;
      cartDiscountVal.textContent = `-$${discountVal.toFixed(2)}`;
      cartDiscountRow.style.display = 'flex';
    } else {
      cartDiscountRow.style.display = 'none';
    }

    if (orderType === 'pickup') {
      cartDeliveryVal.textContent = '$0.00 (Pickup)';
    } else if (deliveryCost === 0) {
      cartDeliveryVal.textContent = '$0.00';
    } else {
      cartDeliveryVal.textContent = `$${deliveryCost.toFixed(2)}`;
    }
    cartTotalVal.textContent = `$${finalTotal.toFixed(2)}`;

    // Update Floating bar values
    cartPreviewCount.textContent = totalItemsCount;
    cartPreviewTotal.textContent = `$${finalTotal.toFixed(2)}`;
  }

  // Cart Drawer open/close
  function toggleCartDrawer(isOpen) {
    if (isOpen) {
      cartOverlay.style.display = 'flex';
      renderCart();
    } else {
      cartOverlay.style.animation = 'fadeIn 0.2s reverse';
      setTimeout(() => {
        cartOverlay.style.display = 'none';
        cartOverlay.style.animation = '';
      }, 200);
    }
  }

  btnViewCart.addEventListener('click', () => toggleCartDrawer(true));
  closeCartBtn.addEventListener('click', () => toggleCartDrawer(false));
  cartOverlay.addEventListener('click', (e) => {
    if (e.target === cartOverlay) toggleCartDrawer(false);
  });

  // Helper to get minimum delivery time (current time + 45 minutes)
  function getMinDeliveryTime() {
    const now = new Date();
    now.setMinutes(now.getMinutes() + 45);
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
  }

  // Scheduled Delivery Time Toggle
  orderTimeType.addEventListener('change', () => {
    if (orderTimeType.value === 'scheduled') {
      scheduledTimeGroup.style.display = 'flex';
      orderTime.required = true;
      const minTime = getMinDeliveryTime();
      orderTime.min = minTime;
      orderTime.value = minTime;
    } else {
      scheduledTimeGroup.style.display = 'none';
      orderTime.required = false;
      orderTime.value = '';
      orderTime.removeAttribute('min');
    }
  });

  // Dynamic Delivery Cost Recalculation
  async function recalculateDelivery(lat, lng) {
    try {
      const res = await fetch('api/calculate-delivery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: lat, longitude: lng })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.inDeliveryZone) {
          deliveryCost = data.fee;
          renderCart();
          
          if (btnGpsLocation) {
            btnGpsLocation.innerHTML = `
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px; vertical-align: middle; display: inline-block;">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
              Location Pinned!
            `;
            btnGpsLocation.style.background = 'rgba(37, 211, 102, 0.08)';
            btnGpsLocation.style.borderColor = 'rgba(37, 211, 102, 0.25)';
            btnGpsLocation.style.color = '#25d366';
          }
        } else {
          alert(data.error || 'Your address is outside our delivery zone.');
          userCoords = null;
          // Clear map pin
          orderLocation.value = orderLocation.value.replace(/\[Maps Pin: [^\]]+\]/, '').trim();
          if (btnGpsLocation) {
            btnGpsLocation.style.background = '';
            btnGpsLocation.style.borderColor = '';
            btnGpsLocation.style.color = '';
            btnGpsLocation.innerHTML = `
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px; vertical-align: middle; display: inline-block;">
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
                <circle cx="12" cy="10" r="3"></circle>
              </svg>
              Pin GPS Location
            `;
          }
          loadOrderSettings();
        }
      }
    } catch (err) {
      console.error('Error recalculating delivery:', err);
    }
  }

  // Address manual editing clears coordinates if map pin is deleted
  orderLocation.addEventListener('input', () => {
    const val = orderLocation.value;
    if (!val.includes('[Maps Pin:')) {
      userCoords = null;
      if (btnGpsLocation) {
        btnGpsLocation.style.background = '';
        btnGpsLocation.style.borderColor = '';
        btnGpsLocation.style.color = '';
        btnGpsLocation.innerHTML = `
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px; vertical-align: middle; display: inline-block;">
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
            <circle cx="12" cy="10" r="3"></circle>
          </svg>
          Pin GPS Location
        `;
      }
      deliveryCost = 0.00;
      renderCart();
    }
  });

  // GPS Location Pinning
  if (btnGpsLocation) {
    btnGpsLocation.addEventListener('click', () => {
      if (!navigator.geolocation) {
        alert('Geolocation is not supported by your browser.');
        return;
      }

      btnGpsLocation.classList.add('loading');
      btnGpsLocation.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="spin" style="margin-right: 4px; vertical-align: middle; display: inline-block;">
          <line x1="12" y1="2" x2="12" y2="6"></line>
          <line x1="12" y1="18" x2="12" y2="22"></line>
          <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line>
          <line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line>
          <line x1="2" y1="12" x2="6" y2="12"></line>
          <line x1="18" y1="12" x2="22" y2="12"></line>
          <line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line>
          <line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
        </svg>
        Locating...
      `;

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude;
          const lng = position.coords.longitude;
          userCoords = { lat, lng };
          const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
          
          // Append location URL to text address area
          let cleanVal = orderLocation.value.replace(/\[Maps Pin: [^\]]+\]/, '').trim();
          const separator = cleanVal ? '\n\n' : '';
          orderLocation.value = `${cleanVal}${separator}[Maps Pin: ${mapUrl}]`;
          
          btnGpsLocation.classList.remove('loading');
          
          // Recalculate cost
          recalculateDelivery(lat, lng);
          saveUserInfo();
        },
        (error) => {
          console.error('Geolocation error:', error);
          alert('Could not retrieve your location. Please check your browser permissions.');
          btnGpsLocation.classList.remove('loading');
          btnGpsLocation.innerHTML = `
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px; vertical-align: middle; display: inline-block;">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
              <circle cx="12" cy="10" r="3"></circle>
            </svg>
            Pin GPS Location
          `;
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });
  }

  // LocalStorage User Information management
  function loadUserInfo() {
    const savedName = localStorage.getItem('ovrload_user_name');
    const savedPhone = localStorage.getItem('ovrload_user_phone');
    const savedLoc = localStorage.getItem('ovrload_user_location');

    if (savedName) orderName.value = savedName;
    if (savedPhone) orderPhone.value = savedPhone;
    if (savedLoc) {
      orderLocation.value = savedLoc;
      // Extract coordinates if present
      const match = savedLoc.match(/\[Maps Pin: https:\/\/www.google.com\/maps\?q=(-?\d+\.?\d*),\s*(-?\d+\.?\d*)\]/);
      if (match) {
        userCoords = {
          lat: parseFloat(match[1]),
          lng: parseFloat(match[2])
        };
        recalculateDelivery(userCoords.lat, userCoords.lng);
      }
    }
  }

  function saveUserInfo() {
    localStorage.setItem('ovrload_user_name', orderName.value);
    localStorage.setItem('ovrload_user_phone', orderPhone.value);
    localStorage.setItem('ovrload_user_location', orderLocation.value);
  }

  // Format order description and customer info into WhatsApp format
  function getWhatsAppUrl(orderId = null) {
    const name = orderName.value.trim();
    const phone = orderPhone.value.trim();
    const location = orderLocation.value.trim();
    const timeType = orderTimeType.value;
    const timeVal = orderTime.value;
    
    const deliveryTime = timeType === 'asap' ? 'ASAP' : `Scheduled for ${timeVal}`;

    let subTotal = 0;
    let itemsText = '';
    
    cart.forEach(item => {
      const itemTotal = item.unit_price_usd * item.qty;
      subTotal += itemTotal;
      
      let custDesc = '';
      if (item.customizations && item.customizations.length > 0) {
        const names = item.customizations.map(c => {
          if (c.type === 'remove') {
            return ('Remove ' + String(c.name || '').trim().replace(/^remove\s+/i, '').replace(/\b\w/g, ch => ch.toUpperCase()));
          }
          if (c.price > 0) {
            return `${c.name} (+$${c.price})`;
          }
          return c.name;
        });
        custDesc = `  + ${names.join(', ')}\r\n`;
      }
      itemsText += `* ${item.qty}x ${item.name}\r\n${custDesc}`;
    });

    const effectiveDeliveryFee = orderType === 'delivery' ? deliveryCost : 0;
    const discountVal = discountPercent > 0 ? (subTotal * (discountPercent / 100)) : 0;
    const totalVal = subTotal - discountVal + effectiveDeliveryFee;

    const header = orderId ? `NEW ORDER #${orderId} - OVRLOAD\r\n` : `NEW ORDER - OVRLOAD\r\n`;
    let text = header;
    text += `================================\r\n\r\n`;
    text += `Customer Details:\r\n`;
    if (orderId) {
      text += `* Order ID: #${orderId}\r\n`;
    }
    text += `* Name: ${name}\r\n`;
    text += `* Phone: ${phone}\r\n`;
    text += `* Order Type: ${orderType === 'pickup' ? 'Pickup' : 'Delivery'}\r\n`;
    let hasMapsPin = false;
    if (orderType === 'delivery') {
      const mapsMatch = location ? location.match(/\[Maps Pin:\s*(.*?)\]/i) : null;
      let cleanAddr = location || '';
      let mapsPin = '';
      if (mapsMatch) {
        mapsPin = mapsMatch[1].trim();
        cleanAddr = cleanAddr.replace(/\[Maps Pin:\s*.*?\]/gi, '').trim();
      }
      if (!mapsPin && userCoords && userCoords.lat && userCoords.lng) {
        mapsPin = `https://www.google.com/maps?q=${userCoords.lat},${userCoords.lng}`;
      }
      if (mapsPin) {
        hasMapsPin = true;
      }
      if (cleanAddr && mapsPin) {
        text += `* Delivery Address: ${cleanAddr}\r\n* Location: ${mapsPin}\r\n`;
      } else if (cleanAddr) {
        text += `* Delivery Address: ${cleanAddr}\r\n* Location: Sending location pin now\r\n`;
      } else if (mapsPin) {
        text += `* Delivery Address: Pinned Location\r\n* Location: ${mapsPin}\r\n`;
      } else {
        text += `* Delivery Address: Sending location pin now\r\n`;
      }
    }
    text += `* Requested Time: ${deliveryTime}\r\n\r\n`;
    
    text += `Items Ordered:\r\n`;
    text += itemsText + `\r\n`;
    
    text += `Payment Summary:\r\n`;
    text += `* Subtotal: $${subTotal.toFixed(2)}\r\n`;
    if (discountPercent > 0) {
      text += `* WhatsApp Discount (${discountPercent}%): -$${discountVal.toFixed(2)}\r\n`;
    }
    if (orderType === 'delivery' && !hasMapsPin) {
      text += `* Delivery Fee: Pending location confirmation\r\n`;
      text += `* Total Amount: $${totalVal.toFixed(2)} + Delivery\r\n\r\n`;
      text += `📍 I am sharing my live location with you below to confirm the delivery fee and proceed with my order!`;
    } else {
      text += `* Delivery Fee: $${effectiveDeliveryFee.toFixed(2)}\r\n`;
      text += `* Total Amount: $${totalVal.toFixed(2)}\r\n\r\n`;
      text += `We are preparing your items now! Thank you for ordering from OVRLOAD`;
    }

    return `https://wa.me/96181202607?text=${encodeURIComponent(text)}`;
  }

  // Handle Close for Order Success Overlay Modal
  const closeSuccessBtn = document.getElementById('btn-close-success-modal');
  const successOverlay = document.getElementById('order-success-overlay');
  if (closeSuccessBtn && successOverlay) {
    closeSuccessBtn.addEventListener('click', () => {
      successOverlay.style.display = 'none';
    });
  }

  // Handle Location Prompt Overlay Elements
  const locationPromptOverlay = document.getElementById('location-prompt-overlay');
  const btnPromptProceedWa = document.getElementById('btn-prompt-proceed-wa');
  const btnPromptGoBack = document.getElementById('btn-prompt-go-back');

  if (btnPromptGoBack && locationPromptOverlay) {
    btnPromptGoBack.addEventListener('click', () => {
      locationPromptOverlay.style.display = 'none';
      if (orderLocationGroup) {
        orderLocationGroup.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      if (btnGpsLocation) {
        btnGpsLocation.classList.add('pulse-focus');
        setTimeout(() => {
          btnGpsLocation.classList.remove('pulse-focus');
        }, 2400);
      }
      if (orderLocation) {
        orderLocation.focus();
      }
    });
  }

  let isSubmittingOrder = false;

  if (btnPromptProceedWa && locationPromptOverlay) {
    btnPromptProceedWa.addEventListener('click', () => {
      if (isSubmittingOrder) return;
      locationPromptOverlay.style.display = 'none';
      executeOrderSubmission(true);
    });
  }

  if (locationPromptOverlay) {
    locationPromptOverlay.addEventListener('click', (e) => {
      if (e.target === locationPromptOverlay) {
        locationPromptOverlay.style.display = 'none';
      }
    });
  }

  // Handle Form Submit / Checkout
  checkoutForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmittingOrder) return;
    isSubmittingOrder = true;

    const submitBtn = document.getElementById('btn-whatsapp-order');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerText = 'Checking...';
    }

    const resetSubmitGuard = () => {
      isSubmittingOrder = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerText = 'Place the Order';
      }
    };

    // Always re-check live branch status before blocking/submitting
    await fetchBranchStatus();

    if (!isBranchOpen) {
      resetSubmitGuard();
      alert(`⚠️ ${branchClosureMessage}\n\nWe cannot process new orders at this time. Thank you for your understanding!`);
      return;
    }
    
    if (cart.length === 0) {
      resetSubmitGuard();
      alert('Your cart is empty.');
      return;
    }

    if (orderTimeType.value === 'scheduled' && orderTime.value) {
      const minTime = getMinDeliveryTime();
      if (orderTime.value < minTime) {
        resetSubmitGuard();
        alert(`Please select a delivery time that is at least 45 minutes from now (after ${minTime}).`);
        return;
      }
    }

    // Check if delivery order has a pinned GPS location
    const hasPinnedLocation = Boolean((userCoords && userCoords.lat && userCoords.lng) || (orderLocation && orderLocation.value.includes('[Maps Pin:')));

    if (orderType === 'delivery' && !hasPinnedLocation) {
      if (locationPromptOverlay) {
        resetSubmitGuard();
        locationPromptOverlay.style.display = 'flex';
        return;
      }
    }

    executeOrderSubmission(false);
  });

  // Execute Order Submission Logic
  async function executeOrderSubmission(sendLocationOnWhatsApp = false) {
    isSubmittingOrder = true;
    saveUserInfo();

    const name = orderName.value.trim();
    const phone = orderPhone.value.trim();
    const location = orderLocation.value.trim();
    const timeType = orderTimeType.value;
    const timeVal = orderTime.value;
    const deliveryTime = timeType === 'asap' ? 'ASAP' : `Scheduled for ${timeVal}`;

    // Calculate totals for DB save
    let subTotal = 0;
    cart.forEach(item => { subTotal += item.unit_price_usd * item.qty; });
    const effectiveDeliveryFee = orderType === 'delivery' ? deliveryCost : 0;
    const discountVal = discountPercent > 0 ? (subTotal * (discountPercent / 100)) : 0;
    const totalVal = subTotal - discountVal + effectiveDeliveryFee;

    const submitBtn = document.getElementById('btn-whatsapp-order');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerText = 'Placing Order...';
    }

    // Helper to finish order, reset cart, and show success modal on screen
    function finishOrderSuccess(orderId) {
      const directWaUrl = getWhatsAppUrl(orderId);

      // Clear cart
      cart = [];
      saveCart();
      renderCart();
      toggleCartDrawer(false);

      // Show success modal on screen
      const sOverlay = document.getElementById('order-success-overlay');
      const sMsg = document.getElementById('order-success-msg');
      const sWaBtn = document.getElementById('btn-open-whatsapp-direct');

      if (sMsg && orderId) {
        if (sendLocationOnWhatsApp) {
          sMsg.textContent = `Your order #${orderId} has been placed! We haven’t received your location yet. Please share it with us on WhatsApp so we can confirm the delivery fee and proceed with your order.`;
        } else {
          sMsg.textContent = `Your order #${orderId} has been sent to our kitchen! We have sent a confirmation message to your WhatsApp.`;
        }
      }

      if (sWaBtn) {
        sWaBtn.href = directWaUrl;
        sWaBtn.style.display = sendLocationOnWhatsApp ? 'flex' : 'none';
      }

      if (sOverlay) {
        sOverlay.style.display = 'flex';
      }


    }

    // Save order to DB and trigger automated Infobip WhatsApp confirmation
    try {
      const addressToSave = orderType === 'pickup'
        ? 'Pickup at Store'
        : (location || 'Location to be sent on WhatsApp');

      const res = await fetch('/api/orders/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: name,
          customerPhone: phone,
          deliveryAddress: addressToSave,
          orderType: orderType,
          deliveryTime,
          items: cart.map(item => ({
            id: item.id,
            name: item.name,
            qty: item.qty,
            unit_price_usd: item.unit_price_usd,
            customizations: item.customizations || []
          })),
          subtotal: subTotal,
          discountAmount: discountVal,
          deliveryFee: effectiveDeliveryFee,
          total: totalVal,
          lat: (orderType === 'delivery' && userCoords) ? userCoords.lat : null,
          lng: (orderType === 'delivery' && userCoords) ? userCoords.lng : null
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        finishOrderSuccess(data.orderId);
      } else {
        alert('Could not complete order: ' + (data.error || 'Please try again.'));
      }
    } catch (err) {
      console.error('Order save failed:', err);
      alert('Could not complete order. Please check your internet connection and try again.');
    } finally {
      isSubmittingOrder = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerText = 'Place the Order';
      }
    }
  }

  // Helper function to escape HTML special characters
  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Drag-to-scroll support for categories scroller on desktop
  const initDragScroll = () => {
    let isDown = false;
    let startX;
    let scrollLeft;

    categoryScroller.addEventListener('mousedown', (e) => {
      isDown = true;
      categoryScroller.classList.add('dragging');
      startX = e.pageX - categoryScroller.offsetLeft;
      scrollLeft = categoryScroller.scrollLeft;
    });

    categoryScroller.addEventListener('mouseleave', () => {
      isDown = false;
      categoryScroller.classList.remove('dragging');
    });

    categoryScroller.addEventListener('mouseup', () => {
      isDown = false;
      categoryScroller.classList.remove('dragging');
    });

    categoryScroller.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      e.preventDefault();
      const x = e.pageX - categoryScroller.offsetLeft;
      const walk = (x - startX) * 1.5; // Scroll speed multiplier
      categoryScroller.scrollLeft = scrollLeft - walk;
    });
  };

  initDragScroll();

  // ── Progressive Web App (PWA) & Install Prompt Logic ────────
  let deferredInstallPrompt = null;
  const pwaInstallBanner = document.getElementById('pwa-install-banner');
  const pwaBannerClose = document.getElementById('pwa-banner-close');
  const btnPwaBannerDismiss = document.getElementById('btn-pwa-banner-dismiss');
  const btnPwaBannerInstall = document.getElementById('btn-pwa-banner-install');
  const pwaInstallRow = document.getElementById('pwa-install-row');
  const btnPwaQuickInstall = document.getElementById('btn-pwa-quick-install');
  const iosInstallOverlay = document.getElementById('ios-install-overlay');
  const btnCloseIosGuide = document.getElementById('btn-close-ios-guide');

  // Check if running in standalone mode (already installed)
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || 
                       window.navigator.standalone === true || 
                       document.referrer.includes('android-app://');

  // Check if user is on iOS Safari
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  const isSafari = /^((?!chrome|android).)*safari/i.test(window.navigator.userAgent);
  const isIosSafari = isIos && isSafari;

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js')
        .then((reg) => {
          console.log('[PWA] Service Worker registered with scope:', reg.scope);
        })
        .catch((err) => {
          console.warn('[PWA] Service Worker registration failed:', err);
        });
    });
  }

  function showPwaBanner() {
    if (isStandalone) return;
    // Check if dismissed in this session
    if (sessionStorage.getItem('ovrload_pwa_dismissed') === 'true') return;
    if (pwaInstallBanner) {
      pwaInstallBanner.style.display = 'block';
    }
  }

  function hidePwaBanner(rememberDismissal = false) {
    if (pwaInstallBanner) {
      pwaInstallBanner.style.animation = 'fadeIn 0.2s reverse forwards';
      setTimeout(() => {
        pwaInstallBanner.style.display = 'none';
        pwaInstallBanner.style.animation = '';
      }, 200);
    }
    if (rememberDismissal) {
      sessionStorage.setItem('ovrload_pwa_dismissed', 'true');
    }
  }

  function showQuickInstallRow() {
    if (isStandalone) return;
    if (pwaInstallRow) {
      pwaInstallRow.style.display = 'block';
    }
  }

  function hideQuickInstallRow() {
    if (pwaInstallRow) {
      pwaInstallRow.style.display = 'none';
    }
  }

  function triggerInstallFlow() {
    if (deferredInstallPrompt) {
      // Chromium / Android / Desktop install prompt
      deferredInstallPrompt.prompt();
      deferredInstallPrompt.userChoice.then((choiceResult) => {
        if (choiceResult.outcome === 'accepted') {
          console.log('[PWA] User accepted the install prompt');
          hidePwaBanner(true);
          hideQuickInstallRow();
        } else {
          console.log('[PWA] User dismissed the install prompt');
        }
        deferredInstallPrompt = null;
      });
    } else if (isIosSafari) {
      // Show iOS instruction modal
      if (iosInstallOverlay) {
        iosInstallOverlay.style.display = 'flex';
      }
    } else {
      // Fallback instructions for unsupported prompt browsers
      alert('To install OVRLOAD, tap the Install icon in your browser address bar or menu, or select "Add to Home Screen".');
    }
  }

  // Handle Chromium / Android / Edge beforeinstallprompt
  window.addEventListener('beforeinstallprompt', (e) => {
    // Prevent default browser mini-infobar
    e.preventDefault();
    deferredInstallPrompt = e;

    if (!isStandalone) {
      showQuickInstallRow();
      // Propose installation to client shortly after opening the app
      setTimeout(() => {
        showPwaBanner();
      }, 1200);
    }
  });

  // Handle iOS Safari initial proposal
  if (!isStandalone && isIosSafari) {
    showQuickInstallRow();
    setTimeout(() => {
      showPwaBanner();
    }, 1500);
  }

  // Handle successful installation
  window.addEventListener('appinstalled', () => {
    console.log('[PWA] OVRLOAD app installed successfully!');
    hidePwaBanner(true);
    hideQuickInstallRow();
    deferredInstallPrompt = null;
  });

  // Button Event Listeners
  if (btnPwaBannerInstall) {
    btnPwaBannerInstall.addEventListener('click', triggerInstallFlow);
  }

  if (btnPwaQuickInstall) {
    btnPwaQuickInstall.addEventListener('click', triggerInstallFlow);
  }

  if (pwaBannerClose) {
    pwaBannerClose.addEventListener('click', () => hidePwaBanner(true));
  }

  if (btnPwaBannerDismiss) {
    btnPwaBannerDismiss.addEventListener('click', () => hidePwaBanner(true));
  }

  if (btnCloseIosGuide) {
    btnCloseIosGuide.addEventListener('click', () => {
      if (iosInstallOverlay) iosInstallOverlay.style.display = 'none';
    });
  }

  if (iosInstallOverlay) {
    iosInstallOverlay.addEventListener('click', (e) => {
      if (e.target === iosInstallOverlay) {
        iosInstallOverlay.style.display = 'none';
      }
    });
  }
  
  // Initial loading order
  fetchBranchStatus();
  loadProducts();
  loadOrderSettings();
  loadUserInfo();
});
