(function () {
  "use strict";
  var ROTULOS = { youtube: "YouTube", reddit: "Reddit", itchio: "itch.io", tiktok: "TikTok", instagram: "Instagram" };
  var LACUNAS = {
    ninguem: "🇧🇷 ninguém fez ainda",
    pouco: "pouca coisa no BR",
    tem: "já tem no BR"
  };
  var itens = [], status = null, marcas = {};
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
    try { marcas = JSON.parse(localStorage.getItem("radar-marcas")) || {}; } catch (e) { marcas = {}; }
    if (typeof marcas !== "object" || Array.isArray(marcas)) marcas = {};
  }
  function salvarMarcas() {
    try { localStorage.setItem("radar-marcas", JSON.stringify(marcas)); } catch (e) { /* ignora */ }
  }
  function rotulo(f) { return ROTULOS[f] || String(f); }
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
    var ok = function () { var o = btn.textContent; btn.textContent = "Copiado!"; setTimeout(function () { btn.textContent = o; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(ok, function () { /* sem permissão */ });
    } else {
      var ta = el("textarea"); ta.value = texto; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); ok(); } catch (e) { /* ignora */ }
      document.body.removeChild(ta);
    }
  }

  function marcar(id, valor) {
    if (marcas[id] === valor) delete marcas[id]; else marcas[id] = valor;
    salvarMarcas();
    desenharLista();
  }

  function card(it) {
    var m = marcas[it.id];
    var c = el("article", "card" + (m ? " m-" + m : ""));
    var img = urlSegura(it.miniatura);
    if (img) {
      var im = el("img", "thumb"); im.src = img; im.alt = ""; im.loading = "lazy"; im.referrerPolicy = "no-referrer";
      im.addEventListener("error", function () { im.remove(); });
      c.appendChild(im);
    }
    var b = el("div", "corpo");
    var meta = el("div", "meta");
    meta.appendChild(el("span", "tag", rotulo(it.fonte)));
    if (LACUNAS[it.lacuna_br]) meta.appendChild(el("span", "tag lac-" + it.lacuna_br, LACUNAS[it.lacuna_br]));
    var quem = [it.autor, tempo(it.publicado_em)].filter(Boolean).join(" · ");
    if (quem) meta.appendChild(el("span", "", quem));
    b.appendChild(meta);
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
    [["fiz", "Fiz"], ["talvez", "Talvez"], ["ignorar", "Ignorar"]].forEach(function (par) {
      var bt = el("button", "btn" + (m === par[0] ? " on" : ""), par[1]);
      bt.type = "button";
      bt.addEventListener("click", function () { marcar(it.id, par[0]); });
      ac.appendChild(bt);
    });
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
      var m = marcas[i.id];
      if (m === "ignorar" && !filtro.ignorados) return false;
      if (m === "fiz" && !filtro.fiz) return false;
      return true;
    });
    vis.sort(function (a, b) {
      if (filtro.ordem === "recentes") return (Date.parse(b.publicado_em) || 0) - (Date.parse(a.publicado_em) || 0);
      return (b.pontuacao || 0) - (a.pontuacao || 0);
    });
    $("contagem").textContent = vis.length + (vis.length === 1 ? " item" : " itens");
    if (!vis.length) { lista.appendChild(el("p", "vazio", "Nada por aqui com esses filtros.")); return; }
    vis.forEach(function (i) { lista.appendChild(card(i)); });
  }

  function buscar(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(url + " " + r.status);
      return r.json();
    });
  }

  function iniciar() {
    carregarMarcas();
    $("f-lacunas").addEventListener("change", function (e) { filtro.lacunas = e.target.checked; desenharLista(); });
    $("f-ignorados").addEventListener("change", function (e) { filtro.ignorados = e.target.checked; desenharLista(); });
    $("f-fiz").addEventListener("change", function (e) { filtro.fiz = e.target.checked; desenharLista(); });
    $("ordem").addEventListener("change", function (e) { filtro.ordem = e.target.value; desenharLista(); });
    buscar("data/status.json").then(function (s) { status = s; }, function () { status = null; })
      .then(desenharTopo);
    buscar("data/itens.json").then(function (d) {
      itens = Array.isArray(d) ? d.filter(function (i) { return i && typeof i === "object"; }) : [];
      desenharFontes();
      desenharLista();
    }, function () {
      $("contagem").textContent = "Não consegui carregar os dados.";
    });
  }
  iniciar();
})();
