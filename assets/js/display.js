/**
 * Display TV Controller - Masjid Teraskota
 * 
 * Pixel-Perfect TV Interface Controller matching Islamic Modern Aesthetic
 * Features:
 * - Real-time digital clock (Split Hours:Minutes and Seconds) in Asia/Jakarta (WIB)
 * - Masehi Date & Hijri Calendar with adjustment offset
 * - 7 Horizontal Prayer Times (Imsak, Subuh, Terbit, Dzuhur, Ashar, Maghrib, Isya)
 * - Next Prayer highlight with dynamic countdown (-HH:MM:SS) inside the active card
 * - Split 2-column Slide Showcase (Greeting / Kajian / Agenda + Dua / QRIS card)
 * - Full Background Media Engine: Video (MP4/WebM), Image (JPG/PNG/WebP/GIF/SVG/Base64), Gradient
 * - Ticker / Running Text
 * - Firestore Realtime Sync + LocalStorage Cross-Tab Sync for Admin updates
 */

(function () {
    'use strict';

    // ── Application State ──
    const state = {
        clockInterval: null,
        slideInterval: null,
        prayerInterval: null,
        currentSlideIndex: 0,
        slides: [],
        prayerTimes: null,
        settings: null,
        slideDuration: 15000, // 15 detik (tenang & nyaman dibaca)
        isInitialized: false,
        prayerKeys: ['imsak', 'subuh', 'terbit', 'dzuhur', 'ashar', 'maghrib', 'isya']
    };

    // ── DOM Element Cache ──
    const DOM = {};

    function cacheDOMReferences() {
        // Clock & Date
        DOM.clockHm = document.getElementById('clock-hours-mins');
        DOM.clockS = document.getElementById('clock-seconds');
        DOM.dateMasehi = document.getElementById('date-masehi');
        DOM.dateHijri = document.getElementById('date-hijri');

        // Mosque Info
        DOM.mosqueName = document.getElementById('mosque-name');
        DOM.mosqueAddress = document.getElementById('address-text');
        DOM.mosqueLogo = document.getElementById('mosque-logo');
        if (DOM.mosqueLogo) {
            processLogoTransparency(DOM.mosqueLogo);
        }

        // Slide Showcase
        DOM.slideContainer = document.getElementById('slide-container');
        DOM.slideContent = document.getElementById('slide-content');
        DOM.slideIndicators = document.getElementById('slide-indicators');

        // Footer Ticker
        DOM.runningText = document.getElementById('running-text');
        DOM.runningTextTrack = document.getElementById('running-text-track');
        DOM.runningTextClone = document.getElementById('running-text-clone');

        // Background Layer
        DOM.bgVideo = document.getElementById('bg-video');
        DOM.bgImage = document.getElementById('bg-image');
        DOM.bgOverlay = document.getElementById('bg-overlay');

        // Status & Fallback
        DOM.connectionStatus = document.getElementById('connection-status');
        DOM.connectionText = document.querySelector('.connection-text');
        DOM.fallbackScreen = document.getElementById('fallback-screen');
    }

    // ── Initialization Lifecycle ──
    function loadInstantLocalData() {
        let hasCustomBg = false;
        // 1. Instant background from localStorage
        try {
            const savedBg = localStorage.getItem('masjid_bg_settings');
            if (savedBg) {
                applyBackgroundSettings(JSON.parse(savedBg));
                hasCustomBg = true;
            } else {
                const demoStore = localStorage.getItem('masjid_demo_store');
                if (demoStore) {
                    const parsed = JSON.parse(demoStore);
                    if (parsed && parsed.settings && parsed.settings.background && (parsed.settings.background.url || parsed.settings.background.type !== 'default')) {
                        applyBackgroundSettings(parsed.settings.background);
                        hasCustomBg = true;
                    }
                }
            }
        } catch (e) { }

        if (!hasCustomBg) {
            applyBackgroundSettings({ type: 'default' });
        }

        // 2. Instant Mosque settings from demoStore or localStorage
        try {
            const demoStore = localStorage.getItem('masjid_demo_store');
            if (demoStore) {
                const parsed = JSON.parse(demoStore);
                if (parsed && parsed.settings) {
                    if (parsed.settings.mosque) {
                        state.settings = parsed.settings.mosque;
                        applyMosqueSettings(parsed.settings.mosque);
                    }
                    if (parsed.settings.prayerConfig) {
                        PrayerTimesService.setConfig(parsed.settings.prayerConfig);
                        if (parsed.settings.prayerConfig.timezoneLabel) {
                            state.settings = { ...(state.settings || {}), timezoneLabel: parsed.settings.prayerConfig.timezoneLabel };
                        }
                    }
                }
            }
        } catch (e) { }

        // 3. Instant Timezone label
        updateTimezoneLabel();
    }

    async function init() {
        console.info('[Display] Initializing TV display system...');
        cacheDOMReferences();
        hideConnectionStatus();

        // 1. Start Clock & Calendar Immediately
        startClock();
        updateDates();

        // 2. Load Local Data INSTANTLY (0 ms latency, no waiting for database)
        loadInstantLocalData();

        // 2b. Initialize Footer Running Text Seamless Loop
        if (DOM.runningText) {
            const initialText = DOM.runningText.textContent.trim();
            if (initialText) {
                DOM.runningText._currentRawText = initialText;
                updateRunningTextContent(initialText);
            }
        }

        // 3. Load Prayer Times Immediately (from cache/defaults)
        loadPrayerTimes();

        // 4. Load Slide Content Immediately (from cache/defaults)
        loadSlides();

        // 5. Start Timers
        startPrayerCountdown();
        startSlideShow();

        // 6. Cross-tab & Realtime Sync
        subscribeToUpdates();

        // 7. Hijri background update listener
        window.addEventListener('masjid-hijri-updated', (evt) => {
            if (evt.detail && evt.detail.formatted && DOM.dateHijri) {
                DOM.dateHijri.textContent = evt.detail.formatted;
            }
        });

        // 8. Refresh dates every 60 seconds
        setInterval(() => { updateDates(); }, 60000);

        // 9. Schedule Daily Refresh at Midnight
        scheduleMidnightRefresh();

        // 10. Page Visibility Handling
        document.addEventListener('visibilitychange', handleVisibilityChange);

        state.isInitialized = true;
        console.info('[Display] TV display system initialized instantly.');

        // 11. Connect to Firestore in background (Non-blocking)
        FirestoreService.init().then((firestoreReady) => {
            if (firestoreReady) {
                console.info('[Display] Firestore ready, syncing latest cloud data...');
                loadSettings();
                loadPrayerTimes();
                loadSlides();
                attachFirestoreRealtimeListeners();
            }
        }).catch(err => console.warn('[Display] Firestore init notice:', err));
    }

    // ── 1. Digital Clock (Split Hours:Minutes & Seconds) ──
    function startClock() {
        if (state.clockInterval) clearInterval(state.clockInterval);

        function tick() {
            const now = new Date();
            const tz = (state.settings && state.settings.timezone) || 'Asia/Jakarta';
            // Formatter for configured timezone
            const options = { timeZone: tz, hour12: false };
            const timeStr = now.toLocaleTimeString('id-ID', {
                ...options,
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
            }).replace(/\./g, ':');

            const parts = timeStr.split(':');
            const hm = `${parts[0] || '00'}:${parts[1] || '00'}`;
            const s = `:${parts[2] || '00'}`;

            if (DOM.clockHm) DOM.clockHm.textContent = hm;
            if (DOM.clockS) DOM.clockS.textContent = s;
        }

        tick();
        state.clockInterval = setInterval(tick, 1000);
    }

    // ── 2. Dates (Masehi & Hijriah) ──
    async function updateDates() {
        const tz = (state.settings && state.settings.timezone) || 'Asia/Jakarta';

        if (DOM.dateMasehi) {
            // Use timezone-aware date
            try {
                const now = new Date();
                const formatter = new Intl.DateTimeFormat('id-ID', {
                    timeZone: tz,
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric'
                });
                DOM.dateMasehi.textContent = formatter.format(now);
            } catch (e) {
                DOM.dateMasehi.textContent = HijriDateService.getMasehiDate();
            }
        }

        if (DOM.dateHijri) {
            try {
                try {
                    const cached = localStorage.getItem('masjid_hijri_cache');
                    if (cached && (cached.includes('Juni') || cached.includes('November') || cached.includes('2026 H'))) {
                        localStorage.removeItem('masjid_hijri_cache');
                    }
                } catch (ce) { }

                const hijri = await HijriDateService.getHijriDate();
                if (hijri && hijri.formatted) {
                    DOM.dateHijri.textContent = hijri.formatted;
                }
            } catch (err) {
                console.warn('[Display] Hijri date fetch error:', err);
                const offline = HijriDateService.calculateHijriOffline();
                if (offline && offline.formatted) {
                    DOM.dateHijri.textContent = offline.formatted;
                }
            }
        }

        // Update timezone label
        updateTimezoneLabel();
    }

    function updateTimezoneLabel() {
        const storedTz = localStorage.getItem('masjid_tz_label');
        const tzLabel = (state.settings && state.settings.timezoneLabel) || storedTz || 'WIB (JAKARTA)';
        const tzEl = document.querySelector('.clock-tz span');
        if (tzEl) {
            tzEl.textContent = tzLabel;
        }
    }

    // ── 3. Settings & Background Engine ──
    async function loadSettings() {
        try {
            // Mosque Identity
            const mosqueSettings = await FirestoreService.getDocument('settings', 'mosque');
            if (mosqueSettings) {
                state.settings = mosqueSettings;
                applyMosqueSettings(mosqueSettings);
            }

            // Background Settings (Hanya perbarui jika ada data kustom yang valid dari cloud)
            const bgSettings = await FirestoreService.getDocument('settings', 'background');
            if (bgSettings && (bgSettings.url || bgSettings.type !== 'default')) {
                applyBackgroundSettings(bgSettings);
            } else if (mosqueSettings && mosqueSettings.background) {
                applyBackgroundSettings(mosqueSettings.background);
            }

            // Hijri Adjustment
            if (mosqueSettings && mosqueSettings.hijriAdjustment !== undefined) {
                HijriDateService.setAdjustment(mosqueSettings.hijriAdjustment);
                updateDates();
            }

            // Prayer Location Config
            const prayerConfig = await FirestoreService.getDocument('settings', 'prayerConfig');
            if (prayerConfig) {
                PrayerTimesService.setConfig(prayerConfig);
                if (prayerConfig.timezoneLabel || prayerConfig.timezone) {
                    const currentTz = (state.settings && state.settings.timezone) || 'Asia/Jakarta';
                    const currentTzLabel = (state.settings && state.settings.timezoneLabel) || 'WIB (TANGERANG SELATAN)';
                    state.settings = {
                        ...(state.settings || {}),
                        timezone: prayerConfig.timezone || currentTz,
                        timezoneLabel: prayerConfig.timezoneLabel || currentTzLabel
                    };
                    updateTimezoneLabel();
                }
            }
        } catch (error) {
            console.warn('[Display] Settings load error:', error);
        }
    }


    // Helper: Hapus background hitam otomatis dari gambar logo (terutama jika berupa JPEG / screenshot berlatar hitam)
    function processLogoTransparency(imgEl) {
        if (!imgEl) return;
        function process() {
            try {
                if (!imgEl.naturalWidth || !imgEl.naturalHeight) return;
                const w = imgEl.naturalWidth;
                const h = imgEl.naturalHeight;
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(imgEl, 0, 0);
                const imgData = ctx.getImageData(0, 0, w, h);
                const data = imgData.data;

                // Cek 4 sudut gambar: jika dominan hitam (#000000), jadikan transparan
                const corners = [0, (w - 1) * 4, ((h - 1) * w) * 4, (((h - 1) * w) + (w - 1)) * 4];
                let blackCornerCount = 0;
                for (let i = 0; i < corners.length; i++) {
                    const idx = corners[i];
                    const r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];
                    if (a > 150 && r < 40 && g < 40 && b < 40) blackCornerCount++;
                }

                if (blackCornerCount >= 2) {
                    for (let i = 0; i < data.length; i += 4) {
                        const r = data[i], g = data[i + 1], b = data[i + 2];
                        if (r < 35 && g < 35 && b < 35) {
                            data[i + 3] = 0; // transparan total
                        } else if (r < 60 && g < 60 && b < 60) {
                            const maxVal = Math.max(r, g, b);
                            data[i + 3] = Math.round((maxVal / 60) * 255); // anti-aliasing halus
                        }
                    }
                    ctx.putImageData(imgData, 0, 0);
                    imgEl.src = canvas.toDataURL('image/png');
                }
            } catch (e) {
                // Cross-origin atau browser sandbox limitation
            }
        }
        if (imgEl.complete && imgEl.naturalWidth) {
            process();
        } else {
            imgEl.onload = process;
        }
    }

    function applyMosqueSettings(settings) {
        if (!settings) return;

        // Save settings to state for timezone usage
        state.settings = { ...state.settings, ...settings };

        if (settings.name && DOM.mosqueName) {
            DOM.mosqueName.textContent = settings.name;
            document.title = `Display TV - ${settings.name}`;
        }

        if (settings.address && DOM.mosqueAddress) {
            DOM.mosqueAddress.textContent = settings.address;
        }

        if (settings.logoUrl && DOM.mosqueLogo) {
            DOM.mosqueLogo.src = settings.logoUrl;
            DOM.mosqueLogo.style.display = '';
            processLogoTransparency(DOM.mosqueLogo);
        }

        if (settings.runningText && DOM.runningText) {
            const raw = settings.runningText.trim();
            // Hanya update jika teks benar-benar berbeda agar animasi tidak tersentak
            if (DOM.runningText._currentRawText !== raw) {
                DOM.runningText._currentRawText = raw;
                updateRunningTextContent(raw);
            }
        }

        // Timezone update — refresh clock and label
        if (settings.timezone || settings.timezoneLabel) {
            startClock(); // Restart clock with new timezone
            updateTimezoneLabel();
            updateDates();
        }

        // Sholat Mode Check
        if (settings.sholatMode !== undefined) {
            toggleSholatMode(!!settings.sholatMode);
        }

        if (settings.slideDuration) {
            state.slideDuration = Math.max(10, parseInt(settings.slideDuration, 10) || 15) * 1000;
            startSlideShow();
        }
    }

    function toggleSholatMode(active) {
        let el = document.getElementById('sholat-mode-screen');
        if (active) {
            if (!el) {
                el = document.createElement('div');
                el.id = 'sholat-mode-screen';
                el.className = 'sholat-mode-overlay';
                el.innerHTML = `
                    <div class="sholat-mode-card">
                        <div class="sholat-mode-tag">
                            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>
                            <span>SHOLAT BERJAMAAH SEDANG BERLANGSUNG</span>
                        </div>
                        <div class="sholat-mode-arabic">اسْتَوُوا وَاعْتَدِلُوا وَتَرَاصُّوا</div>
                        <h2 class="sholat-mode-title">Luruskan &amp; Rapatkan Shaf</h2>
                        <p class="sholat-mode-sub">"Luruskan shaf-shaf kalian, karena meluruskan shaf merupakan bagian dari kesempurnaan shalat." (HR. Bukhari &amp; Muslim)</p>
                        <div style="background:rgba(239,68,68,0.15); border:1px solid rgba(239,68,68,0.4); border-radius:12px; padding:10px 20px; color:#fca5a5; font-size:clamp(0.85rem,1.05vw,1.25rem); font-weight:700; display:flex; align-items:center; gap:8px;">
                            <span>📴 Harap Nonaktifkan Nada Dering / Silent Handphone Anda</span>
                        </div>
                    </div>
                `;
                document.body.appendChild(el);
            }
        } else {
            if (el) el.remove();
        }
    }

    // ── Seamless Infinite Running Text Engine (GPU-Optimized for Smart TV) ──
    let _runningTextTimer = null;
    let _resizeRunningTextTimer = null;

    function updateRunningTextContent(raw) {
        if (!DOM.runningText) return;
        if (!raw) return;

        // Pisahkan teks berdasarkan newline, bullet •, atau bintang ✦
        var items = raw.split(/[\n|•✦]+/).map(function(s) { return s.trim(); }).filter(Boolean);
        if (items.length === 0) return;

        var sep = ' <span class="ticker-sep">✦</span> ';
        var blockHtml = items.map(function(t) { return escapeHtml(t); }).join(sep);
        // Tambahkan separator di akhir agar seamless saat loop
        blockHtml += sep;

        // 1 blok = isi running text lengkap dengan separator
        var formattedText = blockHtml;
        if (formattedText.length < 250) {
            formattedText += blockHtml;
            if (formattedText.length < 250) {
                formattedText += blockHtml;
            }
        }

        // Dapatkan track element
        var track = DOM.runningTextTrack || document.getElementById('running-text-track');
        if (!track) return;

        // Pastikan status animasi selalu running (tidak pernah di-pause)
        track.style.animationPlayState = 'running';
        track.style.webkitAnimationPlayState = 'running';

        // Set konten ke kedua blok (utama + clone untuk seamless loop)
        DOM.runningText.innerHTML = formattedText;
        if (DOM.runningTextClone) {
            DOM.runningTextClone.innerHTML = formattedText;
        }

        // Hitung durasi yang proporsional terhadap panjang teks
        if (_runningTextTimer) clearTimeout(_runningTextTimer);
        _runningTextTimer = setTimeout(function() {
            if (!track || !DOM.runningText) return;

            // Ukur lebar 1 blok teks (elemen utama saja, bukan track)
            var singleBlockWidth = DOM.runningText.offsetWidth || DOM.runningText.scrollWidth || 2000;

            // Kecepatan: ~45 px/detik (nyaman dibaca, tidak terlalu cepat)
            var screenW = window.innerWidth || 1920;
            var speed = (screenW >= 2500) ? 60 : 45;
            var duration = Math.max(15, Math.round(singleBlockWidth / speed));

            // Set durasi animasi
            track.style.animationDuration = duration + 's';
            track.style.webkitAnimationDuration = duration + 's';
            track.style.animationPlayState = 'running';
            track.style.webkitAnimationPlayState = 'running';
        }, 80);
    }

    // Re-kalkulasi durasi saat font selesai dimuat (lebar teks bisa berubah)
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function() {
            if (DOM.runningText && DOM.runningText._currentRawText) {
                updateRunningTextContent(DOM.runningText._currentRawText);
            }
        });
    }

    // Re-kalkulasi durasi saat layar di-resize
    window.addEventListener('resize', function() {
        if (_resizeRunningTextTimer) clearTimeout(_resizeRunningTextTimer);
        _resizeRunningTextTimer = setTimeout(function() {
            if (DOM.runningText && DOM.runningText._currentRawText) {
                updateRunningTextContent(DOM.runningText._currentRawText);
            }
        }, 500);
    });

    /**
     * Apply Dynamic Background (Supports ANY format: Image, Video, Gradient)
     * Dilengkapi Anti-Flicker & Cache State agar background tetap 100% kokoh/netep, tidak berkedip atau berubah-ubah.
     */
    let _lastAppliedBgKey = '';

    function applyBackgroundSettings(bg) {
        if (!bg) return;

        const type = bg.type || 'default';
        const url = bg.url || '';
        const opacity = bg.opacity !== undefined ? bg.opacity : 0.65;
        const fitMode = bg.fitMode || 'cover';

        // Cegah re-render jika background yang sama sudah terpasang di layar (Anti-Blink / Anti-Flicker)
        const bgKey = `${type}_${url.length}_${opacity}_${fitMode}`;
        if (_lastAppliedBgKey === bgKey) {
            return;
        }
        _lastAppliedBgKey = bgKey;

        // Simpan background kustom ke localStorage agar tetap netep saat reload
        if (url || type !== 'default') {
            try {
                localStorage.setItem('masjid_bg_settings', JSON.stringify(bg));
            } catch (e) { }
        }

        // 1. Set Overlay Darkness Opacity
        document.documentElement.style.setProperty('--bg-overlay-opacity', opacity);

        // 2. Check Media Type
        const isVideo = type === 'video' || (url && (url.endsWith('.mp4') || url.endsWith('.webm') || url.startsWith('data:video/')));
        const isImage = type === 'image' || (url && (url.startsWith('http') || url.startsWith('data:image/') || /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(url)));
        const isGradient = type === 'gradient';

        if (isVideo && DOM.bgVideo) {
            if (DOM.bgVideo.src !== url) {
                DOM.bgVideo.src = url;
                DOM.bgVideo.load();
            }
            DOM.bgVideo.classList.remove('hidden');
            DOM.bgVideo.play().catch(e => console.info('[Display] Video autoplay notice:', e));
            if (DOM.bgImage) DOM.bgImage.style.backgroundImage = 'none';
        } else if (isImage && DOM.bgImage) {
            if (DOM.bgVideo) {
                DOM.bgVideo.pause();
                DOM.bgVideo.classList.add('hidden');
            }
            DOM.bgImage.style.backgroundImage = `url("${url}")`;
            DOM.bgImage.style.backgroundSize = fitMode;
            DOM.bgImage.style.backgroundPosition = 'center center';
            DOM.bgImage.style.backgroundRepeat = 'no-repeat';
        } else if (isGradient && DOM.bgImage) {
            if (DOM.bgVideo) {
                DOM.bgVideo.pause();
                DOM.bgVideo.classList.add('hidden');
            }
            DOM.bgImage.style.background = url || 'radial-gradient(circle at 50% 20%, #1a324b 0%, #0b131e 75%, #050a10 100%)';
        } else {
            if (DOM.bgVideo) {
                DOM.bgVideo.pause();
                DOM.bgVideo.classList.add('hidden');
            }
            if (DOM.bgImage) {
                DOM.bgImage.style.backgroundImage = 'url("assets/images/bg-masjid-default.svg")';
                DOM.bgImage.style.backgroundSize = 'cover';
                DOM.bgImage.style.backgroundPosition = 'center center';
                DOM.bgImage.style.backgroundRepeat = 'no-repeat';
            }
        }
    }

    // ── 4. Prayer Times & Active Card Highlighting ──
    async function loadPrayerTimes() {
        try {
            const times = await PrayerTimesService.getTimesWithOverrides();
            if (times) {
                state.prayerTimes = times;
                renderPrayerTimes(times);
            }
        } catch (error) {
            console.warn('[Display] Prayer times fetch error:', error);
        }
    }

    function renderPrayerTimes(times) {
        if (!times) return;

        const nextPrayer = PrayerTimesService.getNextPrayer(times);

        // Update all 7 prayer cards (hanya sentuh DOM jika nilai benar-benar berubah untuk menghemat CPU/GPU TV)
        state.prayerKeys.forEach(key => {
            // Time text
            const timeEl = document.getElementById(`time-${key}`);
            if (timeEl && times[key] && timeEl.textContent !== times[key]) {
                timeEl.textContent = times[key];
            }

            // Card highlight & countdown
            const cardEl = document.getElementById(`card-${key}`);
            const countdownEl = document.getElementById(`countdown-${key}`);

            if (cardEl) {
                if (nextPrayer && key === nextPrayer.key) {
                    if (!cardEl.classList.contains('active')) {
                        cardEl.classList.add('active');
                    }

                    // Format Countdown: -HH:MM:SS
                    if (countdownEl && nextPrayer.countdown) {
                        const { hours, minutes, seconds } = nextPrayer.countdown;
                        const hStr = String(hours).padStart(2, '0');
                        const mStr = String(minutes).padStart(2, '0');
                        const sStr = String(seconds).padStart(2, '0');
                        const cdText = `-${hStr}:${mStr}:${sStr}`;
                        if (countdownEl.textContent !== cdText) {
                            countdownEl.textContent = cdText;
                        }
                        if (countdownEl.classList.contains('hidden')) {
                            countdownEl.classList.remove('hidden');
                        }
                    }
                } else {
                    if (cardEl.classList.contains('active')) {
                        cardEl.classList.remove('active');
                    }
                    if (countdownEl && !countdownEl.classList.contains('hidden')) {
                        countdownEl.classList.add('hidden');
                    }
                }
            }
        });
    }

    function startPrayerCountdown() {
        if (state.prayerInterval) clearInterval(state.prayerInterval);

        function update() {
            if (!state.prayerTimes) return;
            renderPrayerTimes(state.prayerTimes);
        }

        update();
        state.prayerInterval = setInterval(update, 1000);
    }

    // ── 5. Slide Showcase Engine ──
    async function loadSlides() {
        const slides = [];

        // Load custom slide content from admin (untuk kartu ayat/hadits di sisi kanan)
        let slideContentMap = {};
        try {
            let slideContentItems = await FirestoreService.getCollection('slideContent', {});
            slideContentItems = (slideContentItems || []).filter(function (item) { return item.isActive === true; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
            if (slideContentItems && slideContentItems.length > 0) {
                slideContentItems.forEach(sc => {
                    const key = sc.slideType || '';
                    if (!slideContentMap[key]) slideContentMap[key] = sc;
                });
            }
        } catch (e) {
            console.warn('[Display] SlideContent load:', e);
        }

        try {
            // Slide 1: Welcome (selalu tampil)
            slides.push(createWelcomeSlide(slideContentMap['welcome']));

            // Slide per Kajian (masing-masing 1 slide dengan poster)
            let kajian = await FirestoreService.getCollection('kajian', {});
            kajian = (kajian || []).filter(function (item) { return item.isActive === true; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
            console.log('[Display] Kajian loaded:', kajian.length, 'items');
            if (kajian && kajian.length > 0) {
                const kajianContent = slideContentMap['kajian'];
                kajian.forEach(k => {
                    slides.push(createSingleKajianSlide(k, kajianContent));
                });
            }

            // Slide per Kegiatan (Hanya tampilkan kegiatan yang belum lewat tanggalnya)
            let activities = await FirestoreService.getCollection('activities', {});
            activities = (activities || []).filter(function (item) { return item.isActive === true; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
            console.log('[Display] Activities loaded:', activities.length, 'items');
            if (activities && activities.length > 0) {
                const actContent = slideContentMap['activities'];
                const todayStr = new Date().toISOString().split('T')[0];
                activities.forEach(a => {
                    // Auto-hide kegiatan jika tanggalnya sudah lewat kemarin
                    if (a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && a.date < todayStr) {
                        return; // Lewat, sembunyikan otomatis
                    }
                    slides.push(createSingleActivitySlide(a, actContent));
                });
            }

            // Slide Petugas Salat Jumat (1 Bulan Penuh + Pekan Ini)
            let fridaySchedules = await FirestoreService.getCollection('fridaySchedules', {});
            fridaySchedules = (fridaySchedules || []).filter(function (item) { return item.isActive === true; }).sort(function (a, b) { return (a.date || '').localeCompare(b.date || ''); });
            if (fridaySchedules && fridaySchedules.length > 0) {
                const nowStr = new Date().toISOString().split('T')[0];
                let currentFriday = fridaySchedules.find(f => (f.date || '') >= nowStr) || fridaySchedules[fridaySchedules.length - 1];
                slides.push(createFridaySlide(currentFriday, fridaySchedules));
            }

            // Slide Jadwal Sholat Tarawih 30 Malam (Hanya jika diaktifkan di Admin)
            try {
                const tarawih = await FirestoreService.getDocument('settings', 'tarawih');
                if (tarawih && tarawih.enabled === true && tarawih.nights && tarawih.nights.length > 0) {
                    slides.push(createTarawihSlide(tarawih));
                }
            } catch (tarawihErr) {
                console.warn('[Display] Tarawih load error:', tarawihErr);
            }

            // Slide Laporan Kas & QRIS Infaq
            let finance = await FirestoreService.getCollection('financeReports', {});
            finance = (finance || []).filter(function (item) { return item.isActive === true; }).slice(0, 1);
            let qris = await FirestoreService.getCollection('qris', {});
            qris = (qris || []).filter(function (item) { return item.isActive === true; }).slice(0, 1);
            if ((finance && finance.length > 0) || (qris && qris.length > 0)) {
                slides.push(createFinanceQRISSlide(finance ? finance[0] : null, qris ? qris[0] : null, slideContentMap['finance']));
            }

            // Slide Pengumuman (masing-masing 1 slide)
            let announcements = await FirestoreService.getCollection('announcements', {});
            announcements = (announcements || []).filter(function (item) { return item.isActive === true; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
            if (announcements && announcements.length > 0) {
                const annContent = slideContentMap['announcement'];
                announcements.forEach(ann => {
                    slides.push(createAnnouncementSlide(ann, annContent));
                });
            }

            // Slide Penutup: Wassalamu'alaikum (selalu tampil di akhir urutan slide)
            slides.push(createClosingSlide(slideContentMap['closing']));

        } catch (err) {
            console.error('[Display] SLIDE LOAD ERROR:', err.message, err.stack);
            console.error('[Display] Error name:', err.name, 'code:', err.code);
        }

        // Ensure at least welcome slide is present
        if (slides.length === 0) {
            slides.push(createWelcomeSlide(null));
            slides.push(createClosingSlide(null));
        }

        const prevIndex = state.currentSlideIndex;
        const prevLen = state.slides.length;
        state.slides = slides;
        if (state.currentSlideIndex >= state.slides.length) { state.currentSlideIndex = 0; }
        // Pertahankan posisi slide saat ini jika reload (bukan load pertama) agar tidak flash ke slide 0
        if (prevLen > 0 && prevIndex < slides.length) {
            state.currentSlideIndex = prevIndex;
        } else if (state.currentSlideIndex >= state.slides.length) {
            state.currentSlideIndex = 0;
        }
        renderCurrentSlide();
        renderSlideIndicators();
    }

    // ── Helper: Buat kartu konten kanan (Dinonaktifkan: Tidak ada hadits yang menetap) ──
    function buildFeatureCard(content) {
        // Hapus hadits menetap / Mutiara Ilmu sesuai permintaan
        return '';
    }

    // ── Slide Builders ──

    // 1. Welcome Slide (Full Width & Centered Elegan, Tanpa Hadits Menetap)
    function createWelcomeSlide(content) {
        return {
            id: 'welcome',
            html: `
                <div class="slide slide-welcome single-col centered">
                    <div class="welcome-card">
                        <div class="welcome-pill">
                            <span class="welcome-pill-sparkle">&#10022;</span>
                            <span>AHLAN WA SAHLAN</span>
                            <span class="welcome-pill-sparkle">&#10022;</span>
                        </div>
                        <div class="welcome-arabic-text">السَّلَامُ عَلَيْكُمْ وَرَحْمَةُ اللهِ وَبَرَكَاتُهُ</div>
                        <div class="welcome-gold-sep"></div>
                        <h2 class="welcome-masjid-title">Selamat Datang di <span class="gold-gradient-text">Masjid Teraskota</span></h2>
                    </div>
                </div>
            `
        };
    }

    // 1b. Closing Slide (Wassalamu'alaikum, Desain Sama Persis seperti Slide Assalamu'alaikum)
    function createClosingSlide(content) {
        return {
            id: 'closing',
            html: `
                <div class="slide slide-closing single-col centered">
                    <div class="welcome-card">
                        <div class="welcome-pill">
                            <span class="welcome-pill-sparkle">&#10022;</span>
                            <span>JAZAKUMULLAH KHAIRAN</span>
                            <span class="welcome-pill-sparkle">&#10022;</span>
                        </div>
                        <div class="welcome-arabic-text">وَالسَّلَامُ عَلَيْكُمْ وَرَحْمَةُ اللهِ وَبَرَكَاتُهُ</div>
                        <div class="welcome-gold-sep"></div>
                        <h2 class="welcome-masjid-title">Sampai Berjumpa Kembali di <span class="gold-gradient-text">Masjid Teraskota</span></h2>
                    </div>
                </div>
            `
        };
    }

    // 2. Single Kajian Slide (1 kajian = 1 slide, dengan poster atau kaligrafi mutiara ilmu)
    function createSingleKajianSlide(k, content) {
        const posterUrl = k.imageUrl || '';
        const hasPoster = posterUrl && posterUrl.length > 5;
        const descText = k.description ? (k.description.length > 160 ? k.description.substring(0, 157) + '...' : k.description) : '';

        // JIKA TIDAK ADA POSTER GAMBAR: Tampilkan di TENGAH (centered) tanpa hadis
        if (!hasPoster) {
            return {
                id: 'kajian-' + (k.id || ''),
                html: `
                    <div class="slide slide-kajian single-col centered">
                        <div class="slide-center-card">
                            <div class="welcome-pill">
                                <span class="welcome-pill-sparkle">&#10022;</span>
                                <span>JADWAL KAJIAN ISLAM RUTIN</span>
                                <span class="welcome-pill-sparkle">&#10022;</span>
                            </div>
                            <h2 class="slide-hero-title-center">${escapeHtml(k.title || 'Kajian Rutin')}</h2>
                            
                            <div class="slide-info-card-center">
                                <div class="slide-speaker-box">
                                    <span class="slide-info-label">NARASUMBER / PEMATERI</span>
                                    <div class="slide-speaker-name-large">🎙️ ${escapeHtml(k.speaker || '-')}</div>
                                </div>

                                <div class="slide-meta-grid">
                                    <div class="slide-meta-cell">
                                        <span class="slide-info-label">WAKTU PELAKSANAAN</span>
                                        <div class="slide-meta-val text-gold">📅 ${escapeHtml(k.day || '')} • Pukul ${escapeHtml(k.time || '')} WIB</div>
                                    </div>
                                    ${k.location ? `
                                    <div class="slide-meta-cell">
                                        <span class="slide-info-label">LOKASI / TEMPAT</span>
                                        <div class="slide-meta-val text-white">📍 ${escapeHtml(k.location)}</div>
                                    </div>` : ''}
                                </div>

                                ${descText ? `
                                <div class="slide-desc-box">
                                    <span class="slide-info-label">TEMA / PEMBAHASAN</span>
                                    <p class="slide-desc-text-center">${escapeHtml(descText)}</p>
                                </div>` : ''}
                            </div>
                        </div>
                    </div>
                `
            };
        }

        // JIKA ADA POSTER GAMBAR: Tampilkan 2 kolom (Kiri info, Kanan poster murni)
        const rightCol = `
            <div class="slide-right-col" style="display:flex; justify-content:center; align-items:center; height:100%; padding:0; background:none; border:none; box-shadow:none;">
                <img src="${escapeHtml(posterUrl)}" alt="Poster ${escapeHtml(k.title)}" class="poster-only-img" onerror="this.closest('.slide-right-col').style.display='none'">
            </div>
        `;

        return {
            id: 'kajian-' + (k.id || ''),
            html: `
                <div class="slide slide-kajian">
                    <div class="slide-left-col">
                        <div class="welcome-tag">
                            <svg class="tag-icon-svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z"/></svg>
                            <span>JADWAL KAJIAN ISLAM RUTIN</span>
                        </div>
                        <h2 class="slide-hero-title">${escapeHtml(k.title || 'Kajian Rutin')}</h2>
                        
                        <div class="slide-info-card">
                            <div class="slide-info-row speaker-row">
                                <span class="slide-info-label">NARASUMBER / PEMATERI</span>
                                <div class="slide-speaker-name">${escapeHtml(k.speaker || '-')}</div>
                            </div>

                            <div class="slide-meta-row">
                                <div class="slide-meta-item">
                                    <span class="slide-info-label">WAKTU PELAKSANAAN</span>
                                    <div class="slide-meta-val text-gold">📅 ${escapeHtml(k.day || '')} • Pukul ${escapeHtml(k.time || '')} WIB</div>
                                </div>
                                ${k.location ? `
                                <div class="slide-meta-item">
                                    <span class="slide-info-label">LOKASI / TEMPAT</span>
                                    <div class="slide-meta-val text-white">📍 ${escapeHtml(k.location)}</div>
                                </div>` : ''}
                            </div>

                            ${descText ? `
                            <div class="slide-desc-row">
                                <span class="slide-info-label">PEMBAHASAN / TEMA</span>
                                <p class="slide-desc-text">${escapeHtml(descText)}</p>
                            </div>` : ''}
                        </div>
                    </div>
                    ${rightCol}
                </div>
            `
        };
    }

    // 3. Single Activity Slide (1 kegiatan = 1 slide)
    function createSingleActivitySlide(a, content) {
        const posterUrl = a.imageUrl || '';
        const hasPoster = posterUrl && posterUrl.length > 5;
        const descText = a.description ? (a.description.length > 160 ? a.description.substring(0, 157) + '...' : a.description) : '';

        // JIKA TIDAK ADA POSTER GAMBAR: Tampilkan di TENGAH (centered) tanpa hadis
        if (!hasPoster) {
            return {
                id: 'activity-' + (a.id || ''),
                html: `
                    <div class="slide slide-activities single-col centered">
                        <div class="slide-center-card">
                            <div class="welcome-pill">
                                <span class="welcome-pill-sparkle">&#10022;</span>
                                <span>AGENDA &amp; KEGIATAN MASJID</span>
                                <span class="welcome-pill-sparkle">&#10022;</span>
                            </div>
                            <h2 class="slide-hero-title-center">${escapeHtml(a.title || 'Kegiatan Masjid')}</h2>

                            <div class="slide-info-card-center">
                                ${a.speaker ? `
                                <div class="slide-speaker-box">
                                    <span class="slide-info-label">PENCERAMAH / PENGISI ACARA</span>
                                    <div class="slide-speaker-name-large">🎙️ ${escapeHtml(a.speaker)}</div>
                                </div>` : ''}

                                <div class="slide-meta-grid">
                                    <div class="slide-meta-cell">
                                        <span class="slide-info-label">WAKTU KEGIATAN</span>
                                        <div class="slide-meta-val text-gold">📅 ${escapeHtml(a.date || '')} ${a.time ? '• Pukul ' + escapeHtml(a.time) + ' WIB' : ''}</div>
                                    </div>
                                    ${a.location ? `
                                    <div class="slide-meta-cell">
                                        <span class="slide-info-label">TEMPAT / LOKASI</span>
                                        <div class="slide-meta-val text-white">📍 ${escapeHtml(a.location)}</div>
                                    </div>` : ''}
                                </div>

                                ${descText ? `
                                <div class="slide-desc-box">
                                    <span class="slide-info-label">KETERANGAN ACARA</span>
                                    <p class="slide-desc-text-center">${escapeHtml(descText)}</p>
                                </div>` : ''}
                            </div>
                        </div>
                    </div>
                `
            };
        }

        // JIKA ADA POSTER GAMBAR: Tampilkan 2 kolom (Kiri info, Kanan poster murni)
        const rightCol = `
            <div class="slide-right-col" style="display:flex; justify-content:center; align-items:center; height:100%; padding:0; background:none; border:none; box-shadow:none;">
                <img src="${escapeHtml(posterUrl)}" alt="Poster ${escapeHtml(a.title)}" class="poster-only-img" onerror="this.closest('.slide-right-col').style.display='none'">
            </div>
        `;

        return {
            id: 'activity-' + (a.id || ''),
            html: `
                <div class="slide slide-activities">
                    <div class="slide-left-col">
                        <div class="welcome-tag">
                            <svg class="tag-icon-svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M19 3h-1V1h-2v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11z"/></svg>
                            <span>AGENDA &amp; KEGIATAN MASJID</span>
                        </div>
                        <h2 class="slide-hero-title">${escapeHtml(a.title || 'Kegiatan Masjid')}</h2>

                        <div class="slide-info-card">
                            ${a.speaker ? `
                            <div class="slide-info-row speaker-row">
                                <span class="slide-info-label">PENCERAMAH / PENGISI ACARA</span>
                                <div class="slide-speaker-name">${escapeHtml(a.speaker)}</div>
                            </div>` : ''}

                            <div class="slide-meta-row">
                                <div class="slide-meta-item">
                                    <span class="slide-info-label">WAKTU KEGIATAN</span>
                                    <div class="slide-meta-val text-gold">📅 ${escapeHtml(a.date || '')} ${a.time ? '• Pukul ' + escapeHtml(a.time) + ' WIB' : ''}</div>
                                </div>
                                ${a.location ? `
                                <div class="slide-meta-item">
                                    <span class="slide-info-label">TEMPAT / LOKASI</span>
                                    <div class="slide-meta-val text-white">📍 ${escapeHtml(a.location)}</div>
                                </div>` : ''}
                            </div>

                            ${descText ? `
                            <div class="slide-desc-row">
                                <span class="slide-info-label">KETERANGAN ACARA</span>
                                <p class="slide-desc-text">${escapeHtml(descText)}</p>
                            </div>` : ''}
                        </div>
                    </div>
                    ${rightCol}
                </div>
            `
        };
    }

    // ── Helper Date Formatting for Slides ──
    function formatDateShortID(dateStr) {
        if (!dateStr) return '';
        const parts = dateStr.split('-');
        if (parts.length === 3) {
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
            const day = parseInt(parts[2], 10);
            const mIdx = parseInt(parts[1], 10) - 1;
            return `${day} ${months[mIdx] || ''}`;
        }
        return dateStr;
    }

    function formatDateFullID(dateStr) {
        if (!dateStr) return 'Jumat Pekan Ini';
        const parts = dateStr.split('-');
        if (parts.length === 3) {
            const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
            const day = parseInt(parts[2], 10);
            const mIdx = parseInt(parts[1], 10) - 1;
            const year = parts[0];
            return `${day} ${months[mIdx] || ''} ${year}`;
        }
        return dateStr;
    }

    // 4. Friday Schedule Slide (Dual Column: Pekan Ini + Tabel 1 Bulan Penuh)
    function createFridaySlide(item, allFridays) {
        const fridaysList = (allFridays && allFridays.length > 0) ? allFridays : [item];

        // Header bulan otomatis untuk tabel petugas Jumat
        const months = ['JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI', 'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'];
        let monthHeader = '';
        if (item && item.date) {
            const parts = item.date.split('-');
            if (parts.length === 3) {
                const mIdx = parseInt(parts[1], 10) - 1;
                monthHeader = `${months[mIdx] || ''} ${parts[0]}`;
            }
        }
        if (!monthHeader) {
            const now = new Date();
            monthHeader = `${months[now.getMonth()]} ${now.getFullYear()}`;
        }

        // Generate rows for full month table
        const tableRowsHtml = fridaysList.map(f => {
            const isCurrent = (f.date === item.date) || (f.id && item.id && f.id === item.id);
            return `
                <tr class="${isCurrent ? 'friday-row-active' : ''}">
                    <td class="friday-td-date">
                        <span class="friday-date-text">${formatDateShortID(f.date)}</span>
                        ${isCurrent ? '<span class="friday-badge-now">PEKAN INI</span>' : ''}
                    </td>
                    <td class="friday-td-khatib">${escapeHtml(f.khatib || '-')}</td>
                    <td class="friday-td-imam">${escapeHtml(f.imam || '-')}</td>
                    <td class="friday-td-muazin">${escapeHtml(f.muazin || '-')}</td>
                </tr>
            `;
        }).join('');

        return {
            id: 'friday',
            html: `
                <div class="slide slide-friday">
                    <!-- Kolom Kiri: Detail Petugas Jumat Terdekat / Pekan Ini -->
                    <div class="friday-spotlight">
                        <div class="friday-header-group">
                            <div class="welcome-tag">
                                <svg class="tag-icon-svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 2c-.55 0-1 .45-1 1v1.1c-2.83.48-5 2.94-5 5.9 0 1.25.38 2.4 1.03 3.36L4 16v5h16v-5l-3.03-2.64c.65-.96 1.03-2.11 1.03-3.36 0-2.96-2.17-5.42-5-5.9V3c0-.55-.45-1-1-1zm-1 8h2v8h-2v-8z"/></svg>
                                <span>SALAT JUMAT • PEKAN INI</span>
                            </div>
                            <h2 class="friday-title">Petugas Salat Jumat</h2>
                            <div class="friday-date-pill">
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                                <span>Jumat, ${formatDateFullID(item.date)}</span>
                            </div>
                        </div>

                        <div class="friday-khatib-card">
                            <div class="friday-role-header">
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
                                <span>KHATIB JUMAT</span>
                            </div>
                            <div class="friday-khatib-name">${escapeHtml(item.khatib || '-')}</div>
                        </div>

                        <div class="friday-officers-grid">
                            <div class="friday-officer-card">
                                <div class="friday-role-header">
                                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                                    <span>IMAM SALAT</span>
                                </div>
                                <div class="friday-officer-name">${escapeHtml(item.imam || '-')}</div>
                            </div>
                            <div class="friday-officer-card">
                                <div class="friday-role-header">
                                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                                    <span>MUAZIN / BILAL</span>
                                </div>
                                <div class="friday-officer-name is-cyan">${escapeHtml(item.muazin || '-')}</div>
                            </div>
                        </div>

                        ${item.tema ? `
                        <div class="friday-tema-card">
                            <div class="friday-role-header">
                                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
                                <span>TEMA KHUTBAH</span>
                            </div>
                            <p class="friday-tema-text">${escapeHtml(item.tema)}</p>
                        </div>` : ''}
                    </div>

                    <!-- Kolom Kanan: Tabel Jadwal Sholat Jumat 1 Bulan Penuh -->
                    <div class="friday-schedule-col">
                        <div class="friday-month-card">
                            <div class="friday-month-header">
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#facc15" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                                <span>JADWAL PETUGAS JUMAT • BULAN ${monthHeader}</span>
                            </div>
                            <div class="friday-table-wrap">
                                <table class="friday-table">
                                    <thead>
                                        <tr>
                                            <th style="width:24%;">Tanggal</th>
                                            <th style="width:32%;">Khatib</th>
                                            <th style="width:24%;">Imam</th>
                                            <th style="width:20%;">Muazin</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${tableRowsHtml}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            `
        };
    }

    // 4b. Tarawih 30 Nights Slide (Panoramic 3 Kolom Full)
    function createTarawihSlide(tarawih) {
        const title = tarawih.title || 'Jadwal Imam & Bilal Salat Tarawih';
        const yearHijri = tarawih.yearHijri || '1447 H / 2026 M';
        const nights = tarawih.nights || [];

        // 3 kolom @ 10 malam: Malam 1-10, Malam 11-20, Malam 21-30
        const col1 = nights.slice(0, 10);
        const col2 = nights.slice(10, 20);
        const col3 = nights.slice(20, 30);

        const renderCol = (group, titleText) => `
            <div class="tarawih-col">
                <div class="tarawih-col-title">${titleText}</div>
                <table class="tarawih-table">
                    <thead>
                        <tr style="border-bottom:1px solid rgba(250,204,21,0.25); text-align:left; font-size:0.75rem; color:var(--gold);">
                            <th style="width:22%; padding:3px 4px;">Malam</th>
                            <th style="width:48%; padding:3px 4px;">Imam</th>
                            <th style="width:30%; padding:3px 4px;">Bilal</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${group.map(n => `
                            <tr>
                                <td class="tarawih-night-num">Malam ${n.night}</td>
                                <td class="tarawih-imam">${escapeHtml(n.imam || '-')}</td>
                                <td class="tarawih-bilal">${escapeHtml(n.bilal || '-')}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;

        return {
            id: 'tarawih',
            html: `
                <div class="slide slide-tarawih">
                    <div class="tarawih-header">
                        <div>
                            <div class="welcome-tag" style="margin-bottom:4px;">
                                <svg class="tag-icon-svg" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12.3 2a10 10 0 0 0-1.9 20 10 10 0 0 0 8.6-4.9c.3-.5 0-1.1-.5-1.3-.5-.2-1.1 0-1.3.5A8 8 0 1 1 11.2 4c.5-.1.9-.6.8-1.1s-.6-.9-1.1-.9h1.4z"/></svg>
                                <span>SEMARAK RAMADHAN • ${escapeHtml(yearHijri)}</span>
                            </div>
                            <h2 class="slide-hero-title" style="margin:0; font-size:clamp(1.4rem, 1.8vw, 2.2rem);">${escapeHtml(title)}</h2>
                        </div>
                        <div class="card-header-badge" style="margin:0; background:rgba(250,204,21,0.12); border:1px solid var(--gold); border-radius:9999px; padding:6px 14px;">
                            <span>🌙 30 MALAM RAMADHAN PENUH</span>
                        </div>
                    </div>
                    <div class="tarawih-grid">
                        ${renderCol(col1, 'Malam 1 – 10 Ramadhan')}
                        ${renderCol(col2, 'Malam 11 – 20 Ramadhan')}
                        ${renderCol(col3, 'Malam 21 – 30 Ramadhan')}
                    </div>
                </div>
            `
        };
    }

    // 5. Finance & QRIS Slide
    function createFinanceQRISSlide(finance, qris, content) {
        // Hanya tampil angka jika ada data dari admin, bukan hardcoded
        const hasFinance = finance && (finance.saldo || finance.pemasukan || finance.pengeluaran);
        const saldoText = hasFinance ? `Rp ${(finance.saldo || 0).toLocaleString('id-ID')}` : '-';
        const pemasukanText = hasFinance ? `Rp ${(finance.pemasukan || 0).toLocaleString('id-ID')}` : '-';
        const pengeluaranText = hasFinance ? `Rp ${(finance.pengeluaran || 0).toLocaleString('id-ID')}` : '-';
        const qrisImg = (qris && qris.imageUrl) ? qris.imageUrl : '';
        const hasQris = qrisImg && qrisImg.length > 5;

        // Kolom kanan: QRIS jika ada, atau konten kustom
        let rightCol = '';
        if (hasQris) {
            rightCol = `
                <div class="slide-right-col">
                    <div class="feature-card">
                        <div class="card-header-badge">
                            <svg class="card-icon-svg" viewBox="0 0 24 24" width="15" height="15" fill="#facc15" aria-hidden="true"><path d="M3 11h8V3H3v8zm2-6h4v4H5V5zM3 21h8v-8H3v8zm2-6h4v4H5v-4zM13 3v8h8V3h-8zm6 6h-4V5h4v4zM13 13h2v2h-2zM15 15h2v2h-2zM13 17h2v2h-2zM17 13h2v2h-2zM19 15h2v2h-2zM17 17h2v2h-2zM15 19h2v2h-2zM19 19h2v2h-2z"/></svg>
                            <span>INFAQ DIGITAL QRIS</span>
                        </div>
                        <div style="background:#ffffff; border-radius:16px; padding:12px; display:inline-block; margin-bottom:10px;">
                            <img src="${qrisImg}" alt="QRIS Infaq" style="width:clamp(170px, 12vw, 210px); height:clamp(170px, 12vw, 210px); object-fit:contain; display:block;">
                        </div>
                        <div class="card-translation" style="font-size:clamp(0.85rem, 0.95vw, 1.15rem); margin-bottom:4px; font-weight:600;">Scan QRIS menggunakan Mobile Banking atau e-Wallet</div>
                        ${qris && qris.label ? `<div class="card-ref">${escapeHtml(qris.label)}</div>` : ''}
                    </div>
                </div>
            `;
        } else if (content) {
            rightCol = buildFeatureCard(content);
        }

        // Jika belum ada data keuangan tapi ada QRIS, tampilkan sebagai Slide Infaq QRIS yang elegan
        if (!hasFinance && hasQris) {
            return {
                id: 'qris-infaq',
                html: `
                    <div class="slide slide-qris ${!rightCol ? 'single-col' : ''}">
                        <div class="slide-left-col" ${!rightCol ? 'style="flex:1 1 100%; max-width:100%;"' : ''}>
                            <div class="welcome-tag">
                                <svg class="tag-icon-svg" viewBox="0 0 24 24" width="15" height="15" fill="#facc15" aria-hidden="true"><path d="M3 11h8V3H3v8zm2-6h4v4H5V5zM3 21h8v-8H3v8zm2-6h4v4H5v-4zM13 3v8h8V3h-8zm6 6h-4V5h4v4zM13 13h2v2h-2zM15 15h2v2h-2zM13 17h2v2h-2zM17 13h2v2h-2zM19 15h2v2h-2zM17 17h2v2h-2zM15 19h2v2h-2zM19 19h2v2h-2z"/></svg>
                                <span>INFAQ &amp; SEDEKAH DIGITAL</span>
                            </div>
                            <h2 class="welcome-heading">${escapeHtml((qris && qris.label) || 'Infaq QRIS Masjid')}</h2>
                            <p class="welcome-subheading" style="color:#ffffff; font-weight:500; font-size:clamp(1rem, 1.25vw, 1.35rem); margin-top:14px; line-height:1.6;">
                                Salurkan infaq dan sedekah terbaik Anda untuk kemakmuran, kenyamanan jamaah, dan operasional ibadah Masjid Teraskota.
                            </p>
                            <div style="margin-top:18px; display:flex; flex-wrap:wrap; gap:8px;">
                                <span style="background:rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.18); padding:5px 12px; border-radius:999px; font-size:0.85rem; color:#f8fafc; font-weight:600;">📱 Semua Mobile Banking (BCA, Mandiri, BSI, dll)</span>
                                <span style="background:rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.18); padding:5px 12px; border-radius:999px; font-size:0.85rem; color:#f8fafc; font-weight:600;">💳 Semua E-Wallet (GoPay, OVO, Dana, LinkAja)</span>
                            </div>
                        </div>
                        ${rightCol}
                    </div>
                `
            };
        }

        return {
            id: 'finance-qris',
            html: `
                <div class="slide slide-finance ${!rightCol ? 'single-col' : ''}">
                    <div class="slide-left-col" ${!rightCol ? 'style="flex:1 1 100%; max-width:100%;"' : ''}>
                        <div class="welcome-tag">
                            <svg class="tag-icon-svg" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M21 18v1c0 1.1-.9 2-2 2H5c-1.11 0-2-.9-2-2V5c0-1.1.89-2 2-2h14c1.1 0 2 .9 2 2v1h-9c-1.11 0-2 .9-2 2v8c0 1.1.89 2 2 2h9zm-9-2h10V8H12v8zm4-2.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/></svg>
                            <span>LAPORAN KAS & ZISWAF</span>
                        </div>
                        <h2 class="welcome-heading">Transparansi Keuangan</h2>
                        ${hasFinance ? `
                        <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px; width:100%; margin-top:10px;">
                            <div style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); border-radius:12px; padding:12px;">
                                <div style="color:var(--text-muted); font-size:0.8rem;">Pemasukan Kas</div>
                                <div style="color:var(--emerald-light); font-size:1.2rem; font-weight:800;">${pemasukanText}</div>
                            </div>
                            <div style="background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); border-radius:12px; padding:12px;">
                                <div style="color:var(--text-muted); font-size:0.8rem;">Pengeluaran Kas</div>
                                <div style="color:#f87171; font-size:1.2rem; font-weight:800;">${pengeluaranText}</div>
                            </div>
                        </div>
                        <div style="margin-top:12px; background:rgba(250,204,21,0.1); border:1px solid rgba(250,204,21,0.3); border-radius:12px; padding:12px; width:100%;">
                            <div style="color:var(--gold); font-size:0.85rem; font-weight:700;">SALDO KAS SAAT INI</div>
                            <div style="color:#ffffff; font-size:1.8rem; font-weight:800;">${saldoText}</div>
                        </div>
                        ` : `
                        <p class="welcome-subheading" style="margin-top:12px;">Data keuangan belum tersedia.</p>
                        `}
                    </div>
                    ${rightCol}
                </div>
            `
        };
    }

    // 6. Announcement Slide
    function createAnnouncementSlide(ann, content) {
        const rightCol = buildFeatureCard(content);
        return {
            id: 'announcement-' + (ann.id || ''),
            html: `
                <div class="slide slide-announcement ${!rightCol ? 'single-col' : ''}">
                    <div class="slide-left-col" ${!rightCol ? 'style="flex:1 1 100%; max-width:100%;"' : ''}>
                        <div class="welcome-tag">
                            <svg class="tag-icon-svg" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.17L4 17.17V4h16v12z"/></svg>
                            <span>PENGUMUMAN DKM</span>
                        </div>
                        <h2 class="welcome-heading">${escapeHtml(ann.title || 'Warta Masjid')}</h2>
                        <p class="welcome-subheading" style="color:#ffffff; font-weight:500; font-size:1.2rem; margin-top:10px;">
                            ${escapeHtml(ann.content || '')}
                        </p>
                    </div>
                    ${rightCol}
                </div>
            `
        };
    }

    // ── Slide Controller & Interactive Navigation ──
    function goToSlide(index) {
        if (!state.slides || state.slides.length === 0) return;
        state.currentSlideIndex = (index + state.slides.length) % state.slides.length;
        renderCurrentSlide();
        restartSlideTimer();
    }

    function nextSlide() {
        goToSlide(state.currentSlideIndex + 1);
    }

    function prevSlide() {
        goToSlide(state.currentSlideIndex - 1);
    }

    function restartSlideTimer() {
        if (state.slideInterval) clearInterval(state.slideInterval);
        state.slideInterval = setInterval(() => {
            if (state.slides.length <= 1) return;
            state.currentSlideIndex = (state.currentSlideIndex + 1) % state.slides.length;
            renderCurrentSlide();
        }, state.slideDuration);
    }

    function renderCurrentSlide() {
        if (!DOM.slideContent || state.slides.length === 0) return;

        const slide = state.slides[state.currentSlideIndex];
        DOM.slideContent.innerHTML = slide.html;
        // Fade out dulu agar tidak terlihat flash saat konten slide diganti
        DOM.slideContent.style.transition = 'opacity 0.25s ease';
        DOM.slideContent.style.opacity = '0';
        setTimeout(() => {
            if (!DOM.slideContent) return;
            DOM.slideContent.innerHTML = slide.html;
            DOM.slideContent.style.opacity = '1';
        }, 120);

        // Update Dots
        if (DOM.slideIndicators) {
            const dots = DOM.slideIndicators.querySelectorAll('.indicator-dot');
            dots.forEach((dot, idx) => {
                if (idx === state.currentSlideIndex) {
                    dot.classList.add('active');
                } else {
                    dot.classList.remove('active');
                }
            });
        }
    }

    function renderSlideIndicators() {
        if (!DOM.slideIndicators) return;
        DOM.slideIndicators.innerHTML = '';

        state.slides.forEach((slide, idx) => {
            const dot = document.createElement('span');
            dot.className = `indicator-dot ${idx === state.currentSlideIndex ? 'active' : ''}`;
            dot.title = `Lompat ke slide ${idx + 1} (${slide.id || 'Slide'})`;
            dot.setAttribute('role', 'button');
            dot.setAttribute('tabindex', '0');
            dot.addEventListener('click', (e) => {
                e.stopPropagation();
                goToSlide(idx);
            });
            DOM.slideIndicators.appendChild(dot);
        });
    }

    function startSlideShow() {
        restartSlideTimer();
    }

    // ── 6. Realtime Updates, TV Remote & User Controls ──
    let _hasAttachedFirestoreListeners = false;
    let _loadSlidesDebounceTimer = null;

    function debouncedLoadSlides() {
        if (_loadSlidesDebounceTimer) clearTimeout(_loadSlidesDebounceTimer);
        _loadSlidesDebounceTimer = setTimeout(() => {
            loadSlides();
        }, 300);
    }

    function attachFirestoreRealtimeListeners() {
        if (_hasAttachedFirestoreListeners) return;
        if (!FirestoreService.isOnline || !FirestoreService.isOnline()) return;

        _hasAttachedFirestoreListeners = true;
        console.info('[Display] Terhubung ke Cloud Firestore. Memasang realtime listener ke semua data...');

        // 1. Sinkronisasi Identitas Masjid Realtime
        FirestoreService.listenDocument('settings', 'mosque', (data) => {
            if (data) {
                console.info('[Display] Realtime update dari Cloud: settings/mosque');
                applyMosqueSettings(data);
                if (data.background) applyBackgroundSettings(data.background);
            }
        });

        // 2. Sinkronisasi Background Real-Time
        FirestoreService.listenDocument('settings', 'background', (data) => {
            if (data) {
                console.info('[Display] Realtime update dari Cloud: settings/background');
                applyBackgroundSettings(data);
            }
        });

        // 3. Sinkronisasi Jam & Jadwal Sholat Realtime
        FirestoreService.listenDocument('settings', 'prayerConfig', (data) => {
            if (data) {
                console.info('[Display] Realtime update dari Cloud: settings/prayerConfig');
                PrayerTimesService.setConfig(data);
                PrayerTimesService.clearCache(); // paksa fetch ulang waktu sholat terbaru
                if (data.timezoneLabel || data.timezone) {
                    const currentTz = (state.settings && state.settings.timezone) || 'Asia/Jakarta';
                    const currentTzLabel = (state.settings && state.settings.timezoneLabel) || 'WIB (TANGERANG SELATAN)';
                    state.settings = {
                        ...(state.settings || {}),
                        timezone: data.timezone || currentTz,
                        timezoneLabel: data.timezoneLabel || currentTzLabel
                    };
                    updateTimezoneLabel();
                    startClock();
                    updateDates();
                }
                loadPrayerTimes();
            }
        });

        // 3b. Sinkronisasi Override Waktu Sholat Manual Realtime
        FirestoreService.listenDocument('settings', 'prayerOverrides', () => {
            console.info('[Display] Realtime update dari Cloud: settings/prayerOverrides');
            PrayerTimesService.clearCache();
            loadPrayerTimes();
        });

        // 4. Sinkronisasi Sholat Tarawih Realtime
        FirestoreService.listenDocument('settings', 'tarawih', debouncedLoadSlides);

        // 5. Sinkronisasi Semua Koleksi Konten Real-Time
        FirestoreService.listenCollection('kajian', (items) => {
            console.info('[Display] Realtime update kajian:', items ? items.length : 0);
            debouncedLoadSlides();
        });
        FirestoreService.listenCollection('activities', (items) => {
            console.info('[Display] Realtime update activities:', items ? items.length : 0);
            debouncedLoadSlides();
        });
        FirestoreService.listenCollection('announcements', debouncedLoadSlides);
        FirestoreService.listenCollection('fridaySchedules', debouncedLoadSlides);
        FirestoreService.listenCollection('financeReports', debouncedLoadSlides);
        FirestoreService.listenCollection('qris', debouncedLoadSlides);
        FirestoreService.listenCollection('slideContent', debouncedLoadSlides);
    }

    function subscribeToUpdates() {
        // Coba pasang realtime listener jika Firestore sudah siap
        attachFirestoreRealtimeListeners();

        // Background polling sync cadangan berkala yang lembut (tanpa mengganggu slide atau background yang sudah aktif)
        setInterval(() => {
            if (FirestoreService.isOnline && FirestoreService.isOnline()) {
                loadSettings();
            }
        }, 60000);

        // 2. Cross-tab LocalStorage & Local Change sync (Works instantly in demo mode & local server)
        let _localSyncTimer = null;
        const handleLocalSync = (evt) => {
            if (!evt.key || evt.key.startsWith('masjid_')) {
                // Apply background instantly if present
                try {
                    const localBg = localStorage.getItem('masjid_bg_settings');
                    if (localBg) applyBackgroundSettings(JSON.parse(localBg));
                } catch (e) { }
                updateTimezoneLabel();

                if (_localSyncTimer) clearTimeout(_localSyncTimer);
                _localSyncTimer = setTimeout(() => {
                    console.info('[Display] Local change detected. Syncing display...');
                    loadSettings();
                    loadPrayerTimes();
                    debouncedLoadSlides();
                }, 200);
            }
        };

        window.addEventListener('storage', handleLocalSync);
        window.addEventListener('masjid-data-update', handleLocalSync);

        // 3. Keyboard & Smart TV Remote Control Navigation
        document.addEventListener('keydown', (e) => {
            // Check if user is typing in an input
            if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;

            switch (e.key) {
                // Next slide (Panah kanan, panah bawah, page down, TV Next)
                case 'ArrowRight':
                case 'ArrowDown':
                case 'PageDown':
                case 'MediaTrackNext':
                    e.preventDefault();
                    nextSlide();
                    break;

                // Prev slide (Panah kiri, panah atas, page up, TV Prev)
                case 'ArrowLeft':
                case 'ArrowUp':
                case 'PageUp':
                case 'MediaTrackPrevious':
                    e.preventDefault();
                    prevSlide();
                    break;

                // Home: Slide pertama
                case 'Home':
                    e.preventDefault();
                    goToSlide(0);
                    break;

                // End: Slide terakhir
                case 'End':
                    e.preventDefault();
                    goToSlide(state.slides.length - 1);
                    break;

                // Spasi / OK remote: Next slide
                case ' ':
                    e.preventDefault();
                    nextSlide();
                    break;

                // Fullscreen toggle ('F' key)
                case 'f':
                case 'F':
                    if (!document.fullscreenElement) {
                        document.documentElement.requestFullscreen().catch(() => { });
                    } else {
                        document.exitFullscreen().catch(() => { });
                    }
                    break;
            }
        });

        // 4. Mouse Wheel Navigation (Scroll untuk ganti slide)
        let _lastWheel = 0;
        window.addEventListener('wheel', (e) => {
            const now = Date.now();
            if (now - _lastWheel < 350) return;
            if (Math.abs(e.deltaY) > 25 || Math.abs(e.deltaX) > 25) {
                _lastWheel = now;
                if (e.deltaY > 0 || e.deltaX > 0) {
                    nextSlide();
                } else {
                    prevSlide();
                }
            }
        }, { passive: true });

        // 5. Mouse Click & Touch Swipe Navigation on Slide Area
        if (DOM.slideContent) {
            DOM.slideContent.addEventListener('click', (e) => {
                if (e.target.closest('a, button, input, .indicator-dot, .friday-table, .tarawih-table')) return;
                const rect = DOM.slideContent.getBoundingClientRect();
                const clickX = e.clientX - rect.left;
                // Click on left 35% -> prev slide, right 65% -> next slide
                if (clickX < rect.width * 0.35) {
                    prevSlide();
                } else {
                    nextSlide();
                }
            });

            // Touch Swipe Support
            let startTouchX = 0;
            DOM.slideContent.addEventListener('touchstart', (e) => {
                if (e.touches && e.touches.length > 0) startTouchX = e.touches[0].clientX;
            }, { passive: true });

            DOM.slideContent.addEventListener('touchend', (e) => {
                if (e.changedTouches && e.changedTouches.length > 0) {
                    const diff = e.changedTouches[0].clientX - startTouchX;
                    if (Math.abs(diff) > 40) {
                        if (diff < 0) nextSlide();
                        else prevSlide();
                    }
                }
            }, { passive: true });
        }

        // 6. Fullscreen Toggle on Double-Click
        document.addEventListener('dblclick', () => {
            if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen().catch(() => { });
            } else {
                document.exitFullscreen().catch(() => { });
            }
        });
    }

    // ── 7. Midnight Refresh & Visibility ──
    function scheduleMidnightRefresh() {
        const now = new Date();
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
        const msUntilMidnight = tomorrow.getTime() - now.getTime();

        setTimeout(() => {
            console.info('[Display] Midnight reached. Refreshing prayer times and dates...');
            updateDates();
            loadPrayerTimes();
            scheduleMidnightRefresh();
        }, msUntilMidnight);
    }

    function handleVisibilityChange() {
        if (document.hidden) {
            if (state.slideInterval) clearInterval(state.slideInterval);
        } else {
            startClock();
            startPrayerCountdown();
            startSlideShow();
            updateDates();
        }
    }

    // ── Helpers ──
    function showConnectionStatus(msg) {
        if (!DOM.connectionStatus) return;
        if (DOM.connectionText) DOM.connectionText.textContent = msg;
        DOM.connectionStatus.classList.remove('hidden');
    }

    function hideConnectionStatus() {
        if (DOM.connectionStatus) DOM.connectionStatus.classList.add('hidden');
    }

    function escapeHtml(str) {
        if (!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    // Expose Global Display Interface for debugging & preview iframe
    window.DisplayApp = {
        init,
        applyBackgroundSettings,
        loadSlides,
        loadSettings,
        loadPrayerTimes,
        goToSlide,
        nextSlide,
        prevSlide
    };

    // Auto-init on DOMContentLoaded
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
