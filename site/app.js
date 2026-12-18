(function () {
  "use strict";
  var ROTULOS = Object.assign(Object.create(null), { youtube: "YouTube", reddit: "Reddit", itchio: "itch.io", tiktok: "TikTok", instagram: "Instagram" });
  var LACUNAS = Object.assign(Object.create(null), {
    ninguem: "🇧🇷 ninguém fez ainda",
    pouco: "pouca coisa no BR",
    tem: "já tem no BR"
  });
  var itens = [], status = null, marcas = Object.create(null), visitaAnterior = 0;
  var filtro = { fonte: "todas", lacunas: false, ignorados: false, fiz: false, ordem: "quentes" };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, texto) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (texto != null) e.textContent = texto;
    return e;
  }
  function urlSegura(u) {
    if (typeof u !== "string") return null;
    try {
      var p = new URL(u);
      return (p.protocol === "http:" || p.protocol === "https:") ? p.href : null;
    } catch (e) { return null; }
  }
  function carregarMarcas() {
    var lido = null;
    try { lido = JSON.parse(localStorage.getItem("radar-marcas")); } catch (e) { lido = null; }
    marcas = Object.create(null);
    if (lido && typeof lido === "object" && !Array.isArray(lido)) {
      Object.keys(lido).forEach(function (k) { if (typeof lido[k] === "string") marcas[k] = lido[k]; });
    }
  }
  function carregarVisita() {
    try { visitaAnterior = Number(localStorage.getItem("radar-visita")) || 0; } catch (e) { visitaAnterior = 0; }
  }
  function salvarVisita() {
    try { localStorage.setItem("radar-visita", String(Date.now())); } catch (e) { /* ignora */ }
  }
  function ehNovo(it) {
    if (!visitaAnterior) return false;
    var t = Date.parse(it.coletado_em);
    return !isNaN(t) && t > visitaAnterior;
  }
  function compacto(n) {
    if (typeof n !== "number" || !isFinite(n) || n < 0) return null;
    function f(v, suf) { return (Math.round(v * 10) / 10).toString().replace(".", ",") + suf; }
    if (n >= 1e6) return f(n / 1e6, " mi");
    if (n >= 1e3) return f(n / 1e3, " mil");
    return String(Math.round(n));
  }
  function metricas(it) {
    var partes = [["views", "views"], ["curtidas", "curtidas"], ["comentarios", "coment."]].map(function (p) {
      var v = compacto(it[p[0]]);
      return v == null ? null : v + " " + p[1];
    }).filter(Boolean);
    return partes.join(" · ");
  }
  function idDe(it) {
    if (typeof it.id === "string" && it.id) return it.id;
    return typeof it.url === "string" && it.url ? it.url : null;
  }
  function salvarMarcas() {
    try { localStorage.setItem("radar-marcas", JSON.stringify(marcas)); } catch (e) { /* ignora */ }
  }
  function rotulo(f) { return ROTULOS[f] || (f ? String(f) : "outra"); }
  function tempo(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return "";
    var h = Math.max(1, Math.round((Date.now() - t) / 3600000));
    if (h < 48) return "há " + h + " h";
    return "há " + Math.round(h / 24) + " d";
  }
  function dataBR(iso) {
    var t = new Date(iso);
    if (isNaN(t)) return "desconhecida";
    return t.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  function desenharTopo() {
    var at = $("atualizado"), st = $("status");
    st.textContent = "";
    if (!status) { at.textContent = "Status indisponível"; return; }
    at.textContent = "Atualizado em " + dataBR(status.atualizado_em) + " (Brasília)";
    var fontes = status.fontes || {};
    Object.keys(fontes).forEach(function (n) {
      var f = fontes[n] || {};
      var c = el("span", "chip " + (f.ok ? "ok" : "bad"),
        f.ok ? rotulo(n) + " · " + (f.itens || 0) : rotulo(n) + " · falhou");
      if (!f.ok && f.erro) c.title = String(f.erro);
      st.appendChild(c);
    });
  }

  function desenharFontes() {
    var box = $("fontes");
    box.textContent = "";
    var nomes = ["todas"];
    itens.forEach(function (i) { if (nomes.indexOf(i.fonte) < 0) nomes.push(i.fonte); });
    nomes.forEach(function (n) {
      var b = el("button", n === filtro.fonte ? "on" : "", n === "todas" ? "Todas" : rotulo(n));
      b.type = "button";
      b.addEventListener("click", function () { filtro.fonte = n; desenharFontes(); desenharLista(); });
      box.appendChild(b);
    });
  }

  function copiar(texto, btn) {
    var original = btn.textContent;
    var aviso = function (msg) { btn.textContent = msg; setTimeout(function () { btn.textContent = original; }, 1500); };
    var legado = function () {
      var ta = el("textarea");
      ta.value = texto;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed"; ta.style.opacity = "0"; ta.style.top = "0"; ta.style.left = "0";
      document.body.appendChild(ta);
      var feito = false;
      try { ta.select(); ta.setSelectionRange(0, 1e6); feito = document.execCommand("copy") === true; } catch (e) { feito = false; }
      document.body.removeChild(ta);
      aviso(feito ? "Copiado!" : "Não foi possível copiar");
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(function () { aviso("Copiado!"); }, legado);
    } else {
      legado();
    }
  }

  function marcar(id, valor) {
    if (marcas[id] === valor) delete marcas[id]; else marcas[id] = valor;
    salvarMarcas();
    desenharLista();
  }

  function card(it) {
    var cid = idDe(it);
    var m = cid ? marcas[cid] : undefined;
    var c = el("article", "card" + (m ? " m-" + m : ""));
    var img = urlSegura(it.miniatura);
    if (img) {
      var im = el("img", "thumb"); im.src = img; im.alt = ""; im.loading = "lazy"; im.referrerPolicy = "no-referrer";
      im.addEventListener("error", function () { im.remove(); });
      c.appendChild(im);
    }
    var b = el("div", "corpo");
    var meta = el("div", "meta");
    if (ehNovo(it)) meta.appendChild(el("span", "tag novo", "NOVO"));
    meta.appendChild(el("span", "tag", rotulo(it.fonte)));
    if (LACUNAS[it.lacuna_br]) meta.appendChild(el("span", "tag lac-" + it.lacuna_br, LACUNAS[it.lacuna_br]));
    var quem = [it.autor, tempo(it.publicado_em)].filter(Boolean).join(" · ");
    if (quem) meta.appendChild(el("span", "", quem));
    b.appendChild(meta);
    var mt = metricas(it);
    if (mt) b.appendChild(el("div", "metricas", mt));
    var ia = it.ia && typeof it.ia === "object" ? it.ia : null;
    b.appendChild(el("h2", "titulo", (ia && ia.titulo_pt) || it.titulo || "(sem título)"));
    var p = Math.max(0, Math.min(100, Number(it.pontuacao) || 0));
    var barra = el("div", "barra"); barra.title = "Pontuação " + Math.round(p) + "/100";
    var fill = el("i"); fill.style.width = p + "%"; barra.appendChild(fill);
    b.appendChild(barra);
    if (ia) {
      if (ia.resumo) b.appendChild(el("p", "txt", ia.resumo));
      if (ia.por_que) b.appendChild(el("p", "txt mut", ia.por_que));
      if (ia.gancho) {
        var g = el("div", "gancho");
        g.appendChild(el("b", "", "Gancho"));
        g.appendChild(el("p", "", ia.gancho));
        var cb = el("button", "btn", "Copiar"); cb.type = "button";
        cb.addEventListener("click", function () { copiar(ia.gancho, cb); });
        g.appendChild(cb);
        b.appendChild(g);
      }
    }
    var ac = el("div", "acoes");
    var href = urlSegura(it.url);
    if (href) {
      var a = el("a", "btn link", "ver original");
      a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
      ac.appendChild(a);
    }
    if (ia && typeof ia.palavras_pt === "string" && ia.palavras_pt.trim()) {
      var tt = el("a", "btn link", "buscar no TikTok BR");
      tt.href = "https://www.tiktok.com/search?q=" + encodeURIComponent(ia.palavras_pt.trim());
      tt.target = "_blank"; tt.rel = "noopener noreferrer";
      ac.appendChild(tt);
    }
    if (cid) {
      [["fiz", "Fiz"], ["talvez", "Talvez"], ["ignorar", "Ignorar"]].forEach(function (par) {
        var bt = el("button", "btn" + (m === par[0] ? " on" : ""), par[1]);
        bt.type = "button";
        bt.addEventListener("click", function () { marcar(cid, par[0]); });
        ac.appendChild(bt);
      });
    }
    b.appendChild(ac);
    c.appendChild(b);
    return c;
  }

  function desenharLista() {
    var lista = $("lista");
    lista.textContent = "";
    var vis = itens.filter(function (i) {
      if (filtro.fonte !== "todas" && i.fonte !== filtro.fonte) return false;
      if (filtro.lacunas && i.lacuna_br !== "ninguem") return false;
      var cid = idDe(i);
      var m = cid ? marcas[cid] : undefined;
      if (m === "ignorar" && !filtro.ignorados) return false;
      if (m === "fiz" && !filtro.fiz) return false;
      return true;
    });
    vis.sort(function (a, b) {
      if (filtro.ordem === "recentes") return (Date.parse(b.publicado_em) || 0) - (Date.parse(a.publicado_em) || 0);
      return (b.pontuacao || 0) - (a.pontuacao || 0);
    });
    var novos = vis.filter(ehNovo).length;
    $("contagem").textContent = vis.length + (vis.length === 1 ? " item" : " itens") +
      (novos ? " · " + novos + (novos === 1 ? " novo" : " novos") + " desde sua última visita" : "");
    if (!vis.length) { lista.appendChild(el("p", "vazio", "Nada por aqui com esses filtros.")); return; }
    vis.forEach(function (i) {
      try { lista.appendChild(card(i)); } catch (e) { /* um item ruim não derruba a página */ }
    });
  }

  function buscar(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(url + " " + r.status);
      return r.json();
    });
  }

  function iniciar() {
    carregarMarcas();
    carregarVisita();
    window.addEventListener("pagehide", salvarVisita);
    document.addEventListener("visibilitychange", function () { if (document.hidden) salvarVisita(); });
    filtro.lacunas = $("f-lacunas").checked;
    filtro.ignorados = $("f-ignorados").checked;
    filtro.fiz = $("f-fiz").checked;
    filtro.ordem = $("ordem").value || "quentes";
    $("f-lacunas").addEventListener("change", function (e) { filtro.lacunas = e.target.checked; desenharLista(); });
    $("f-ignorados").addEventListener("change", function (e) { filtro.ignorados = e.target.checked; desenharLista(); });
    $("f-fiz").addEventListener("change", function (e) { filtro.fiz = e.target.checked; desenharLista(); });
    $("ordem").addEventListener("change", function (e) { filtro.ordem = e.target.value; desenharLista(); });
    buscar("data/status.json").then(function (s) { status = s; }, function () { status = null; })
      .then(desenharTopo).catch(function () { /* topo é opcional */ });
    buscar("data/itens.json").then(function (d) {
      itens = Array.isArray(d) ? d.filter(function (i) { return i && typeof i === "object"; }).map(function (i) {
        if (!i.fonte || typeof i.fonte !== "string") i.fonte = "outra";
        return i;
      }) : [];
      desenharFontes();
      desenharLista();
    }).catch(function (e) {
      $("contagem").textContent = "Não consegui carregar os dados: " + (e && e.message ? e.message : e);
    });
  }
  iniciar();
})();
