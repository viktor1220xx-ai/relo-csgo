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
})();
