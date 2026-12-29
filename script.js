/* RELO CS:GO — интерактив: меню, копирование, анимации появления, live-статус */
(function () {
  "use strict";

  /* ---------- Мобильное меню ---------- */
  var burger = document.getElementById("burger");
  var nav = document.getElementById("nav");

  function closeMenu() {
    if (!nav) return;
    nav.classList.remove("is-open");
    if (burger) {
      burger.classList.remove("is-open");
      burger.setAttribute("aria-expanded", "false");
    }
  }

  if (burger && nav) {
    burger.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      burger.classList.toggle("is-open", open);
      burger.setAttribute("aria-expanded", open ? "true" : "false");
    });
    nav.addEventListener("click", function (e) {
      if (e.target.closest("a")) closeMenu();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeMenu();
    });
  }

  /* ---------- Тень шапки при скролле ---------- */
  var header = document.getElementById("header");
  function onScroll() {
    if (!header) return;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ---------- Активная ссылка в меню ---------- */
  var navLinks = Array.prototype.slice.call(document.querySelectorAll(".nav__link[href^='#']"));
  var sections = navLinks
    .map(function (link) { return document.querySelector(link.getAttribute("href")); })
    .filter(Boolean);

  if ("IntersectionObserver" in window && sections.length) {
    var byId = {};
    navLinks.forEach(function (l) { byId[l.getAttribute("href").slice(1)] = l; });

    var sectionObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navLinks.forEach(function (l) { l.classList.remove("is-active"); });
        var link = byId[entry.target.id];
        if (link) link.classList.add("is-active");
      });
    }, { rootMargin: "-40% 0px -55% 0px", threshold: 0 });

    sections.forEach(function (s) { sectionObserver.observe(s); });
  }

  /* ---------- Появление блоков ---------- */
  var revealEls = Array.prototype.slice.call(document.querySelectorAll(".reveal"));
  if ("IntersectionObserver" in window) {
    var revealObserver = new IntersectionObserver(function (entries, obs) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          obs.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    revealEls.forEach(function (el, i) {
      el.style.transitionDelay = (i % 3) * 60 + "ms";
      revealObserver.observe(el);
    });
  } else {
    revealEls.forEach(function (el) { el.classList.add("is-visible"); });
  }

  /* ---------- Копирование в буфер обмена ---------- */
  var toast = document.getElementById("toast");
  var toastTimer = null;

  function showToast(text) {
    if (!toast) return;
    toast.textContent = text;
    toast.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove("is-show"); }, 2200);
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopy(text) ? Promise.resolve() : Promise.reject();
      });
    }
    return fallbackCopy(text) ? Promise.resolve() : Promise.reject();
  }

  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".copy-btn");
    if (!btn) return;
    var text = btn.getAttribute("data-copy");
    if (!text) return;
    var label = btn.getAttribute("data-copy-label") || "Скопировано";
    var original = btn.textContent;

    copyText(text).then(function () {
      btn.textContent = "Готово ✓";
      btn.classList.add("is-done");
      showToast(label);
      clearTimeout(btn._t);
      btn._t = setTimeout(function () {
        btn.textContent = original;
        btn.classList.remove("is-done");
      }, 1800);
    }).catch(function () {
      showToast("Не удалось скопировать — выдели текст вручную");
    });
  });

  /* ---------- Live-статус сервера (MQTT поверх WebSocket) ---------- */
  var liveRoot = document.getElementById("live");
  if (liveRoot) {
    var STATUS_TOPIC = "relo/csgo/status/ef02b2f2f9312a84290d";
    var STATUS_STALE_SEC = 25 * 60;
    var STATUS_BROKERS = [
      "wss://broker.hivemq.com:8884/mqtt",
      "wss://broker.emqx.io:8084/mqtt"
    ];
    var liveState = document.getElementById("live-state");
    var liveUpdated = document.getElementById("live-updated");
    var liveFacts = document.getElementById("live-facts");
    var livePlayersRow = document.getElementById("live-players-row");
    var liveNames = document.getElementById("live-names");
    var liveMap = document.getElementById("live-map");
    var liveMode = document.getElementById("live-mode");
    var livePlayers = document.getElementById("live-players");
    var liveBots = document.getElementById("live-bots");

    var lastStatus = null;
    var lastStatusTs = 0;

    var textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
    var textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;

    function utf8Encode(str) {
      if (textEncoder) return textEncoder.encode(str);
      var s = unescape(encodeURIComponent(str));
      var out = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
      return out;
    }

    function utf8Decode(bytes) {
      if (textDecoder) return textDecoder.decode(bytes);
      var s = "";
      for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
    }

    function mqttString(str) {
      var bytes = utf8Encode(str);
      var out = new Uint8Array(bytes.length + 2);
      out[0] = (bytes.length >> 8) & 0xFF;
      out[1] = bytes.length & 0xFF;
      out.set(bytes, 2);
      return out;
    }

    function mqttRemainingLength(len) {
      var out = [];
      do {
        var b = len % 128;
        len = Math.floor(len / 128);
        if (len > 0) b |= 0x80;
        out.push(b);
      } while (len > 0);
      return out;
    }

    function mqttPacket(firstByte, parts) {
      var total = 0, i;
      for (i = 0; i < parts.length; i++) total += parts[i].length;
      var lenBytes = mqttRemainingLength(total);
      var out = new Uint8Array(1 + lenBytes.length + total);
      var off = 0;
      out[off++] = firstByte;
      for (i = 0; i < lenBytes.length; i++) out[off++] = lenBytes[i];
      for (i = 0; i < parts.length; i++) {
        out.set(parts[i], off);
        off += parts[i].length;
      }
      return out;
    }

    function mqttConnectPacket() {
      var clientId = "relo-web-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      return mqttPacket(0x10, [
        mqttString("MQTT"),
        new Uint8Array([4, 0x02, 0, 60]),
        mqttString(clientId)
      ]);
    }

    function mqttSubscribePacket(packetId) {
      return mqttPacket(0x82, [
        new Uint8Array([(packetId >> 8) & 0xFF, packetId & 0xFF]),
        mqttString(STATUS_TOPIC),
        new Uint8Array([0])
      ]);
    }

    function setLiveClass(cls) {
      liveRoot.classList.remove("is-online", "is-offline", "is-unknown");
      liveRoot.classList.add(cls);
    }

    function formatAge(sec) {
      sec = Math.max(0, Math.round(sec));
      if (sec < 10) return "только что";
      if (sec < 60) return sec + " сек назад";
      if (sec < 3600) return Math.floor(sec / 60) + " мин назад";
      if (sec < 86400) return Math.floor(sec / 3600) + " ч назад";
      return Math.floor(sec / 86400) + " дн назад";
    }

    function renderLive() {
      var nowSec = Math.floor(Date.now() / 1000);
      if (!lastStatus) {
        setLiveClass("is-unknown");
        liveState.textContent = "Статус сервера недоступен";
        liveUpdated.textContent = "";
        liveFacts.hidden = true;
        livePlayersRow.hidden = true;
        return;
      }
      var ts = Number(lastStatus.updated) || 0;
      var age = ts ? Math.max(0, nowSec - ts) : 9999999;
      liveUpdated.textContent = ts ? "обновлено " + formatAge(age) : "";

      if (age > STATUS_STALE_SEC) {
        setLiveClass("is-unknown");
        liveState.textContent = "Нет свежих данных о сервере";
        liveFacts.hidden = true;
        livePlayersRow.hidden = true;
        return;
      }

      if (lastStatus.online === true) {
        setLiveClass("is-online");
        liveState.textContent = "Сервер онлайн";
        liveMap.textContent = lastStatus.map || "—";
        liveMode.textContent = lastStatus.mode || "—";
        livePlayers.textContent = (Number(lastStatus.players) || 0) + " / " + (Number(lastStatus.max) || "?");
        liveBots.textContent = String(Number(lastStatus.bots) || 0);
        liveFacts.hidden = false;
        var names = Array.isArray(lastStatus.names) ? lastStatus.names : [];
        if (names.length) {
          livePlayersRow.hidden = false;
          liveNames.textContent = names.join(", ");
        } else {
          livePlayersRow.hidden = true;
        }
      } else {
        setLiveClass("is-offline");
        liveState.textContent = "Сервер офлайн";
        liveFacts.hidden = true;
        livePlayersRow.hidden = true;
      }
    }

    function applyStatusData(data) {
      if (!data || typeof data !== "object" || typeof data.online !== "boolean") return;
      var ts = Number(data.updated) || 0;
      if (lastStatus && ts && ts < lastStatusTs) return;
      lastStatus = data;
      if (ts) lastStatusTs = ts;
      renderLive();
      window.__reloLastStatus = lastStatus;
      try { document.dispatchEvent(new CustomEvent("relo:status", { detail: lastStatus })); } catch (e) {}
    }

    function createBrokerConnection(brokerUrl) {
      var ws = null;
      var buffer = new Uint8Array(0);
      var keepTimer = null;
      var reconnectTimer = null;
      var retry = 0;
      var packetId = 1 + Math.floor(Math.random() * 60000);

      function clearKeep() {
        if (keepTimer) { clearInterval(keepTimer); keepTimer = null; }
      }

      function dropSocket() {
        clearKeep();
        if (ws) {
          try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; } catch (e) {}
          try { ws.close(); } catch (e) {}
          ws = null;
        }
      }

      function scheduleReconnect(delay) {
        if (reconnectTimer) return;
        var wait = delay || Math.min(30000, 3000 * Math.pow(2, Math.min(retry, 4)));
        retry++;
        reconnectTimer = setTimeout(function () {
          reconnectTimer = null;
          open();
        }, wait);
      }

      function send(bytes) {
        if (!ws || ws.readyState !== 1) return;
        try { ws.send(bytes); } catch (e) {}
      }

      function handlePacket(first, body) {
        var type = first & 0xF0;

        if (type === 0x20) { // CONNACK
          if (body.length >= 2 && body[1] === 0) {
            send(mqttSubscribePacket(packetId));
          } else {
            dropSocket();
            scheduleReconnect();
          }
          return;
        }

        if (type === 0x90) { // SUBACK
          retry = 0;
          return;
        }

        if (type === 0x30) { // PUBLISH
          var qos = (first >> 1) & 3;
          var tlen = (body[0] << 8) | body[1];
          if (body.length < 2 + tlen) return;
          var topic = utf8Decode(body.subarray(2, 2 + tlen));
          var pos = 2 + tlen;
          if (qos > 0) {
            if (body.length < pos + 2) return;
            var pid = (body[pos] << 8) | body[pos + 1];
            pos += 2;
            if (qos === 1) send(new Uint8Array([0x40, 0x02, (pid >> 8) & 0xFF, pid & 0xFF]));
          }
          if (topic === STATUS_TOPIC) {
            var data = null;
            try { data = JSON.parse(utf8Decode(body.subarray(pos))); } catch (e) { data = null; }
            applyStatusData(data);
          }
          return;
        }
      }

      function processBuffer() {
        while (buffer.length >= 2) {
          var mult = 1, value = 0, idx = 1, byte;
          do {
            if (idx >= buffer.length) return;
            byte = buffer[idx++];
            value += (byte & 0x7F) * mult;
            mult *= 128;
            if (mult > 128 * 128 * 128 * 128) { buffer = new Uint8Array(0); return; }
          } while (byte & 0x80);
          var headerLen = idx;
          if (buffer.length < headerLen + value) return;
          var first = buffer[0];
          var body = buffer.slice(headerLen, headerLen + value);
          buffer = buffer.slice(headerLen + value);
          handlePacket(first, body);
        }
      }

      function feed(chunk) {
        var merged = new Uint8Array(buffer.length + chunk.length);
        merged.set(buffer, 0);
        merged.set(chunk, buffer.length);
        buffer = merged;
        processBuffer();
      }

      function open() {
        dropSocket();
        buffer = new Uint8Array(0);
        try {
          ws = new WebSocket(brokerUrl, "mqtt");
        } catch (e) {
          scheduleReconnect();
          return;
        }
        ws.binaryType = "arraybuffer";
        ws.onopen = function () {
          send(mqttConnectPacket());
          clearKeep();
          keepTimer = setInterval(function () {
            send(new Uint8Array([0xC0, 0x00]));
          }, 25000);
        };
        ws.onmessage = function (ev) {
          if (ev.data instanceof ArrayBuffer) {
            feed(new Uint8Array(ev.data));
          } else if (ev.data && typeof ev.data.arrayBuffer === "function") {
            ev.data.arrayBuffer().then(function (buf) { feed(new Uint8Array(buf)); });
          }
        };
        ws.onerror = function () {};
        ws.onclose = function () {
          clearKeep();
          ws = null;
          scheduleReconnect();
        };
      }

      function ensure() {
        if (!ws && !reconnectTimer) open();
      }

      return { open: open, ensure: ensure };
    }

    var brokers = STATUS_BROKERS.map(createBrokerConnection);

    setTimeout(function () {
      if (!lastStatus) renderLive();
    }, 8000);

    setInterval(renderLive, 15000);

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) {
        renderLive();
        brokers.forEach(function (b) { b.ensure(); });
      }
    });

    brokers.forEach(function (b) { b.open(); });
  }

  /* ---------- Кнопка «Наверх» ---------- */
  var toTop = document.getElementById("to-top");
  if (toTop) {
    toTop.addEventListener("click", function () {
      try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { window.scrollTo(0, 0); }
    });
    window.addEventListener("scroll", function () {
      toTop.classList.toggle("is-show", window.scrollY > 520);
    }, { passive: true });
  }

  /* ---------- Аккаунт, профиль по нику и баны ---------- */
  var accountRoot = document.getElementById("auth-card");
  if (accountRoot) {
    var USERS_KEY = "relo_users_v1";
    var SESSION_KEY = "relo_session_v1";
    var OWNER_NICK = "&mikozz!";
    var STATUS_STALE = 25 * 60;
    var currentStatus = window.__reloLastStatus || null;
    var lastLookup = "";

    var authGuest = document.getElementById("auth-guest");
    var authUser = document.getElementById("auth-user");
    var formLogin = document.getElementById("form-login");
    var formRegister = document.getElementById("form-register");
    var formNick = document.getElementById("form-nick");
    var formLookup = document.getElementById("form-lookup");
    var loginMsg = document.getElementById("login-msg");
    var registerMsg = document.getElementById("register-msg");
    var nickMsg = document.getElementById("nick-msg");
    var nickResult = document.getElementById("nick-result");
    var bansList = document.getElementById("banlist");
    var bansCount = document.getElementById("bans-count");
    var bansSearch = document.getElementById("bans-search");
    var banQuery = "";

    function readUsers() {
      try {
        var raw = localStorage.getItem(USERS_KEY);
        var data = raw ? JSON.parse(raw) : {};
        return data && typeof data === "object" ? data : {};
      } catch (e) { return {}; }
    }
    function writeUsers(users) {
      try { localStorage.setItem(USERS_KEY, JSON.stringify(users)); } catch (e) {}
    }
    function getSession() {
      try { return localStorage.getItem(SESSION_KEY) || ""; } catch (e) { return ""; }
    }
    function setSession(login) {
      try {
        if (login) localStorage.setItem(SESSION_KEY, login);
        else localStorage.removeItem(SESSION_KEY);
      } catch (e) {}
    }

    function randomSalt() {
      var arr = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(arr);
      } else {
        for (var i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
      }
      var s = "";
      for (var j = 0; j < arr.length; j++) s += ("0" + arr[j].toString(16)).slice(-2);
      return s;
    }

    function sha256Hex(text) {
      if (window.crypto && window.crypto.subtle && window.TextEncoder) {
        return window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (buf) {
          var bytes = new Uint8Array(buf), out = "";
          for (var i = 0; i < bytes.length; i++) out += ("0" + bytes[i].toString(16)).slice(-2);
          return out;
        });
      }
      var h1 = 0x811c9dc5, h2 = 0x1000193;
      for (var k = 0; k < text.length; k++) {
        h1 = (h1 ^ text.charCodeAt(k)) >>> 0; h1 = Math.imul(h1, 16777619) >>> 0;
        h2 = (h2 + text.charCodeAt(k) * (k + 1)) >>> 0; h2 = Math.imul(h2, 2654435761) >>> 0;
      }
      return Promise.resolve("fallback$" + h1.toString(16) + h2.toString(16));
    }

    function setMsg(el, text, ok) {
      if (!el) return;
      el.textContent = text || "";
      el.classList.toggle("is-ok", !!ok);
    }

    function fmtDate(unixSec) {
      if (!unixSec) return "—";
      var d = new Date(unixSec * 1000);
      try { return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }); }
      catch (e) { return d.toLocaleDateString(); }
    }
    function fmtDateTime(unixSec) {
      if (!unixSec) return "—";
      var d = new Date(unixSec * 1000);
      try { return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); }
      catch (e) { return d.toLocaleString(); }
    }
    function fmtLeft(expires) {
      if (!expires) return "навсегда";
      var left = expires - Math.floor(Date.now() / 1000);
      if (left <= 0) return "истёк";
      if (left < 3600) return "ещё " + Math.max(1, Math.round(left / 60)) + " мин";
      if (left < 86400) return "ещё " + Math.round(left / 3600) + " ч";
      return "до " + fmtDate(expires);
    }
    function plural(n, one, few, many) {
      var m10 = n % 10, m100 = n % 100;
      if (m10 === 1 && m100 !== 11) return one;
      if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
      return many;
    }

    function statusFresh() {
      if (!currentStatus) return false;
      var ts = Number(currentStatus.updated) || 0;
      if (!ts) return true;
      return (Date.now() / 1000 - ts) <= STATUS_STALE;
    }
    function getOnlineNames() {
      if (!currentStatus || currentStatus.online !== true || !statusFresh()) return [];
      return Array.isArray(currentStatus.names) ? currentStatus.names : [];
    }
    function getBans() {
      if (!currentStatus || !Array.isArray(currentStatus.bans)) return [];
      return currentStatus.bans;
    }
    function isNickOnline(nick) {
      var n = String(nick || "").trim().toLowerCase();
      if (!n) return false;
      return getOnlineNames().some(function (x) { return String(x).trim().toLowerCase() === n; });
    }
    function findBan(nick) {
      var n = String(nick || "").trim().toLowerCase();
      if (!n) return null;
      var list = getBans();
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].nick || "").trim().toLowerCase() === n) return list[i];
      }
      return null;
    }
    function roleForNick(nick) {
      var n = String(nick || "").trim().toLowerCase();
      if (n && n === OWNER_NICK) return "Владелец сервера";
      return "Игрок";
    }

    /* ----- бан-лист ----- */
    function renderBans() {
      if (!bansList) return;
      var bans = getBans().slice();
      bans.sort(function (a, b) { return (Number(b.added) || 0) - (Number(a.added) || 0); });
      if (bansCount) {
        bansCount.textContent = bans.length
          ? (bans.length + " " + plural(bans.length, "бан", "бана", "банов"))
          : "0 банов";
      }
      bansList.textContent = "";
      if (!currentStatus) {
        var wait = document.createElement("li");
        wait.className = "banlist__empty";
        wait.textContent = "Ожидаем данные с сервера…";
        bansList.appendChild(wait);
        return;
      }
      var q = banQuery.trim().toLowerCase();
      var filtered = bans.filter(function (b) {
        if (!q) return true;
        var hay = [b.nick, b.identity, b.reason, b.admin, b.type].join(" ").toLowerCase();
        return hay.indexOf(q) !== -1;
      });
      if (!filtered.length) {
        var empty = document.createElement("li");
        empty.className = "banlist__empty";
        empty.textContent = bans.length ? "По запросу ничего не найдено." : "Банов нет — сервер чистый.";
        bansList.appendChild(empty);
        return;
      }
      filtered.forEach(function (b) {
        var li = document.createElement("li");
        li.className = "ban-item";
        var top = document.createElement("div");
        top.className = "ban-item__top";
        var nick = document.createElement("span");
        nick.className = "ban-item__nick" + (b.nick ? "" : " ban-item__nick--empty");
        nick.textContent = b.nick || "Ник неизвестен";
        var term = document.createElement("span");
        term.className = "ban-item__term";
        term.textContent = fmtLeft(Number(b.expires) || 0);
        top.appendChild(nick);
        top.appendChild(term);
        li.appendChild(top);

        var meta = document.createElement("div");
        meta.className = "ban-item__meta";
        meta.textContent = (b.type === "steam" ? "SteamID" : "IP") + ": " + (b.identity || "—") +
          " · " + fmtDateTime(Number(b.added) || 0) + " · выдал: " + (b.admin || "Console");
        li.appendChild(meta);

        if (b.reason) {
          var reason = document.createElement("div");
          reason.className = "ban-item__reason";
          reason.textContent = "Причина: " + b.reason;
          li.appendChild(reason);
        }
        bansList.appendChild(li);
      });
    }
    if (bansSearch) {
      bansSearch.addEventListener("input", function () {
        banQuery = bansSearch.value || "";
        renderBans();
      });
    }

    /* ----- аккаунт ----- */
    function currentLogin() {
      var login = getSession();
      if (!login) return "";
      var users = readUsers();
      return users[login] ? login : "";
    }

    function renderProfileDynamic() {
      var login = currentLogin();
      if (!login) return;
      var users = readUsers();
      var u = users[login];
      if (!u) return;
      var nick = u.nick || "";
      var st = document.getElementById("profile-status");
      if (st) {
        var online = !!nick && isNickOnline(nick);
        st.textContent = !nick ? "укажи игровой ник" : (online ? "В игре" : "Не в игре");
        st.classList.toggle("is-online", online);
      }
      var bn = document.getElementById("profile-ban");
      if (bn) {
        var ban = findBan(nick);
        bn.textContent = !nick ? "—" : (ban ? ("Забанен: " + (ban.reason || "без причины") + " (" + fmtLeft(Number(ban.expires) || 0) + ")") : "Нет");
        bn.classList.toggle("is-banned", !!ban);
      }
    }

    function renderUser(login) {
      var users = readUsers();
      var u = users[login];
      if (!u) return;
      var name = u.nick || login;
      var elLogin = document.getElementById("profile-login");
      var elMail = document.getElementById("profile-email");
      var elNick = document.getElementById("profile-nick");
      var elCreated = document.getElementById("profile-created");
      var elRole = document.getElementById("profile-role");
      var avatar = document.getElementById("profile-avatar");
      if (elLogin) elLogin.textContent = login;
      if (elMail) elMail.textContent = login.indexOf("@") !== -1 ? login : "Локальный аккаунт";
      if (elNick) elNick.textContent = u.nick || "не указан";
      if (elCreated) elCreated.textContent = fmtDate(u.created || 0);
      if (elRole) elRole.textContent = roleForNick(u.nick);
      if (avatar) {
        var letters = String(name).replace(/[^A-Za-zА-Яа-яЁё0-9]/g, "");
        avatar.textContent = (letters.charAt(0) || "R").toUpperCase();
      }
      if (formNick && formNick.elements.nick) formNick.elements.nick.value = u.nick || "";
      renderProfileDynamic();
    }

    function renderAuth() {
      var login = currentLogin();
      if (authGuest) authGuest.hidden = !!login;
      if (authUser) authUser.hidden = !login;
      if (login) renderUser(login);
      renderProfileDynamic();
    }

    /* ----- публичный профиль по нику ----- */
    function addLookupRow(label, value, cls) {
      if (!nickResult) return;
      var row = document.createElement("div");
      row.className = "nick-result__row";
      var span = document.createElement("span");
      span.textContent = label;
      var b = document.createElement("b");
      b.textContent = value;
      if (cls) b.className = cls;
      row.appendChild(span);
      row.appendChild(b);
      nickResult.appendChild(row);
    }

    function renderLookup(rawNick) {
      var nick = String(rawNick || "").trim();
      lastLookup = nick;
      if (!nickResult) return;
      nickResult.hidden = false;
      nickResult.textContent = "";
      if (nick.length < 2) {
        addLookupRow("Ник", "Введи хотя бы 2 символа", "is-offline");
        return;
      }
      var online = isNickOnline(nick);
      var ban = findBan(nick);
      addLookupRow("Ник", nick, "");
      addLookupRow("Роль", roleForNick(nick), "");
      addLookupRow("Сейчас на сервере", online ? "В игре" : "Не в игре", online ? "is-online" : "is-offline");
      if (ban) {
        addLookupRow("Бан", "Забанен: " + (ban.reason || "без причины") + " · " + fmtLeft(Number(ban.expires) || 0), "is-banned");
        if (ban.identity) addLookupRow("Идентификатор", (ban.type === "steam" ? "SteamID " : "IP ") + ban.identity, "");
      } else {
        addLookupRow("Бан", "Нет", "");
      }
      if (!currentStatus) {
        addLookupRow("Статус", "Ждём данные с сервера…", "is-offline");
      } else if (currentStatus.online !== true) {
        addLookupRow("Сервер", "Сейчас офлайн — онлайн-статус недоступен", "is-offline");
      } else if (!statusFresh()) {
        addLookupRow("Сервер", "Данные о сервере устарели", "is-offline");
      }
    }
    if (formLookup) {
      formLookup.addEventListener("submit", function (e) {
        e.preventDefault();
        var input = document.getElementById("lookup-nick");
        renderLookup(input ? input.value : "");
      });
    }

    /* ----- вкладки вход / регистрация ----- */
    var authTabs = Array.prototype.slice.call(document.querySelectorAll(".auth-tab"));
    authTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        var mode = tab.getAttribute("data-auth-tab");
        authTabs.forEach(function (t) {
          var active = t === tab;
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", active ? "true" : "false");
        });
        if (formLogin) formLogin.hidden = mode !== "login";
        if (formRegister) formRegister.hidden = mode !== "register";
        setMsg(loginMsg, "");
        setMsg(registerMsg, "");
      });
    });

    /* ----- OAuth-кнопки (честная заглушка) ----- */
    Array.prototype.slice.call(document.querySelectorAll(".oauth-btn")).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var provider = btn.getAttribute("data-oauth") || "OAuth";
        var loginTab = document.querySelector('.auth-tab[data-auth-tab="login"]');
        if (loginTab) loginTab.click();
        setMsg(loginMsg, "Вход через " + provider + " пока недоступен: на статичном GitHub Pages нет серверной части и OAuth-ключей. Используй свой логин и пароль ниже.");
        if (typeof showToast === "function") showToast("Вход через " + provider + " пока не настроен");
      });
    });

    /* ----- вход ----- */
    if (formLogin) {
      formLogin.addEventListener("submit", function (e) {
        e.preventDefault();
        var loginRaw = (formLogin.elements.login.value || "").trim();
        var key = loginRaw.toLowerCase();
        var pw = formLogin.elements.password.value || "";
        var users = readUsers();
        var u = users[key];
        if (!u) {
          setMsg(loginMsg, "Аккаунт не найден в этом браузере. Открой вкладку «Регистрация».");
          return;
        }
        setMsg(loginMsg, "Проверяем…", true);
        sha256Hex((u.salt || "") + ":" + pw).then(function (hash) {
          if (hash !== u.hash) {
            setMsg(loginMsg, "Неверный пароль.");
            return;
          }
          setSession(key);
          formLogin.reset();
          setMsg(loginMsg, "");
          renderAuth();
          showToast("С возвращением, " + (u.nick || u.login) + "!");
        });
      });
    }

    /* ----- регистрация ----- */
    if (formRegister) {
      formRegister.addEventListener("submit", function (e) {
        e.preventDefault();
        var loginRaw = (formRegister.elements.login.value || "").trim();
        var nick = (formRegister.elements.nick.value || "").trim();
        var pw = formRegister.elements.password.value || "";
        var pw2 = formRegister.elements.password2.value || "";
        var key = loginRaw.toLowerCase();
        if (!/^[a-z0-9_.@+-]{3,40}$/i.test(loginRaw)) {
          setMsg(registerMsg, "Логин или Email: 3–40 символов (буквы, цифры, . _ @ + -).");
          return;
        }
        if (nick.length < 2 || nick.length > 32) {
          setMsg(registerMsg, "Укажи игровой ник (2–32 символа).");
          return;
        }
        if (pw.length < 6) {
          setMsg(registerMsg, "Пароль должен быть не короче 6 символов.");
          return;
        }
        if (pw !== pw2) {
          setMsg(registerMsg, "Пароли не совпадают.");
          return;
        }
        var users = readUsers();
        if (users[key]) {
          setMsg(registerMsg, "Такой логин уже зарегистрирован в этом браузере.");
          return;
        }
        var nickTaken = Object.keys(users).some(function (k) {
          return String(users[k].nick || "").toLowerCase() === nick.toLowerCase();
        });
        if (nickTaken) {
          setMsg(registerMsg, "Этот игровой ник уже привязан к другому аккаунту в этом браузере.");
          return;
        }
        setMsg(registerMsg, "Создаём аккаунт…", true);
        var salt = randomSalt();
        sha256Hex(salt + ":" + pw).then(function (hash) {
          var fresh = readUsers();
          if (fresh[key]) {
            setMsg(registerMsg, "Такой логин уже зарегистрирован.");
            return;
          }
          fresh[key] = { login: loginRaw, nick: nick, salt: salt, hash: hash, created: Math.floor(Date.now() / 1000) };
          writeUsers(fresh);
          setSession(key);
          formRegister.reset();
          setMsg(registerMsg, "");
          renderAuth();
          showToast("Аккаунт создан — добро пожаловать, " + nick + "!");
        });
      });
    }

    /* ----- смена ника и выход ----- */
    if (formNick) {
      formNick.addEventListener("submit", function (e) {
        e.preventDefault();
        var login = currentLogin();
        if (!login) return;
        var nick = (formNick.elements.nick.value || "").trim();
        if (nick.length < 2 || nick.length > 32) {
          setMsg(nickMsg, "Ник: 2–32 символа.");
          return;
        }
        var users = readUsers();
        var taken = Object.keys(users).some(function (k) {
          return k !== login && String(users[k].nick || "").toLowerCase() === nick.toLowerCase();
        });
        if (taken) {
          setMsg(nickMsg, "Этот ник уже занят другим аккаунтом в этом браузере.");
          return;
        }
        users[login].nick = nick;
        writeUsers(users);
        setMsg(nickMsg, "Ник сохранён.", true);
        renderAuth();
        showToast("Игровой ник обновлён");
      });
    }
    var logoutBtn = document.getElementById("btn-logout");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", function () {
        setSession("");
        setMsg(nickMsg, "");
        renderAuth();
        showToast("Вы вышли из аккаунта");
      });
    }

    /* ----- обновления статуса с сервера ----- */
    document.addEventListener("relo:status", function (e) {
      currentStatus = e.detail || null;
      renderBans();
      renderProfileDynamic();
      if (nickResult && !nickResult.hidden) renderLookup(lastLookup);
    });

    renderAuth();
    renderBans();
  }
})();
