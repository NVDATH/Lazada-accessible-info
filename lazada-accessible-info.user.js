// ==UserScript==
// @name         Lazada accessible info
// @namespace    http://tampermonkey.net
// @version      4.0
// @description  ช่วยอ่านข้อมูลสินค้าและรีวิว Lazada สำหรับผู้ใช้โปรแกรมอ่านหน้าจอ: สแกนตัวเลือกสินค้า ราคา รีวิว แล้วคัดลอกเป็นรายงาน (ผลสแกนแสดงเมื่อมีข้อมูลจริง ส่วนท้ายหน้าเว็บของ Lazada ซ่อนเป็นค่าปริยาย ติ๊กแสดงได้)
// @match        *://www.lazada.co.th/products/*
// @updateURL    https://raw.githubusercontent.com/NVDATH/lazada-accessible-info/main/lazada-accessible-info.user.js
// @downloadURL  https://raw.githubusercontent.com/NVDATH/lazada-accessible-info/main/lazada-accessible-info.user.js
// @grant        GM_xmlhttpRequest
// @connect      lazcdn.com
// @connect      alicdn.com
// @connect      *
// ==/UserScript==

(function() {
    'use strict';

    let productData = {
        title: '',
        badges: [],
        url: window.location.href,
        sellerStats: [],
        deliveryInfo: [],
        warrantyInfo: [],
        skus: [],
        description: '',
        reviews: new Map()
    };

    let scanState = {
        skusDone: false,
        reviewsDone: false
    };

    let isScanning = false;
    let stopRequested = false;

    function injectStyles() {
        if (document.getElementById('a11y-v3-style')) return;
        const style = document.createElement('style');
        style.id = 'a11y-v3-style';
        style.textContent = `
#a11y-v3-section { box-sizing: border-box; padding: 24px; margin: 32px auto; max-width: 1200px; background: #fff; color: #000; border: 3px solid #000; border-radius: 8px; font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; font-size: 16px; line-height: 1.6; }
#a11y-v3-section *, #a11y-v3-section *::before, #a11y-v3-section *::after { box-sizing: border-box; }
#a11y-v3-section [hidden] { display: none !important; }
html[data-a11y-hide-footer] .a11y-footer-target { display: none !important; }
#a11y-v3-section h2 { margin: 0 0 6px; font-size: 22px; line-height: 1.3; }
#a11y-v3-section h3 { margin: 0 0 12px; font-size: 18px; line-height: 1.3; }
#a11y-v3-section .a11y-intro { margin: 0 0 8px; color: #333; font-size: 14px; }
#a11y-v3-section .a11y-group { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
#a11y-v3-section button { padding: 10px 16px; font-family: inherit; font-size: 16px; color: #000; background: #fff; border: 2px solid #000; border-radius: 6px; cursor: pointer; }
#a11y-v3-section button.a11y-primary { background: #000; color: #fff; font-weight: bold; }
#a11y-v3-section button.a11y-small { padding: 4px 10px; font-size: 14px; }
#a11y-v3-section button:hover:not(:disabled) { background: #ffe08a; color: #000; }
#a11y-v3-section button:disabled { opacity: 0.5; cursor: not-allowed; }
#a11y-v3-section :focus-visible { outline: 4px solid #0050d0; outline-offset: 2px; }
#a11y-v3-section #a11y-v3-status { margin: 16px 0 0; padding: 10px 12px; font-weight: bold; background: #f0f0f0; border-left: 6px solid #000; border-radius: 4px; }
#a11y-v3-section > .a11y-check { margin: 4px 0 12px; }
#a11y-v3-section .a11y-check { display: flex; align-items: center; gap: 8px; margin: 4px 0; cursor: pointer; }
#a11y-v3-section .a11y-check input { width: 20px; height: 20px; margin: 0; cursor: pointer; }
#a11y-v3-section .a11y-block { margin-top: 24px; padding-top: 16px; border-top: 2px solid #ccc; }
#a11y-v3-section select { padding: 6px 8px; font-family: inherit; font-size: 15px; color: #000; background: #fff; border: 2px solid #000; border-radius: 4px; }
#a11y-v3-section #a11y-sku-filter { max-width: 260px; }
#a11y-v3-section ul { margin: 12px 0 0; padding-left: 24px; }
#a11y-v3-section li { margin-bottom: 12px; }
`;
        document.head.appendChild(style);
    }

    function makeButton(id, text, handler, cls) {
        const btn = document.createElement('button');
        if (id) btn.id = id;
        btn.type = 'button';
        btn.textContent = text;
        if (cls) btn.className = cls;
        btn.addEventListener('click', handler);
        return btn;
    }

    function makeGroup(label) {
        const g = document.createElement('div');
        g.className = 'a11y-group';
        g.setAttribute('role', 'group');
        g.setAttribute('aria-label', label);
        return g;
    }

    function makeCheckbox(id, labelText, onChange) {
        const label = document.createElement('label');
        label.className = 'a11y-check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.id = id;
        cb.checked = false;
        cb.addEventListener('change', onChange);
        label.append(cb, labelText);
        return { label, cb };
    }

    function updateSectionVisibility() {
        const skuBlock = document.getElementById('a11y-sku-block');
        const revBlock = document.getElementById('a11y-review-block');
        if (skuBlock) skuBlock.hidden = productData.skus.length === 0;
        if (revBlock) revBlock.hidden = productData.reviews.size === 0;
    }

    function findFooterTargets() {
        const ours = document.getElementById('a11y-v3-section');
        const isSafe = (el) => {
            if (!el || el === document.body || el === document.documentElement) return false;
            if (ours && (el === ours || el.contains(ours) || ours.contains(el))) return false;
            if (el.querySelector('#module_product_title_1, #module_product_review, #module_sku-select')) return false;
            return true;
        };

        // วิธีที่ 1: หาจากหัวข้อ h3 ตั้งแต่ "ศูนย์ดูแลลูกค้า" ถึง "Follow Us" แล้วเอากล่องที่ครอบทั้งหมด
        const h3s = Array.from(document.querySelectorAll('h3')).filter(h => !(ours && ours.contains(h)));
        const first = h3s.find(h => /ศูนย์ดูแลลูกค้า|customer\s*care/i.test(h.textContent));
        const last = h3s.slice().reverse().find(h => /follow\s*us|ติดตามเรา/i.test(h.textContent));
        if (first && last) {
            let node = first;
            while (node && !node.contains(last)) node = node.parentElement;
            if (isSafe(node)) return [node];
        }

        // วิธีที่ 2 (สำรอง): องค์ประกอบ footer ที่มี h3 อยู่ข้างใน
        const cands = Array.from(document.querySelectorAll('footer, #J_LzdFooter, [id*="footer" i], [class*="footer" i]'))
            .filter(el => isSafe(el) && el.querySelector('h3'));
        return cands.filter(el => !cands.some(o => o !== el && o.contains(el)));
    }

    function applyFooterVisibility() {
        const cb = document.getElementById('a11y-show-footer');
        const show = !!(cb && cb.checked);
        document.querySelectorAll('.a11y-footer-target').forEach(el => el.classList.remove('a11y-footer-target'));
        if (show) {
            document.documentElement.removeAttribute('data-a11y-hide-footer');
        } else {
            document.documentElement.setAttribute('data-a11y-hide-footer', '1');
        }
        const targets = findFooterTargets();
        targets.forEach(el => el.classList.add('a11y-footer-target'));
        return targets.length;
    }

    function createUI() {
        if (document.getElementById('a11y-v3-section')) return;
        injectStyles();

        const section = document.createElement('section');
        section.id = 'a11y-v3-section';
        section.setAttribute('aria-labelledby', 'a11y-v3-heading');

        const heading = document.createElement('h2');
        heading.id = 'a11y-v3-heading';
        heading.tabIndex = -1;
        heading.textContent = 'เครื่องมือช่วยอ่านข้อมูลสินค้าและรีวิวทั้งหมด (Lazada accessible info v4.0)';

        const intro = document.createElement('p');
        intro.className = 'a11y-intro';
        intro.textContent = 'กดสแกนก่อน เมื่อสแกนเสร็จ รายการตัวเลือกสินค้าและรีวิวจะแสดงขึ้นด้านล่าง และคัดลอกรายงานได้';

        // 1. ปุ่มสแกน
        const scanGroup = makeGroup('สแกนข้อมูล');
        scanGroup.append(
            makeButton('a11y-scan-all-btn', 'Scan Full Product (ทั้งหมด)', () => runScanMode('all', false), 'a11y-primary'),
            makeButton('a11y-scan-sku-btn', 'Scan SKUs & Images Only', () => runScanMode('sku', false)),
            makeButton('a11y-scan-rev-btn', 'Scan Reviews Only', () => runScanMode('reviews', false)),
            makeButton('a11y-rescan-all-btn', 'Force Re-scan All (ล้างค่าสแกนใหม่)', () => runScanMode('all', true)),
            makeButton('a11y-stop-btn', 'Stop', () => {
                stopRequested = true;
                updateStatus('กำลังหยุด...');
            })
        );
        scanGroup.querySelector('#a11y-stop-btn').disabled = true;

        // 2. ปุ่มคัดลอก
        const copyGroup = makeGroup('คัดลอกข้อมูล');
        copyGroup.append(
            makeButton('a11y-copy-report-btn', 'Copy Full Report for AI', copyFullReportForAI, 'a11y-primary'),
            makeButton('a11y-debug-btn', 'Copy Debug HTML', copyDebugHTML)
        );

        // Status Region
        const status = document.createElement('p');
        status.id = 'a11y-v3-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.textContent = 'พร้อมใช้งาน';

        // 3. ตัวเลือกเดียว: แสดงส่วนท้ายหน้าเว็บของ Lazada (ค่าปริยาย: ซ่อน)
        const showFooter = makeCheckbox('a11y-show-footer', 'แสดงส่วนท้ายหน้าเว็บของ Lazada (ศูนย์ดูแลลูกค้า ถึง Follow Us)', () => {
            const n = applyFooterVisibility();
            if (showFooter.cb.checked) updateStatus('แสดงส่วนท้ายหน้าเว็บของ Lazada แล้ว');
            else if (n === 0) updateStatus('ยังไม่พบส่วนท้ายหน้าเว็บ (อาจยังโหลดไม่เสร็จ) ถ้ายังไม่ถูกซ่อน กด Copy Debug HTML เพื่อส่งโครงหน้าให้ตรวจแก้');
            else updateStatus('ซ่อนส่วนท้ายหน้าเว็บของ Lazada แล้ว');
        });

        // 4. ส่วนแสดงตัวเลือกสินค้าและรูปภาพ (ซ่อนจนกว่าจะสแกนและติ๊กแสดง)
        const skuBlock = document.createElement('section');
        skuBlock.id = 'a11y-sku-block';
        skuBlock.className = 'a11y-block';
        skuBlock.setAttribute('aria-labelledby', 'a11y-sku-heading');
        skuBlock.hidden = true;

        const skuHeading = document.createElement('h3');
        skuHeading.id = 'a11y-sku-heading';
        skuHeading.textContent = 'รายการตัวเลือกสินค้าและรูปภาพ (เรียงตามหน้าเว็บ)';

        const skuList = document.createElement('ul');
        skuList.id = 'a11y-sku-list';
        skuBlock.append(skuHeading, skuList);

        // 5. ส่วนแสดงและกรองรีวิว (ซ่อนจนกว่าจะสแกนและติ๊กแสดง)
        const reviewBlock = document.createElement('section');
        reviewBlock.id = 'a11y-review-block';
        reviewBlock.className = 'a11y-block';
        reviewBlock.setAttribute('aria-labelledby', 'a11y-review-heading');
        reviewBlock.hidden = true;

        const reviewHeading = document.createElement('h3');
        reviewHeading.id = 'a11y-review-heading';
        reviewHeading.textContent = 'รายการรีวิวสินค้า';

        const reviewFilters = makeGroup('กรองรีวิว');

        const starLabel = document.createElement('label');
        starLabel.htmlFor = 'a11y-star-filter';
        starLabel.textContent = 'กรองดาว: ';

        const starSelect = document.createElement('select');
        starSelect.id = 'a11y-star-filter';
        [
            { val: 'all', text: 'ทั้งหมด' },
            { val: '5', text: '5 ดาว' },
            { val: '4', text: '4 ดาว' },
            { val: '3', text: '3 ดาว' },
            { val: '2', text: '2 ดาว' },
            { val: '1', text: '1 ดาว' }
        ].forEach(opt => {
            const o = document.createElement('option');
            o.value = opt.val;
            o.textContent = opt.text;
            starSelect.appendChild(o);
        });
        starSelect.addEventListener('change', renderReviews);

        const skuLabel = document.createElement('label');
        skuLabel.htmlFor = 'a11y-sku-filter';
        skuLabel.textContent = 'ตัวเลือก: ';

        const skuSelect = document.createElement('select');
        skuSelect.id = 'a11y-sku-filter';
        const defaultSkuOpt = document.createElement('option');
        defaultSkuOpt.value = 'all';
        defaultSkuOpt.textContent = 'ทั้งหมด';
        skuSelect.appendChild(defaultSkuOpt);
        skuSelect.addEventListener('change', renderReviews);

        const hideEmpty = makeCheckbox('a11y-hide-empty', 'ซ่อนรีวิวที่ไม่มีข้อความ', renderReviews);
        hideEmpty.cb.checked = true;

        const copyReviewsBtn = makeButton('a11y-copy-filtered-btn', 'Copy Filtered Reviews', copyFilteredReviewsOnly, 'a11y-small');

        reviewFilters.append(starLabel, starSelect, skuLabel, skuSelect, hideEmpty.label, copyReviewsBtn);

        const reviewList = document.createElement('ul');
        reviewList.id = 'a11y-review-list';

        reviewBlock.append(reviewHeading, reviewFilters, reviewList);

        section.append(
            heading, showFooter.label, intro, scanGroup, copyGroup, status,
            skuBlock,
            reviewBlock
        );
        document.body.appendChild(section);

        applyFooterVisibility();
        [2000, 5000, 10000, 20000].forEach(t => setTimeout(applyFooterVisibility, t));
    }

    function updateStatus(msg) {
        const el = document.getElementById('a11y-v3-status');
        if (el) el.textContent = msg;
    }

    function setButtonsDisabled(disabled) {
        ['a11y-scan-all-btn', 'a11y-scan-sku-btn', 'a11y-scan-rev-btn', 'a11y-rescan-all-btn'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) btn.disabled = disabled;
        });
        const stopBtn = document.getElementById('a11y-stop-btn');
        if (stopBtn) stopBtn.disabled = !disabled;
    }

    function normalizeImageUrl(src) {
        if (!src) return '';
        let clean = src.split('?')[0].trim();
        if (clean.startsWith('//')) clean = 'https:' + clean;
        clean = clean.replace(/_\d+x\d+q\d+\.(jpg|jpeg|png|webp)(_\.webp)?$/i, '');
        clean = clean.replace(/_\d+x\d+\.(jpg|jpeg|png|webp)(_\.webp)?$/i, '');
        clean = clean.replace(/_\.webp$/i, '');
        return clean;
    }

    function fetchImageBlobSmart(cleanUrl, rawUrl) {
        const tryFetch = (targetUrl) => {
            return new Promise((resolve, reject) => {
                if (!targetUrl) return reject(new Error('No URL'));
                if (typeof GM_xmlhttpRequest !== 'undefined') {
                    GM_xmlhttpRequest({
                        method: 'GET',
                        url: targetUrl,
                        responseType: 'blob',
                        onload: (res) => {
                            if (res.status >= 200 && res.status < 300 && res.response && res.response.size > 200) {
                                resolve(res.response);
                            } else {
                                reject(new Error(`HTTP ${res.status}`));
                            }
                        },
                        onerror: () => reject(new Error('Network error'))
                    });
                } else {
                    fetch(targetUrl).then(r => {
                        if (!r.ok) throw new Error(`HTTP ${r.status}`);
                        return r.blob();
                    }).then(resolve).catch(reject);
                }
            });
        };

        return tryFetch(cleanUrl).catch(() => {
            if (rawUrl && rawUrl !== cleanUrl) {
                return tryFetch(rawUrl);
            }
            throw new Error('HTTP 404');
        });
    }

    function extractBasicInfo() {
        const titleEl = document.querySelector('h1.pdp-mod-product-badge-title-v2, h1.pdp-mod-product-badge-title, .pdp-product-title h1, h1');
        productData.title = titleEl ? titleEl.innerText.trim() : document.title;
        productData.url = window.location.href;

        // 1. ตรวจจับป้ายกำกับพิเศษ (LazMall / Choice / LazGlobal) จากรูปไอคอนในส่วนหัวสินค้าและร้านค้า
        const badges = new Set();
        const badgeScope = document.querySelectorAll('#module_product_title_1 img, #module_seller_info img, .pdp-mod-product-badge');
        badgeScope.forEach(img => {
            const alt = (img.getAttribute('alt') || '').trim();
            const src = (img.getAttribute('src') || '').toLowerCase();
            if (/lazmall/i.test(alt) || src.includes('lazmall') || src.includes('o1cn01yxeyp41pm0tsbdfdc')) {
                badges.add('LazMall');
            }
            if (/choice/i.test(alt) || src.includes('choice')) {
                badges.add('Lazada Choice');
            }
            if (/lazglobal|overseas|ต่างประเทศ/i.test(alt)) {
                badges.add('LazGlobal (ส่งจากต่างประเทศ)');
            }
        });
        productData.badges = Array.from(badges);

        // 2. ดึงสถิติร้านค้า
        const sellerStats = [];
        const sellerBox = document.querySelector('#module_seller_info, .seller-container-v2, .seller-info-box');
        if (sellerBox) {
            const lines = sellerBox.innerText.split('\n').map(l => l.trim()).filter(l => l && l.length < 80);
            const skipWords = ['Chat', 'แชท', 'Visit Store', 'ไปที่ร้านค้า', 'Follow', 'ติดตาม', 'GO TO STORE'];
            lines.forEach(line => {
                if (!skipWords.some(w => line.toUpperCase() === w.toUpperCase() || line.includes(w)) && !sellerStats.includes(line)) {
                    sellerStats.push(line);
                }
            });
        }
        productData.sellerStats = sellerStats;

        // 3. ดึงข้อมูลการจัดส่งและค่าส่ง (Delivery & Shipping Fee)
        const deliveryLines = [];
        const deliveryBox = document.querySelector('#module_seller_delivery, [data-spm*="delivery"], [class*="delivery-option"]');
        if (deliveryBox) {
            const rawDel = deliveryBox.innerText.split('\n').map(l => l.trim()).filter(Boolean);
            const ignoreDel = ['CHANGE', 'เปลี่ยน', 'Delivery Options', 'ตัวเลือกการจัดส่ง'];
            rawDel.forEach(line => {
                if (!ignoreDel.some(w => line.toUpperCase() === w.toUpperCase()) && line.length < 100 && !deliveryLines.includes(line)) {
                    deliveryLines.push(line);
                }
            });
        }
        productData.deliveryInfo = deliveryLines;

        // 4. ดึงข้อมูลการรับประกันและนโยบายคืนสินค้า (Return & Warranty)
        const warrantyLines = [];
        const warrantyBox = document.querySelector('#module_seller_warranty, [data-spm*="warranty"], [class*="warranty"]');
        if (warrantyBox) {
            const rawWar = warrantyBox.innerText.split('\n').map(l => l.trim()).filter(Boolean);
            const ignoreWar = ['Return & Warranty', 'การคืนสินค้า และการรับประกัน'];
            rawWar.forEach(line => {
                if (!ignoreWar.some(w => line.toUpperCase() === w.toUpperCase()) && line.length < 100 && !warrantyLines.includes(line)) {
                    warrantyLines.push(line);
                }
            });
        }
        productData.warrantyInfo = warrantyLines;
    }

    function getCurrentPriceAndStock() {
        let price = '';
        const priceContainer = document.querySelector('[id*="module_product_price"], .pdp-v2-product-price, .pdp-product-price, [data-spm*="price"]');

        if (priceContainer) {
            const saleEl = priceContainer.querySelector('[class*="salePrice"], .pdp-price_type_normal, [class*="current-price"]');
            if (saleEl && saleEl.innerText.trim().match(/\d/)) {
                const txt = saleEl.innerText.trim();
                price = txt.includes('฿') ? txt : `฿${txt}`;
            }

            if (!price) {
                const candidates = Array.from(priceContainer.querySelectorAll('span, div')).filter(el => {
                    if (el.children.length > 0) return false;
                    const txt = el.innerText.trim();
                    if (!txt.match(/^฿?\s*[\d,]+(?:\.\d{1,2})?$/)) return false;
                    const style = window.getComputedStyle(el);
                    const cls = (el.className || '') + ' ' + (el.parentElement?.className || '');
                    if (style.textDecorationLine.includes('line-through') || cls.includes('origin') || cls.includes('deleted') || cls.includes('line-through')) {
                        return false;
                    }
                    return true;
                });

                candidates.sort((a, b) => {
                    const fsA = parseFloat(window.getComputedStyle(a).fontSize || '0');
                    const fsB = parseFloat(window.getComputedStyle(b).fontSize || '0');
                    return fsB - fsA;
                });

                if (candidates.length > 0) {
                    const txt = candidates[0].innerText.trim();
                    price = txt.includes('฿') ? txt : `฿${txt}`;
                }
            }
        }

        if (!price) price = 'ไม่ระบุราคา';

        const outOfStockBtn = document.querySelector('.add-to-cart-buy-now-btn-disabled, .pdp-button_theme_gray, [class*="disabled"][class*="buy"]');
        let stockStatus = 'พร้อมส่ง';
        if (outOfStockBtn && (outOfStockBtn.innerText.includes('หมด') || outOfStockBtn.innerText.includes('Out'))) {
            stockStatus = 'สินค้าหมด';
        }

        return { price, stockStatus };
    }

    function getCurrentMainImageRaw() {
        const mainImg = document.querySelector('.pdp-mod-common-image.gallery-preview-panel__image, .gallery-preview-panel img');
        if (!mainImg || !mainImg.src) return '';
        let src = mainImg.src.trim();
        if (src.startsWith('//')) src = 'https:' + src;
        return src;
    }

    async function scanAllSkus() {
        productData.skus = [];
        const skuContainers = document.querySelectorAll('#module_sku-select .sku-prop-content, .sku-selector-v2 .sku-prop-content, .sku-selector .sku-prop-content');

        if (!skuContainers || skuContainers.length === 0) {
            const { price, stockStatus } = getCurrentPriceAndStock();
            const rawMain = getCurrentMainImageRaw();
            productData.skus.push({
                index: 1,
                name: 'ตัวเลือกมาตรฐาน (ไม่มีตัวเลือกย่อย)',
                price: price,
                stock: stockStatus,
                imageUrl: normalizeImageUrl(rawMain),
                rawImageUrl: rawMain
            });
            renderSkus();
            if (!stopRequested) scanState.skusDone = true;
            return;
        }

        const primaryContainer = skuContainers[0];
        const optionNodes = Array.from(primaryContainer.children).filter(el => {
            return el.className && (el.className.includes('sku-variable') || el.querySelector('.sku-variable-img-name, img'));
        });

        const total = optionNodes.length;
        if (total === 0) return;

        for (let i = 0; i < total; i++) {
            if (stopRequested) break;

            const node = optionNodes[i];
            const pct = Math.round(((i + 1) / total) * 100);
            updateStatus(`${pct}%`);

            const nameSpan = node.querySelector('.sku-variable-img-name');
            let optName = nameSpan ? (nameSpan.getAttribute('title') || nameSpan.innerText.trim()) : '';
            if (!optName) {
                optName = node.getAttribute('title') || node.innerText.trim();
            }
            if (!optName) {
                const img = node.querySelector('img');
                optName = img ? (img.getAttribute('alt') || img.getAttribute('title') || `ตัวเลือกที่ ${i + 1}`) : `ตัวเลือกที่ ${i + 1}`;
            }

            const isDisabled = node.className.includes('disabled') || node.getAttribute('aria-disabled') === 'true';

            if (!isDisabled) {
                node.click();
                await new Promise(r => setTimeout(r, 450));
            }

            const { price, stockStatus } = getCurrentPriceAndStock();
            
            let rawImg = !isDisabled ? getCurrentMainImageRaw() : '';
            if (!rawImg || rawImg.includes('data:image')) {
                const thumbImg = node.querySelector('img');
                if (thumbImg && thumbImg.src) {
                    rawImg = thumbImg.src.trim();
                    if (rawImg.startsWith('//')) rawImg = 'https:' + rawImg;
                }
            }

            const cleanImg = normalizeImageUrl(rawImg);

            productData.skus.push({
                index: i + 1,
                name: optName.replace(/\s+/g, ' ').trim(),
                price: isDisabled ? '-' : price,
                stock: isDisabled ? 'สินค้าหมด' : stockStatus,
                imageUrl: cleanImg,
                rawImageUrl: rawImg
            });
        }

        renderSkus();
        if (!stopRequested && productData.skus.length > 0) {
            scanState.skusDone = true;
        }
    }

    function extractDescription() {
        const descBox = document.querySelector('#module_product_detail .pdp-product-desc, .html-content.detail-content');
        if (descBox) {
            const raw = descBox.innerText.split('\n').map(l => l.trim()).filter(Boolean);
            productData.description = raw.join(' | ').slice(0, 1500);
        } else {
            productData.description = '(ไม่มีรายละเอียดสินค้าที่เป็นข้อความ)';
        }
    }

    function updateReviewSkuDropdown() {
        const skuSelect = document.getElementById('a11y-sku-filter');
        if (!skuSelect) return;

        const currentVal = skuSelect.value;
        const uniqueSkus = new Set();

        productData.reviews.forEach(rev => {
            if (rev.skuValue) {
                uniqueSkus.add(rev.skuValue);
            }
        });

        skuSelect.innerHTML = '';
        const allOpt = document.createElement('option');
        allOpt.value = 'all';
        allOpt.textContent = 'ทั้งหมด';
        skuSelect.appendChild(allOpt);

        Array.from(uniqueSkus).sort().forEach(skuVal => {
            const opt = document.createElement('option');
            opt.value = skuVal;
            opt.textContent = skuVal;
            skuSelect.appendChild(opt);
        });

        if (Array.from(uniqueSkus).includes(currentVal)) {
            skuSelect.value = currentVal;
        } else {
            skuSelect.value = 'all';
        }
    }

    function scrapeVisibleReviews() {
        const mainBox = document.querySelector('#module_product_review');
        if (!mainBox) return 0;

        const items = mainBox.querySelectorAll('.item');
        let added = 0;

        items.forEach((item) => {
            const reviewer = item.querySelector('.reviewer')?.innerText.trim() || '';
            const time = item.querySelector('.time')?.innerText.trim() || '';

            let stars = 0;
            const starItems = item.querySelectorAll('.i-rate-star-item path');
            starItems.forEach(path => {
                const fill = path.style.fill || path.getAttribute('fill') || '';
                if (fill && !fill.includes('230, 232, 234') && !fill.toLowerCase().includes('#e6e8ea')) {
                    stars++;
                }
            });
            if (stars === 0) stars = 5;

            let cleanReview = '';
            let skuFull = '';
            let skuValue = '';
            let cleanReply = '';

            const contentEl = item.querySelector('.item-content-main-content-reviews-item, .item-content .content');
            if (contentEl) {
                cleanReview = contentEl.innerText.replace(/\s+/g, ' ').trim();
            }

            const skuEl = item.querySelector('.skuInfo, .item-content-main-content-sku');
            if (skuEl) {
                skuFull = skuEl.innerText.replace(/\s+/g, ' ').trim();
            }

            const replyEl = item.querySelector('.seller-reply-wrapper, .item-reply');
            if (replyEl) {
                const replyClone = replyEl.cloneNode(true);
                replyClone.querySelectorAll('.seller-reply-title, .time').forEach(el => el.remove());
                cleanReply = replyClone.innerText.replace(/^Seller Response\s*/i, '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, '').replace(/\s+/g, ' ').trim();
            }

            if (!cleanReview && !skuFull) {
                const clone = item.cloneNode(true);
                clone.querySelector('.item-top')?.remove();
                clone.querySelector('.item-middle')?.remove();
                clone.querySelector('.item-content-bottom, .bottom')?.remove();

                let rawText = clone.innerText || '';
                rawText = rawText.replace(/Helpful\(\d+\)/gi, '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, '');

                const parts = rawText.split(/Seller Response/i);
                let userPart = parts[0] || '';
                if (parts.length > 1 && !cleanReply) {
                    cleanReply = parts.slice(1).join(' ').replace(/\s+/g, ' ').trim();
                }

                const lines = userPart.split('\n').map(l => l.trim()).filter(Boolean);
                const reviewLines = [];

                lines.forEach(line => {
                    const skuMatch = line.match(/^((?:สี|โทนสี|Color\s*Family|Size|ขนาด|ตัวเลือก)\s*:\s*)(.+)$/i);
                    if (!skuFull && skuMatch) {
                        let candidate = skuMatch[2].trim();
                        skuFull = line;
                        skuValue = candidate;
                    } else {
                        reviewLines.push(line);
                    }
                });

                cleanReview = reviewLines.join(' ').replace(/\s+/g, ' ').trim();
            } else if (skuFull) {
                const m = skuFull.match(/^(?:สี|โทนสี|Color\s*Family|Size|ขนาด|ตัวเลือก)\s*:\s*(.+)$/i);
                skuValue = m ? m[1].trim() : skuFull;
            }

            if (skuEl && contentEl && skuFull.includes(cleanReview) && cleanReview.length > 0) {
                skuFull = skuFull.replace(cleanReview, '').trim();
                const m = skuFull.match(/^(?:สี|โทนสี|Color\s*Family|Size|ขนาด|ตัวเลือก)\s*:\s*(.+)$/i);
                skuValue = m ? m[1].trim() : skuFull;
            }

            cleanReview = cleanReview.replace(/^\+\d+$/, '').trim();

            const hasText = cleanReview.length > 0;
            const displayReview = hasText ? cleanReview : '(ไม่มีข้อความรีวิว)';
            const displayReply = cleanReply ? ` | shop reply: ${cleanReply}` : '';
            const finalContent = `${displayReview}${displayReply}`;

            const uniqueKey = `${reviewer}|${time}|${skuFull}|${cleanReview}|${stars}`;
            if (!productData.reviews.has(uniqueKey)) {
                productData.reviews.set(uniqueKey, {
                    rating: stars,
                    skuFull: skuFull,
                    skuValue: skuValue,
                    hasText: hasText,
                    content: finalContent
                });
                added++;
            }
        });

        if (added > 0) {
            updateReviewSkuDropdown();
        }

        return added;
    }

    function getTotalPages(mainBox) {
        if (!mainBox) return 1;
        const pageItems = mainBox.querySelectorAll('.iweb-pagination-item');
        let maxPage = 1;
        pageItems.forEach(el => {
            const num = parseInt(el.innerText.trim(), 10);
            if (!isNaN(num) && num > maxPage) {
                maxPage = num;
            }
        });
        return maxPage;
    }

    async function scanAllReviews() {
        productData.reviews.clear();
        updateStatus('0%');

        for (let i = 1; i <= 5; i++) {
            window.scrollTo(0, (document.body.scrollHeight / 5) * i);
            await new Promise(r => setTimeout(r, 600));
            if (document.querySelector('#module_product_review .item')) break;
        }

        const mainBox = document.querySelector('#module_product_review');
        if (!mainBox) return;

        mainBox.scrollIntoView({ behavior: 'instant' });
        await new Promise(r => setTimeout(r, 1200));

        const firstPageBtn = mainBox.querySelector('.iweb-pagination-item-1');
        if (firstPageBtn && !firstPageBtn.classList.contains('iweb-pagination-item-active')) {
            firstPageBtn.click();
            await new Promise(r => setTimeout(r, 1000));
        }

        let pageCount = 1;
        const maxPagesLimit = 100;

        while (pageCount <= maxPagesLimit && !stopRequested) {
            scrapeVisibleReviews();
            renderReviews();

            const totalPages = getTotalPages(mainBox);
            const percent = Math.min(99, Math.round((pageCount / Math.max(pageCount, totalPages)) * 100));
            updateStatus(`${percent}%`);

            const nextLi = mainBox.querySelector('li.iweb-pagination-next');
            const nextBtn = nextLi?.querySelector('button');

            if (!nextLi || nextLi.classList.contains('iweb-pagination-disabled') || !nextBtn || nextBtn.disabled) {
                break;
            }

            const firstItemBefore = mainBox.querySelector('.item')?.innerText || '';

            nextBtn.click();
            pageCount++;

            for (let wait = 0; wait < 10; wait++) {
                await new Promise(r => setTimeout(r, 300));
                const firstItemAfter = mainBox.querySelector('.item')?.innerText || '';
                if (firstItemAfter && firstItemAfter !== firstItemBefore) {
                    break;
                }
            }

            await new Promise(r => setTimeout(r, 800));
        }

        if (!stopRequested && productData.reviews.size > 0) {
            scanState.reviewsDone = true;
        }
    }

    function renderSkus() {
        const listEl = document.getElementById('a11y-sku-list');
        if (!listEl) return;
        listEl.innerHTML = '';

        const skuHeadingEl = document.getElementById('a11y-sku-heading');
        if (skuHeadingEl) {
            skuHeadingEl.textContent = productData.skus.length > 0
                ? `รายการตัวเลือกสินค้าและรูปภาพ (${productData.skus.length} รายการ เรียงตามหน้าเว็บ)`
                : 'รายการตัวเลือกสินค้าและรูปภาพ (เรียงตามหน้าเว็บ)';
        }
        updateSectionVisibility();

        if (productData.skus.length === 0) {
            listEl.innerHTML = '<li>ยังไม่มีข้อมูลตัวเลือกสินค้า</li>';
            return;
        }

        const imageGroups = new Map();
        productData.skus.forEach(sku => {
            if (!sku.imageUrl) return;
            if (!imageGroups.has(sku.imageUrl)) {
                imageGroups.set(sku.imageUrl, []);
            }
            imageGroups.get(sku.imageUrl).push(sku.index);
        });

        productData.skus.forEach(sku => {
            const li = document.createElement('li');
            li.style.marginBottom = '14px';

            const sharedIndices = sku.imageUrl ? (imageGroups.get(sku.imageUrl) || []) : [];
            const isFirstOfImage = sharedIndices[0] === sku.index;
            const sharedNote = sharedIndices.length > 1
                ? ` [ใช้รูปเดียวกับลำดับที่: ${sharedIndices.join(', ')}]`
                : '';

            const infoSpan = document.createElement('span');
            infoSpan.textContent = `${sku.index}. ${sku.name} | ราคา: ${sku.price} | สถานะ: ${sku.stock}${sharedNote} `;
            li.appendChild(infoSpan);

            if (sku.imageUrl && isFirstOfImage) {
                const copyImgBtn = document.createElement('button');
                copyImgBtn.type = 'button';
                copyImgBtn.textContent = `Copy Image (${sku.name})`;
                copyImgBtn.style.cssText = 'margin-left: 8px; padding: 4px 10px; cursor: pointer;';
                copyImgBtn.addEventListener('click', () => copyImageToClipboard(sku.imageUrl, sku.rawImageUrl, sku.name));

                const dlImgBtn = document.createElement('button');
                dlImgBtn.type = 'button';
                dlImgBtn.textContent = `Download (${sku.name})`;
                dlImgBtn.style.cssText = 'margin-left: 6px; padding: 4px 10px; cursor: pointer;';
                const safeName = sku.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
                const fileName = `${String(sku.index).padStart(2, '0')}_${safeName}.jpg`;
                dlImgBtn.addEventListener('click', () => downloadImageFile(sku.imageUrl, sku.rawImageUrl, fileName));

                li.append(copyImgBtn, dlImgBtn);
            }

            listEl.appendChild(li);
        });
    }

    async function copyImageToClipboard(cleanUrl, rawUrl, label) {
        updateStatus(`กำลังคัดลอกรูปภาพของ ${label}...`);
        try {
            const blob = await fetchImageBlobSmart(cleanUrl, rawUrl);
            const imgBitmap = await createImageBitmap(blob);
            const canvas = document.createElement('canvas');
            canvas.width = imgBitmap.width;
            canvas.height = imgBitmap.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(imgBitmap, 0, 0);

            canvas.toBlob(async (pngBlob) => {
                try {
                    await navigator.clipboard.write([
                        new ClipboardItem({ 'image/png': pngBlob })
                    ]);
                    updateStatus(`คัดลอกรูปภาพ "${label}" ลง Clipboard เรียบร้อย`);
                } catch (clipErr) {
                    updateStatus(`เบราว์เซอร์บล็อกการเขียน Clipboard: ${clipErr.message}`);
                }
            }, 'image/png');
        } catch (err) {
            updateStatus(`ไม่สามารถคัดลอกรูปได้ (${err.message})`);
        }
    }

    async function downloadImageFile(cleanUrl, rawUrl, filename) {
        updateStatus(`กำลังดาวน์โหลด ${filename}...`);
        try {
            const blob = await fetchImageBlobSmart(cleanUrl, rawUrl);
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(blobUrl);
            updateStatus(`ดาวน์โหลด ${filename} เรียบร้อย`);
        } catch (err) {
            updateStatus(`ไม่สามารถดาวน์โหลดรูปได้ (${err.message})`);
        }
    }

    function getFilteredReviews() {
        const starVal = document.getElementById('a11y-star-filter')?.value || 'all';
        const skuVal = document.getElementById('a11y-sku-filter')?.value || 'all';
        const hideEmpty = document.getElementById('a11y-hide-empty')?.checked ?? false;

        const arr = [];
        productData.reviews.forEach(rev => {
            if (starVal !== 'all' && String(rev.rating) !== starVal) return;
            if (skuVal !== 'all' && rev.skuValue !== skuVal) return;
            if (hideEmpty && !rev.hasText) return;
            arr.push(rev);
        });
        return arr;
    }

    function formatReviewLine(rev) {
        const starVal = document.getElementById('a11y-star-filter')?.value || 'all';
        const skuVal = document.getElementById('a11y-sku-filter')?.value || 'all';

        const parts = [];
        if (starVal === 'all') parts.push(`[${rev.rating} ดาว]`);
        if (skuVal === 'all' && rev.skuFull) parts.push(rev.skuFull);
        parts.push(rev.content);
        return parts.join(' | ');
    }

    function renderReviews() {
        const listEl = document.getElementById('a11y-review-list');
        if (!listEl) return;
        listEl.innerHTML = '';

        const filtered = getFilteredReviews();
        const reviewHeadingEl = document.getElementById('a11y-review-heading');
        if (reviewHeadingEl) {
            reviewHeadingEl.textContent = productData.reviews.size > 0
                ? `รายการรีวิวสินค้า (แสดง ${filtered.length} จากทั้งหมด ${productData.reviews.size} รีวิว)`
                : 'รายการรีวิวสินค้า';
        }
        updateSectionVisibility();

        if (filtered.length === 0) {
            const li = document.createElement('li');
            li.textContent = 'ไม่พบรีวิวตามเงื่อนไขที่เลือก';
            listEl.appendChild(li);
            return;
        }

        filtered.forEach(rev => {
            const li = document.createElement('li');
            li.style.marginBottom = '12px';
            li.textContent = formatReviewLine(rev);
            listEl.appendChild(li);
        });
    }

    function copyFilteredReviewsOnly() {
        const filtered = getFilteredReviews();
        if (filtered.length === 0) {
            updateStatus('ไม่มีรายการให้คัดลอก');
            return;
        }
        const lines = filtered.map(rev => formatReviewLine(rev));
        navigator.clipboard.writeText(lines.join('\n')).then(() => {
            updateStatus(`คัดลอกแล้ว ${filtered.length} รายการ`);
        });
    }

    function copyFullReportForAI() {
        // อัปเดตข้อมูลพื้นฐานอีกรอบก่อนสร้างรายงานเผื่อมีการโหลดเพิ่มทีหลัง
        extractBasicInfo();

        const lines = [];
        lines.push(`# รายงานข้อมูลสินค้า Lazada`);
        const badgePrefix = productData.badges.length > 0 ? `[${productData.badges.join(' / ')}] ` : '';
        lines.push(`**ชื่อสินค้า:** ${badgePrefix}${productData.title || document.title}`);
        lines.push(`**ลิงก์:** ${productData.url}\n`);

        lines.push(`## 1. สถิติร้านค้าและบริการ`);
        if (productData.badges.length > 0) {
            lines.push(`**ป้ายรับรอง:** ${productData.badges.join(', ')}`);
        }
        if (productData.sellerStats.length > 0) {
            lines.push(`**สถิติร้าน:** ${productData.sellerStats.join(' | ')}`);
        }
        if (productData.deliveryInfo.length > 0) {
            lines.push(`**การจัดส่งและค่าส่ง:** ${productData.deliveryInfo.join(' | ')}`);
        }
        if (productData.warrantyInfo.length > 0) {
            lines.push(`**การคืนสินค้าและรับประกัน:** ${productData.warrantyInfo.join(' | ')}`);
        }
        if (productData.sellerStats.length === 0 && productData.deliveryInfo.length === 0 && productData.warrantyInfo.length === 0) {
            lines.push('(ไม่พบข้อมูลสถิติร้านค้าและบริการ)');
        }
        lines.push('');

        lines.push(`## 2. ตัวเลือกสินค้าและราคา (เรียงตามหน้าเว็บทั้งหมด ${productData.skus.length} รายการ)`);
        if (productData.skus.length > 0) {
            productData.skus.forEach(s => {
                lines.push(`${s.index}. ${s.name} | ราคา: ${s.price} | สถานะ: ${s.stock}`);
            });
        } else {
            lines.push('(ยังไม่ได้สแกนตัวเลือกสินค้า)');
        }
        lines.push('');

        lines.push(`## 3. รายละเอียดสินค้าแบบข้อความ`);
        lines.push(productData.description || '(ไม่มีข้อมูล)');
        lines.push('');

        const textReviews = Array.from(productData.reviews.values()).filter(r => r.hasText);
        textReviews.sort((a, b) => a.rating - b.rating);

        lines.push(`## 4. รีวิวจากผู้ซื้อที่มีข้อความ (${textReviews.length} รายการ จากทั้งหมด ${productData.reviews.size} รีวิว)`);
        textReviews.forEach(rev => {
            const parts = [`[${rev.rating} ดาว]`];
            if (rev.skuFull) parts.push(rev.skuFull);
            parts.push(rev.content);
            lines.push(parts.join(' | '));
        });

        navigator.clipboard.writeText(lines.join('\n')).then(() => {
            updateStatus('คัดลอก Full Report สำหรับส่งให้ AI เรียบร้อย');
        });
    }

    function copyDebugHTML() {
        const priceBlock = document.querySelector('[id*="module_product_price"], [class*="product-price"], [data-spm*="price"]');
        const debugSections = [
            { name: 'TITLE', el: document.querySelector('#module_product_title_1, .pdp-product-title') },
            { name: 'PRICE', el: priceBlock },
            { name: 'SKU_SELECT', el: document.querySelector('#module_sku-select, .sku-selector-v2') },
            { name: 'SELLER_INFO', el: document.querySelector('#module_seller_info, .seller-container-v2') },
            { name: 'DELIVERY_INFO', el: document.querySelector('#module_seller_delivery, [data-spm*="delivery"]') },
            { name: 'WARRANTY_INFO', el: document.querySelector('#module_seller_warranty, [data-spm*="warranty"]') },
            { name: 'REVIEW_SAMPLE', el: document.querySelector('#module_product_review .item') }
        ];

        const out = [`=== LAZADA DOM DEBUG (${new Date().toISOString()}) ===`, `URL: ${window.location.href}\n`];
        debugSections.forEach(sec => {
            out.push(`--- ${sec.name} ---`);
            if (sec.el) {
                out.push(sec.el.outerHTML.slice(0, 3500));
            } else {
                out.push('NOT FOUND');
            }
            out.push('');
        });

        const footerTargets = findFooterTargets();
        out.push(`--- FOOTER_TARGETS (${footerTargets.length}) ---`);
        footerTargets.forEach(el => out.push(el.outerHTML.slice(0, 3500)));
        out.push('');
        out.push('--- H3_LIST ---');
        Array.from(document.querySelectorAll('h3')).filter(h => !h.closest('#a11y-v3-section')).forEach(h => {
            const par = h.parentElement;
            out.push(`${h.outerHTML.slice(0, 200)} <- parent: ${par ? par.tagName + '.' + par.className : ''}`);
        });
        out.push('');

        navigator.clipboard.writeText(out.join('\n')).then(() => {
            updateStatus('คัดลอก Debug HTML เรียบร้อย');
        });
    }

    async function runScanMode(mode, forceRescan) {
        if (isScanning) return;
        isScanning = true;
        stopRequested = false;
        setButtonsDisabled(true);

        if (forceRescan) {
            scanState.skusDone = false;
            scanState.reviewsDone = false;
            productData.skus = [];
            productData.reviews.clear();
            renderSkus();
            updateReviewSkuDropdown();
            renderReviews();
        }

        if (!productData.title || forceRescan) {
            window.scrollTo(0, 0);
            await new Promise(r => setTimeout(r, 300));
            extractBasicInfo();
        }

        if (mode === 'all' || mode === 'sku') {
            if (scanState.skusDone && productData.skus.length > 0 && !forceRescan) {
                updateStatus('ข้ามการสแกนตัวเลือกสินค้า (มีข้อมูลครบแล้ว)');
                await new Promise(r => setTimeout(r, 300));
            } else {
                window.scrollTo(0, 0);
                await new Promise(r => setTimeout(r, 300));
                await scanAllSkus();
            }
        }

        if (!stopRequested && (mode === 'all' || mode === 'reviews')) {
            if (!productData.description || productData.description === '(ไม่มีรายละเอียดสินค้าที่เป็นข้อความ)') {
                for (let i = 1; i <= 4; i++) {
                    window.scrollTo(0, (document.body.scrollHeight / 5) * i);
                    await new Promise(r => setTimeout(r, 400));
                    if (document.querySelector('#module_product_detail .pdp-product-desc')) break;
                }
                extractDescription();
            }
        }

        if (!stopRequested && (mode === 'all' || mode === 'reviews')) {
            if (scanState.reviewsDone && productData.reviews.size > 0 && !forceRescan) {
                updateStatus('ข้ามการสแกนรีวิว (มีข้อมูลรีวิวครบแล้ว)');
                await new Promise(r => setTimeout(r, 300));
            } else {
                await scanAllReviews();
            }
        }

        isScanning = false;
        setButtonsDisabled(false);
        applyFooterVisibility();

        updateStatus(stopRequested ? 'หยุดการทำงาน' : '100%');
        document.getElementById('a11y-v3-heading').focus();
    }

    if (document.readyState === 'complete') {
        setTimeout(createUI, 1000);
    } else {
        window.addEventListener('load', () => setTimeout(createUI, 1000));
    }
})();
