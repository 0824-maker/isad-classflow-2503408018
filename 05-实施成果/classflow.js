/* ===========================================================
   ClassFlow · 《信息系统分析与设计》课堂悬浮条
   功能：名单导入 / 考勤状态标记 / 选课名单.json 生成 · 弹幕 · 练习入口
   依赖：无（原生 JS）；样式见 style.css 末尾 ClassFlow 段
   =========================================================== */
(function(){
  "use strict";

  var STORE_KEY  = "isad_classflow_roster_v1";
  var SESSION_KEY = "isad_classflow_prompted_v1";
  var ROSTER_URL = "../%E9%80%89%E8%AF%BE%E5%90%8D%E5%8D%95.json";
  var REPO_FILE = "选课名单.json";
  var XLSX_LIB = "../vendor/xlsx.full.min.js";
  var DB_NAME = "isad-classflow";
  var GH_API = "https://api.github.com/repos/DSDH-Python/ISAD";
  var GH_BRANCH = "main";
  var GH_TOKEN_KEY = "isad_classflow_github_token_v1";
  var STATUS = ["正常", "请假", "缺勤", "迟到", "早退", "其他"];
  var STATUS_CODE = {"正常":"normal", "请假":"leave", "缺勤":"absent", "迟到":"late", "早退":"early", "其他":"other"};
  var SEEDS = [
    "欢迎来到《信息系统分析与设计》课堂",
    "ClassFlow 弹幕已开启，请文明发言",
    "有疑问可以课后在课程仓库提 Issue",
    "第 1—9 章实验共用同一项目主线",
    "记得保存学习进度与练习证据"
  ];

  var state = {
    roster: {课程:"信息系统分析与设计", 更新时间:"", 学生:[]},
    modal: null,
    lastFocus: null,
    toastTimer: null,
    danmakuOn: false,
    danmakuTimer: null,
    rosterView: {filter:"全部", keyword:""},
    xlsxPromise: null,
    githubToken: "",
    live: {dmStop:null, qStop:null, lastDm:0, lastQ:0, currentQ:0, dmList:[]}
  };

  function cloud(){ return window.ClassFlowCloud || null; }

  /* ---------------- 通用工具 ---------------- */
  function esc(v){
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function byId(id){ return document.getElementById(id); }
  function baseHref(){
    try { return decodeURIComponent(location.pathname).indexOf("html教材") > -1 ? "" : "../html教材/"; }
    catch(e){ return ""; }
  }
  function isHomepage(){
    return /index\.html$/.test(location.pathname) && decodeURIComponentSafe(location.pathname).indexOf("html教材") > -1;
  }
  function decodeURIComponentSafe(s){
    try { return decodeURIComponent(s); } catch(e){ return s; }
  }
  function toast(msg, type){
    var t = byId("cfToast");
    if(!t){
      t = document.createElement("div");
      t.id = "cfToast";
      t.className = "cf-toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = "cf-toast show" + (type ? " " + type : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function(){ t.className = "cf-toast"; }, 3200);
  }

  /* ---------------- 名单解析 ---------------- */
  function detectDelimiter(line){
    var s = String(line || "");
    var tabs = (s.match(/\t/g) || []).length;
    var commas = (s.match(/,/g) || []).length;
    var cn = (s.match(/，/g) || []).length;
    var semi = (s.match(/;/g) || []).length;
    var best = null, max = 0;
    if(tabs > max){ best = "\t"; max = tabs; }
    if(commas > max){ best = ","; max = commas; }
    if(cn > max){ best = "，"; max = cn; }
    if(semi > max){ best = ";"; max = semi; }
    return best;
  }
  function parseCsvLine(line){
    var out = [], cur = "", quoted = false;
    for(var i = 0; i < line.length; i++){
      var c = line.charAt(i);
      if(c === '"'){
        if(quoted && line.charAt(i + 1) === '"'){ cur += '"'; i++; }
        else quoted = !quoted;
      }else if(c === "," && !quoted){
        out.push(cur.trim()); cur = "";
      }else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function splitLine(line, delim){
    if(delim === null) return line.trim().split(/\s{2,}/).map(trim);
    if(delim === ",") return parseCsvLine(line);
    return line.split(delim).map(trim);
  }
  function pick(o, keys){
    for(var i = 0; i < keys.length; i++){
      var v = o[keys[i]];
      if(v !== undefined && v !== null && v !== "") return v;
    }
    return "";
  }
  function normalizeData(data){
    var arr = Array.isArray(data) ? data : ((data && (data.学生 || data.students || data.data)) || []);
    if(!Array.isArray(arr)) return [];
    return arr.map(function(o){
      return {
        序号: pick(o, ["序号", "no", "NO", "index", "order"]),
        学号: pick(o, ["学号", "studentId", "student_id", "sid", "id", "ID"]),
        姓名: pick(o, ["姓名", "name", "Name"]),
        专业: pick(o, ["专业", "major", "Major", "院系"]),
        状态: pick(o, ["状态", "status", "statusText"]),
        备注: pick(o, ["备注", "note", "remark"])
      };
    });
  }
  function parseRosterText(text){
    var t = String(text || "").trim();
    if(!t) return {header:[], rows:[], hasHeader:false};
    if(t.charAt(0) === "[" || t.charAt(0) === "{"){
      var data;
      try { data = JSON.parse(t); }
      catch(e){ throw new Error("JSON 解析失败：" + e.message); }
      var arr = normalizeData(data);
      if(!arr.length) throw new Error("JSON 中没有读到学生记录");
      var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
      return {
        header: keys,
        rows: arr.map(function(s){ return keys.map(function(k){ return s[k] || ""; }); }),
        hasHeader: true,
        json: true
      };
    }
    var lines = t.split(/\r?\n/).filter(function(l){ return l.trim(); });
    var delim = detectDelimiter(lines[0]);
    var matrix = lines.map(function(l){ return splitLine(l, delim); });
    var width = 0;
    matrix.forEach(function(r){ if(r.length > width) width = r.length; });
    if(width > 12) width = 12;
    matrix.forEach(function(r){ while(r.length < width) r.push(""); });
    var hasHeader = matrix[0].some(function(c){
      return /学号|姓名|专业|序号|student|name|major|^id$|^no\.?$/i.test(trim(c));
    });
    var header = hasHeader ? matrix[0].slice(0, width) : [];
    if(!hasHeader){ for(var i = 0; i < width; i++) header.push("第" + (i + 1) + "列"); }
    var rows = hasHeader ? matrix.slice(1) : matrix;
    return {header:header, rows:rows, hasHeader:hasHeader, delimiter:delim};
  }
  function guessMapping(parsed){
    var g = {};
    var patterns = {
      学号: /学号|student\s*id|^id$|^sno$|^no\./i,
      姓名: /姓名|名字|^name$/i,
      专业: /专业|major|院系/i,
      状态: /状态|考勤|status/i,
      备注: /备注|说明|note|remark/i,
      序号: /序号|^no\.?$|编号|index|序/i
    };
    ["学号", "姓名", "专业", "状态", "备注", "序号"].forEach(function(k){
      for(var i = 0; i < parsed.header.length; i++){
        if(g[k] === undefined && patterns[k].test(trim(parsed.header[i]))) g[k] = i;
      }
    });
    if(!parsed.hasHeader){
      if(parsed.header.length >= 4){ g.序号 = 0; g.学号 = 1; g.姓名 = 2; g.专业 = 3; }
      else if(parsed.header.length === 3){ g.学号 = 0; g.姓名 = 1; g.专业 = 2; }
      else if(parsed.header.length === 2){ g.学号 = 0; g.姓名 = 1; }
    }
    return g;
  }

  /* ---------------- 存取与 JSON ---------------- */
  function loadLocal(){
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      return data && Array.isArray(data.学生) ? data : null;
    } catch(e){ return null; }
  }
  function saveLocal(){
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.roster));
      return true;
    } catch(e){
      toast("本机存储不可用，状态可能无法保留", "warn");
      return false;
    }
  }
  function hasRoster(){ return state.roster.学生.length > 0; }
  function rosterJson(){
    return JSON.stringify({
      课程: state.roster.课程 || "信息系统分析与设计",
      更新时间: state.roster.更新时间 || "",
      学生: state.roster.学生.map(function(s){
        return {
          序号: Number(s.序号) || 0,
          学号: String(s.学号 || ""),
          姓名: String(s.姓名 || ""),
          专业: String(s.专业 || ""),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: String(s.备注 || "")
        };
      })
    }, null, 2);
  }
  function downloadJson(text){
    try {
      var blob = new Blob([text], {type:"application/json;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "选课名单.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }
  /* ---- 导出到仓库：绑定目录后可一键写入 ---- */
  function openDb(){
    return new Promise(function(resolve, reject){
      if(!window.indexedDB){ reject(new Error("浏览器不支持目录记忆")); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function(){ req.result.createObjectStore("settings"); };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error || new Error("数据库打开失败")); };
    });
  }
  function getRepoHandle(){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var req = db.transaction("settings", "readonly").objectStore("settings").get("repoDir");
        req.onsuccess = function(){ resolve(req.result || null); };
        req.onerror = function(){ reject(req.error); };
      });
    }).catch(function(){ return null; });
  }
  function setRepoHandle(handle){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put(handle, "repoDir");
        tx.oncomplete = function(){ resolve(true); };
        tx.onerror = function(){ reject(tx.error); };
      });
    }).catch(function(){ return false; });
  }
  function canWrite(handle){
    if(!handle || !handle.queryPermission) return Promise.resolve(false);
    return handle.queryPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function askWrite(handle){
    if(!handle || !handle.requestPermission) return Promise.resolve(false);
    return handle.requestPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function writeToDir(handle, text){
    return handle.getFileHandle(REPO_FILE, {create:true})
      .then(function(fh){ return fh.createWritable(); })
      .then(function(w){ return w.write(text).then(function(){ return w.close(); }); });
  }
  function updateRepoState(){
    var el = byId("cfRepoState");
    if(!el) return;
    if(!window.showDirectoryPicker){ el.textContent = "本地目录：当前浏览器不支持直接写入，可使用下载方式。"; return; }
    getRepoHandle().then(function(h){
      if(!h){ el.textContent = "本地目录：尚未绑定，点「写入本地目录」时选择 ISAD 仓库根目录。"; return; }
      canWrite(h).then(function(ok){
        el.textContent = ok ? "本地目录：已绑定，可一键写入 " + REPO_FILE + "。" : "本地目录：已绑定，写入时会请求重新授权。";
      });
    });
  }
  function saveToRepo(forcePick){
    var text = rosterJson();
    if(!hasRoster()){ openImport(); return; }
    if(!window.showDirectoryPicker){
      downloadJson(text);
      toast("当前浏览器不支持直接写入目录，已下载 " + REPO_FILE);
      return;
    }
    getRepoHandle().then(function(handle){
      if(forcePick || !handle) return null;
      return canWrite(handle).then(function(ok){
        if(ok) return handle;
        return askWrite(handle).then(function(ok2){ return ok2 ? handle : null; });
      });
    }).then(function(handle){
      if(handle) return handle;
      return window.showDirectoryPicker({id:"isad-repo", mode:"readwrite"}).then(function(picked){
        return setRepoHandle(picked).then(function(){ return picked; });
      });
    }).then(function(handle){
      if(!handle) return;
      return writeToDir(handle, text).then(function(){
        toast("已写入仓库目录：" + REPO_FILE);
        updateRepoState();
      });
    }).catch(function(e){
      if(e && e.name === "AbortError"){ toast("已取消导出", "warn"); return; }
      downloadJson(text);
      toast("直接写入失败，已改为下载 JSON", "warn");
    });
  }
  function loadXlsxLib(){
    if(window.XLSX) return Promise.resolve(window.XLSX);
    if(state.xlsxPromise) return state.xlsxPromise;
    state.xlsxPromise = new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = XLSX_LIB;
      s.onload = function(){ window.XLSX ? resolve(window.XLSX) : reject(new Error("解析库未就绪")); };
      s.onerror = function(){ state.xlsxPromise = null; reject(new Error("解析库加载失败")); };
      document.head.appendChild(s);
    });
    return state.xlsxPromise;
  }
  function loadFromRepo(silent){
    return fetch(ROSTER_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(data){
        var arr = normalizeData(data);
        if(!arr.length) throw new Error("仓库名单为空");
        state.roster.学生 = arr.map(function(s, i){
          return {
            序号: s.序号 || (i + 1),
            学号: trim(s.学号),
            姓名: trim(s.姓名),
            专业: trim(s.专业),
            状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
            备注: trim(s.备注)
          };
        });
        state.roster.更新时间 = (data && data.更新时间) || new Date().toLocaleString("zh-CN");
        saveLocal();
        refreshRosterRows();
        if(!silent) toast("已从仓库载入 " + arr.length + " 人");
        return arr.length;
      })
      .catch(function(e){
        if(!silent) toast("读取仓库名单失败：" + e.message, "warn");
        throw e;
      });
  }

  /* ---------------- 上传到线上仓库（GitHub Contents API） ---------------- */
  function toBase64(str){
    if(window.TextEncoder){
      var bytes = new TextEncoder().encode(str), bin = "";
      for(var i = 0; i < bytes.length; i += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }
  function ghHeaders(token){
    return {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    };
  }
  function ghPath(){ return encodeURIComponent(REPO_FILE); }
  function getOnlineSha(token){
    return fetch(GH_API + "/contents/" + ghPath() + "?ref=" + GH_BRANCH, {headers:ghHeaders(token)})
      .then(function(r){
        if(r.status === 200) return r.json().then(function(j){ return j.sha || null; });
        if(r.status === 404) return null;
        if(r.status === 401) throw new Error("令牌无效或已过期");
        if(r.status === 403) throw new Error("没有访问权限或请求过于频繁");
        throw new Error("HTTP " + r.status);
      });
  }
  function putOnline(token, text, sha){
    var payload = {message:"ClassFlow: 更新选课名单", content:toBase64(text), branch:GH_BRANCH};
    if(sha) payload.sha = sha;
    return fetch(GH_API + "/contents/" + ghPath(), {
      method:"PUT", headers:ghHeaders(token), body:JSON.stringify(payload)
    }).then(function(r){
      return r.json().then(function(j){
        var failed = (typeof r.status === "number") ? (r.status >= 400) : !r.ok;
        if(failed) throw new Error(j.message || ("HTTP " + (r.status || "")));
        return j;
      });
    });
  }
  function getToken(){
    if(state.githubToken) return state.githubToken;
    try { return sessionStorage.getItem(GH_TOKEN_KEY) || ""; } catch(e){ return ""; }
  }
  function openUploadModal(){
    var token = getToken();
    var body =
      '<p class="cf-sub">将当前名单直接提交到线上仓库 <code>DSDH-Python/ISAD</code> → <code>' + REPO_FILE + '</code>（<code>' + GH_BRANCH + '</code> 分支）。</p>' +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfToken" autocomplete="off" spellcheck="false" placeholder="个人访问令牌(仅本地演示用)" value="' + esc(token) + '">' +
      '</label>' +
      '<label class="cf-check"><input type="checkbox" id="cfRememberToken"' + (token ? " checked" : "") + '> 本次会话记住令牌（只存于浏览器会话，不写入本地文件）</label>' +
      '<p class="cf-sub">令牌需对该仓库有 Contents 写权限：经典 token 勾选 <code>repo</code>；fine-grained token 授予该仓库 <code>Contents: write</code>。' +
        '<a href="https://github.com/settings/tokens/new?scopes=repo&description=ISAD%20ClassFlow" target="_blank" rel="noopener noreferrer">创建令牌 →</a></p>' +
      '<p class="cf-sub" id="cfUploadStatus">令牌只用于调用 GitHub API，不会随名单内容上传。</p>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="doUpload">上传并提交</button>';
    openModal("上传到线上仓库", body, foot);
  }
  function performUpload(){
    var input = byId("cfToken");
    var token = input ? input.value.trim() : "";
    if(!token){ toast("请输入 GitHub 令牌", "warn"); return; }
    state.githubToken = token;
    try {
      if(byId("cfRememberToken").checked) sessionStorage.setItem(GH_TOKEN_KEY, token);
      else sessionStorage.removeItem(GH_TOKEN_KEY);
    } catch(e){}
    var status = byId("cfUploadStatus");
    status.textContent = "正在检查线上文件…";
    var text = rosterJson();
    getOnlineSha(token).then(function(sha){
      status.textContent = "正在提交到 GitHub…";
      return putOnline(token, text, sha);
    }).then(function(res){
      var url = res.html_url || ("https://github.com/DSDH-Python/ISAD/blob/" + GH_BRANCH + "/" + ghPath());
      status.innerHTML = '✓ 已上传并提交 · <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">查看线上文件 →</a>';
      status.className = "cf-sub cf-ok-inline";
      toast("已上传到线上仓库");
    }).catch(function(e){
      var msg = (e && e.message) || "未知错误";
      if(msg.indexOf("fetch") > -1 || msg.indexOf("Failed") > -1) msg = "网络请求失败，请检查网络后重试";
      status.textContent = "上传失败：" + msg;
      status.className = "cf-sub";
      toast("上传失败：" + msg, "warn");
    });
  }

  /* ---------------- 悬浮条 ---------------- */
  function initDock(){
    if(byId("cfDock")) return;
    var dock = document.createElement("aside");
    dock.id = "cfDock";
    dock.className = "cf-dock";
    dock.setAttribute("aria-label", "ClassFlow 课堂工具");
    dock.innerHTML =
      '<div class="cf-tools" id="cfTools" hidden>' +
        '<button type="button" class="cf-tool" data-cf="roster"><span class="cf-ico">名</span><span>名单</span></button>' +
        '<button type="button" class="cf-tool" data-cf="live"><span class="cf-ico">互</span><span>互动</span></button>' +
        '<button type="button" class="cf-tool" data-cf="danmaku" aria-pressed="false"><span class="cf-ico">弹</span><span>弹幕</span></button>' +
        '<button type="button" class="cf-tool" data-cf="practice"><span class="cf-ico">练</span><span>练习</span></button>' +
        '<button type="button" class="cf-tool" data-cf="export" title="上传到线上仓库（GitHub）"><span class="cf-ico">云</span><span>上传</span></button>' +
        '<button type="button" class="cf-tool" data-cf="insight" title="课堂学情看板：课程情况与个人状态可视化"><span class="cf-ico">情</span><span>学情</span></button>' +
      '</div>' +
      '<button type="button" class="cf-toggle" id="cfToggle" aria-expanded="false" aria-controls="cfTools" aria-label="展开 ClassFlow 课堂工具">' +
        '<span class="cf-mark">CF</span><span class="cf-name">ClassFlow</span><span class="cf-arrow" aria-hidden="true">›</span>' +
      '</button>';
    document.body.appendChild(dock);

    byId("cfToggle").addEventListener("click", function(){
      var tools = byId("cfTools");
      var open = tools.hidden;
      tools.hidden = !open;
      dock.classList.toggle("open", open);
      this.setAttribute("aria-expanded", String(open));
      this.setAttribute("aria-label", (open ? "收起" : "展开") + " ClassFlow 课堂工具");
      if(open && !hasRoster() && isHomepage()){
        var prompted = false;
        try { prompted = sessionStorage.getItem(SESSION_KEY) === "1"; } catch(e){}
        if(!prompted){
          try { sessionStorage.setItem(SESSION_KEY, "1"); } catch(e){}
          openImport();
        }
      }
    });

    dock.addEventListener("click", function(e){
      var btn = e.target.closest ? e.target.closest(".cf-tool") : null;
      if(!btn) return;
      var action = btn.getAttribute("data-cf");
      if(action === "roster"){ hasRoster() ? openRoster() : openImport(); }
      else if(action === "live") openLiveEntry();
      else if(action === "danmaku") toggleDanmaku(btn);
      else if(action === "practice") openPractice();
      else if(action === "export") openUploadModal();
      else if(action === "insight") openInsight();
    });
  }

  /* ---------------- 弹窗 ---------------- */
  function ensureModal(){
    if(state.modal) return state.modal;
    var m = document.createElement("div");
    m.className = "cf-modal";
    m.id = "cfModal";
    m.hidden = true;
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "cfModalTitle");
    m.innerHTML =
      '<div class="cf-modal-card">' +
        '<header class="cf-modal-head"><h3 class="cf-modal-title" id="cfModalTitle"></h3>' +
        '<button type="button" class="cf-modal-close" data-cf-modal="close" aria-label="关闭弹窗">×</button></header>' +
        '<div class="cf-modal-body"></div><footer class="cf-modal-foot"></footer>' +
      '</div>';
    document.body.appendChild(m);
    state.modal = m;
    m.addEventListener("click", function(e){
      if(e.target === m) closeModal();
    });
    m.querySelector(".cf-modal-close").addEventListener("click", closeModal);
    document.addEventListener("keydown", function(e){
      if(!state.modal || state.modal.hidden) return;
      if(e.key === "Escape"){ closeModal(); return; }
      if(e.key !== "Tab") return;
      var f = state.modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]');
      if(!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    });
    return m;
  }
  function wireFoot(){
    var foot = state.modal.querySelector(".cf-modal-foot");
    function handle(e){
      var b = e.target.closest ? e.target.closest("[data-cf-modal]") : null;
      if(!b) return;
      var a = b.getAttribute("data-cf-modal");
      if(a === "close") closeModal();
      else if(a === "liveEnter") enterLive();
      else if(a === "liveSwitch"){ cloud().clearIdentity(); stopLiveSync(); closeModal(); openLiveEntry(); }
      else if(a === "livePublish"){
        var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer");
        if(!stem || !stem.value.trim()){ toast("请输入题干", "warn"); return; }
        var list = opts.value.split(/\r?\n/).map(function(x){ return x.trim(); }).filter(Boolean);
        if(list.length < 2){ toast("至少填写两个选项", "warn"); return; }
        cloud().publishQuestion({stem:stem.value, options:list, answer_index:ans.value}).then(function(){
          toast("题目已发布给学生端"); stem.value = ""; opts.value = ""; refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      else if(a === "liveSend") sendLive();
      else if(a === "liveBack") openTeacherPanel(liveIdentity());
      else if(a === "save") openUploadModal();
      else if(a === "doUpload") performUpload();
      else if(a === "localSave") saveToRepo();
      else if(a === "download"){ downloadJson(rosterJson()); toast("已下载 选课名单.json"); }
      else if(a === "roster") openRoster();
      else if(a === "import") openImport();
      else if(a === "reload") loadFromRepo(false).catch(function(){});
      else if(a === "rebind") saveToRepo(true);  /* 本地目录备用路径 */
      else if(a === "send"){
        var input = byId("cfDanmakuText");
        if(input && input.value.trim()){ shoot(input.value.trim()); input.value = ""; input.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
      else if(a === "stop"){
        var dockBtn = document.querySelector('#cfDock [data-cf="danmaku"]');
        closeModal();
        toggleDanmaku(dockBtn);
      }
      else if(a === "clear"){
        if(confirm("确定清空本机名单吗？仓库中的 JSON 文件不会被删除。")){
          state.roster.学生 = [];
          state.roster.更新时间 = "";
          saveLocal();
          closeModal();
          toast("名单已清空");
        }
      }
    }
    foot.onclick = handle;
    var mb = state.modal.querySelector(".cf-modal-body");
    if(mb) mb.addEventListener("click", handle);
  }
  function openModal(title, bodyHtml, footHtml){
    var m = ensureModal();
    state.lastFocus = document.activeElement;
    m.querySelector(".cf-modal-title").textContent = title;
    var oldBody = m.querySelector(".cf-modal-body");
    var freshBody = oldBody.cloneNode(false);
    oldBody.parentNode.replaceChild(freshBody, oldBody);
    freshBody.innerHTML = bodyHtml;
    m.querySelector(".cf-modal-foot").innerHTML = footHtml || "";
    m.hidden = false;
    document.body.classList.add("cf-lock");
    wireFoot();
    var f = m.querySelector(".cf-modal-body button, .cf-modal-body input, .cf-modal-body textarea, .cf-modal-body select");
    if(f) f.focus();
    return m;
  }
  function closeModal(){
    if(!state.modal || state.modal.hidden) return;
    state.modal.hidden = true;
    document.body.classList.remove("cf-lock");
    if(state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
    state.lastFocus = null;
  }

  /* ---------------- 导入名单 ---------------- */
  function openImport(){
    var body =
      '<p class="cf-sub">支持 Excel 复制粘贴（制表符分隔）、<b>.xls / .xlsx</b> 工作簿、CSV / TSV / TXT / JSON 文件；首行可以是表头。导入后生成 <code>选课名单.json</code>。</p>' +
      '<label class="cf-field"><span>粘贴名单</span><textarea id="cfInput" rows="8" spellcheck="false" placeholder="序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea></label>' +
      '<label class="cf-field"><span>或选择文件（.xls / .xlsx / .csv / .tsv / .txt / .json）</span><input type="file" id="cfFile" accept=".xls,.xlsx,.csv,.tsv,.txt,.json,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<div id="cfPreview" class="cf-preview" hidden></div>';
    var foot =
      '<label class="cf-check"><input type="radio" name="cfMode" value="replace" checked> 替换现有名单</label>' +
      '<label class="cf-check"><input type="radio" name="cfMode" value="append"' + (hasRoster() ? "" : " disabled") + '> 追加到现有名单</label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" id="cfParse">解析并预览</button>';
    var m = openModal("导入选课名单", body, foot);
    updateRepoState();

    byId("cfFile").addEventListener("change", function(e){
      var file = e.target.files && e.target.files[0];
      if(!file) return;
      var name = file.name.toLowerCase();
      var reader = new FileReader();
      if(/\.(xls|xlsx)$/.test(name)){
        reader.onload = function(){
          loadXlsxLib().then(function(XLSX){
            var wb = XLSX.read(new Uint8Array(reader.result), {type:"array"});
            var sheet = wb.SheetNames[0];
            if(!sheet) throw new Error("工作簿中没有工作表");
            var csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheet], {blankrows:false});
            byId("cfInput").value = csv;
            toast("已读取工作表“" + sheet + "”，请点击“解析并预览”");
          }).catch(function(err){
            toast("Excel 读取失败：" + err.message + "；可另存为 CSV 后导入", "warn");
          });
        };
        reader.onerror = function(){ toast("文件读取失败", "warn"); };
        reader.readAsArrayBuffer(file);
        return;
      }
      reader.onload = function(){ byId("cfInput").value = String(reader.result || ""); toast("文件已读入，请点击“解析并预览”"); };
      reader.onerror = function(){ toast("文件读取失败", "warn"); };
      reader.readAsText(file, "UTF-8");
    });
    byId("cfParse").addEventListener("click", function(){
      var text = byId("cfInput").value;
      if(!text.trim()){ toast("请先粘贴名单或选择文件", "warn"); return; }
      var parsed;
      try { parsed = parseRosterText(text); }
      catch(err){ toast(err.message, "warn"); return; }
      if(!parsed.rows.length){ toast("没有读到数据行", "warn"); return; }
      renderPreview(parsed);
    });
  }
  // A1 改进：逐行校验（重复学号 / 非法学号 / 原始行号），供预览与导入共用
  function analyzeRosterRows(parsed, mapping){
    var firstSeen = {};
    var base = parsed.hasHeader ? 2 : 1;
    return parsed.rows.map(function(row, i){
      var lineNo = i + base;
      var sid = mapping.学号 !== undefined ? trim(row[mapping.学号]) : "";
      var name = mapping.姓名 !== undefined ? trim(row[mapping.姓名]) : "";
      var issue = "";
      if(!sid && !name){ issue = "空行"; }
      else if(sid && !/^\d{8,12}$/.test(sid)){ issue = "非法学号"; }
      else if(sid && firstSeen[sid]){ issue = "与第 " + firstSeen[sid] + " 行重复"; }
      else if(sid){ firstSeen[sid] = lineNo; }
      return {lineNo: lineNo, sid: sid, name: name, issue: issue, row: row};
    });
  }
  function renderPreview(parsed){
    var box = byId("cfPreview");
    if(!box) return;
    var guess = guessMapping(parsed);
    var analysis = analyzeRosterRows(parsed, guess);
    var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
    var selects = parsed.header.map(function(h, i){
      return '<select data-col="' + i + '" aria-label="第' + (i + 1) + '列映射">' +
        '<option value="">不使用</option>' +
        keys.map(function(k){ return '<option value="' + k + '"' + (guess[k] === i ? " selected" : "") + '>' + k + "</option>"; }).join("") +
        "</select>";
    }).join("");
    var head = "<tr>" + selects + "<th>校验</th></tr><tr>" + parsed.header.map(function(h){ return "<th>" + esc(h) + "</th>"; }).join("") + "<th>行号 / 提示</th></tr>";
    var body = analysis.slice(0, 8).map(function(a){
      var flag = a.issue
        ? '<span style="color:#c0392b;font-weight:700">' + esc(a.issue) + "</span>"
        : '<span style="color:#1F6B5C">通过</span>';
      var bg = a.issue ? ' style="background:#fdecea"' : "";
      return "<tr" + bg + ">" + a.row.map(function(c){ return "<td>" + esc(c) + "</td>"; }).join("") +
        "<td>第 " + a.lineNo + " 行 · " + flag + "</td></tr>";
    }).join("");
    var dupN = 0, badN = 0;
    analysis.forEach(function(a){
      if(a.issue.indexOf("重复") > -1) dupN++;
      else if(a.issue === "非法学号") badN++;
    });
    box.innerHTML =
      '<div class="cf-preview-head">识别到 ' + parsed.rows.length + " 行 · 重复学号 " + dupN + " 行 / 非法学号 " + badN + " 行 · 请在第一行下拉框确认列对应关系（下方预览前 8 行，重复与非法行已高亮）</div>" +
      '<div class="cf-table-scroll"><table class="cf-table cf-preview-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>" +
      '<button type="button" class="cf-btn" id="cfConfirm">确认导入</button>';
    box.hidden = false;
    byId("cfConfirm").addEventListener("click", function(){ confirmImport(parsed); });
    box.scrollIntoView({behavior:"smooth", block:"nearest"});
  }
  function confirmImport(parsed){
    var mapping = {};
    var sels = byId("cfPreview").querySelectorAll("select[data-col]");
    Array.prototype.forEach.call(sels, function(s){
      if(s.value) mapping[s.value] = parseInt(s.getAttribute("data-col"), 10);
    });
    if(mapping.学号 === undefined && mapping.姓名 === undefined){
      toast("请至少指定“学号”或“姓名”列", "warn"); return;
    }
    var mode = "replace";
    var checked = document.querySelector('input[name="cfMode"]:checked');
    if(checked) mode = checked.value;
    if(mode === "append" && !hasRoster()) mode = "replace";

    var list = mode === "append" ? state.roster.学生.slice() : [];
    var seen = {};
    list.forEach(function(s){ if(s.学号) seen[String(s.学号)] = true; });
    var analysis = analyzeRosterRows(parsed, mapping);
    var added = 0, dupSkip = 0, badSkip = 0, emptySkip = 0;
    analysis.forEach(function(a){
      if(a.issue === "空行"){ emptySkip++; return; }
      if(a.issue === "非法学号"){ badSkip++; return; }
      if(a.issue.indexOf("重复") > -1){ dupSkip++; return; }
      if(a.sid && seen[a.sid]){ dupSkip++; return; }
      var row = a.row;
      var rawStatus = mapping.状态 !== undefined ? trim(row[mapping.状态]) : "";
      var major = mapping.专业 !== undefined ? trim(row[mapping.专业]) : "";
      var remark = mapping.备注 !== undefined ? trim(row[mapping.备注]) : "";
      var no = mapping.序号 !== undefined ? trim(row[mapping.序号]) : "";
      list.push({
        序号: no || (list.length + 1),
        学号: a.sid || ("—" + (list.length + 1)),
        姓名: a.name || "（未填）",
        专业: major || "未填写",
        状态: STATUS.indexOf(rawStatus) > -1 ? rawStatus : "正常",
        备注: remark
      });
      if(a.sid) seen[a.sid] = true;
      added++;
    });
    var skipped = dupSkip + badSkip + emptySkip;
    if(!added){ toast("没有可导入的有效行，请检查列映射", "warn"); return; }
    list.forEach(function(s, i){ s.序号 = i + 1; });
    state.roster.学生 = list;
    state.roster.更新时间 = new Date().toLocaleString("zh-CN");
    saveLocal();
    var json = rosterJson();
    downloadJson(json);
    showImportSuccess(added, json, {dup: dupSkip, bad: badSkip, empty: emptySkip, skipped: skipped});
  }
  function showImportSuccess(added, json, summary){
    var m = state.modal;
    m.querySelector(".cf-modal-title").textContent = "导入完成";
    var sumHtml = summary
      ? '<p class="cf-sub"><b>成功 ' + added + " 行 / 跳过 " + summary.skipped + " 行</b>" +
        "（重复学号 " + summary.dup + " · 非法学号 " + summary.bad + " · 空行 " + summary.empty + "）</p>"
      : "";
    m.querySelector(".cf-modal-body").innerHTML =
      '<div class="cf-ok"><b>✓ 已导入 ' + added + " 条记录</b>" + sumHtml +
      "<p>已生成 <code>选课名单.json</code>，包含序号、学号、姓名、专业（另含状态、备注），并自动下载了一份。</p>" +
      '<p class="cf-sub">点击下方「上传到线上仓库」，用有写权限的 GitHub 令牌即可把 <code>选课名单.json</code> 直接提交到线上仓库；也可写入本地目录或下载后手动提交。</p></div>' +
      '<pre class="cf-json-preview">' + esc(json.slice(0, 1200)) + (json.length > 1200 ? "\n…" : "") + "</pre>";
    m.querySelector(".cf-modal-foot").innerHTML =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">重新下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="roster">查看全班名单</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    wireFoot();
  }

  /* ---------------- 全班名单与考勤状态 ---------------- */
  function statsHtml(){
    var c = {全部:state.roster.学生.length};
    STATUS.forEach(function(s){ c[s] = 0; });
    state.roster.学生.forEach(function(s){
      var k = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      c[k]++;
    });
    var keys = ["全部"].concat(STATUS);
    return '<div class="cf-stats">' + keys.map(function(k){
      return '<span class="cf-stat">' + k + " <b>" + c[k] + "</b></span>";
    }).join("") + "</div>";
  }
  function rowsHtml(){
    var kw = state.rosterView.keyword.toLowerCase();
    var filter = state.rosterView.filter;
    var rows = [];
    state.roster.学生.forEach(function(s, i){
      if(filter !== "全部" && (STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常") !== filter) return;
      var hay = [s.序号, s.学号, s.姓名, s.专业, s.备注].join(" ").toLowerCase();
      if(kw && hay.indexOf(kw) < 0) return;
      rows.push({i:i, s:s});
    });
    if(!rows.length) return '<tr><td colspan="6" class="cf-empty">没有符合条件的学生</td></tr>';
    return rows.map(function(r){
      var s = r.s, st = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      return "<tr>" +
        "<td>" + esc(s.序号) + "</td>" +
        "<td>" + esc(s.学号) + "</td>" +
        "<td><b>" + esc(s.姓名) + "</b></td>" +
        "<td>" + esc(s.专业) + "</td>" +
        '<td><select class="cf-status cf-s-' + STATUS_CODE[st] + '" data-status="' + r.i + '" aria-label="' + esc(s.姓名) + '的考勤状态">' +
          STATUS.map(function(k){ return '<option value="' + k + '"' + (k === st ? " selected" : "") + ">" + k + "</option>"; }).join("") +
        "</select></td>" +
        '<td><input class="cf-remark" data-remark="' + r.i + '" value="' + esc(s.备注) + '" placeholder="备注" aria-label="' + esc(s.姓名) + '的备注"></td>' +
      "</tr>";
    }).join("");
  }
  function refreshRosterRows(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var body = m.querySelector(".cf-modal-body");
    var tbody = byId("cfRosterRows");
    if(!body || !tbody) return;
    tbody.innerHTML = rowsHtml();
    var stats = byId("cfStats");
    if(stats) stats.innerHTML = statsHtml();
    Array.prototype.forEach.call(body.querySelectorAll(".cf-chip"), function(chip){
      chip.classList.toggle("on", chip.getAttribute("data-filter") === state.rosterView.filter);
    });
  }
  function openRoster(){
    state.rosterView = {filter:"全部", keyword:""};
    var body =
      '<div id="cfStats">' + statsHtml() + "</div>" +
      '<div class="cf-toolbar"><input id="cfSearch" class="cf-search" type="search" placeholder="搜索学号 / 姓名 / 专业" aria-label="搜索名单">' +
      '<div class="cf-chips">' + ["全部"].concat(STATUS).map(function(k){
        return '<button type="button" class="cf-chip' + (k === "全部" ? " on" : "") + '" data-filter="' + k + '">' + k + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
        "<th>序号</th><th>学号</th><th>姓名</th><th>专业</th><th>状态</th><th>备注</th>" +
      "</tr></thead><tbody id=\"cfRosterRows\">" + rowsHtml() + "</tbody></table></div>" +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<p class="cf-sub">状态与备注保存在本机浏览器；上传到线上仓库后全班可见。更新时间：' + esc(state.roster.更新时间 || "—") + "</p>";
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="rebind">换本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="reload">从仓库载入</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="import">重新导入</button>' +
      '<button type="button" class="cf-btn danger" data-cf-modal="clear">清空名单</button>';
    var m = openModal("全班名单 · 考勤标记", body, foot);
    updateRepoState();
    var mb = m.querySelector(".cf-modal-body");
    mb.addEventListener("input", function(e){
      if(e.target.id === "cfSearch"){
        state.rosterView.keyword = e.target.value.trim();
        refreshRosterRows();
      }
      if(e.target.matches && e.target.matches("[data-remark]")){
        var i = parseInt(e.target.getAttribute("data-remark"), 10);
        if(state.roster.学生[i]){
          state.roster.学生[i].备注 = e.target.value;
          state.roster.更新时间 = new Date().toLocaleString("zh-CN");
          saveLocal();
        }
      }
    });
    mb.addEventListener("change", function(e){
      if(!e.target.matches || !e.target.matches("[data-status]")) return;
      var i = parseInt(e.target.getAttribute("data-status"), 10);
      var s = state.roster.学生[i];
      if(!s) return;
      s.状态 = e.target.value;
      s.备注 = s.备注 || "";
      state.roster.更新时间 = new Date().toLocaleString("zh-CN");
      saveLocal();
      e.target.className = "cf-status cf-s-" + (STATUS_CODE[s.状态] || "other");
      refreshRosterRows();
      toast(s.姓名 + " 已标记为“" + s.状态 + "”");
    });
    mb.addEventListener("click", function(e){
      var chip = e.target.closest ? e.target.closest("[data-filter]") : null;
      if(!chip) return;
      state.rosterView.filter = chip.getAttribute("data-filter");
      refreshRosterRows();
    });
  }

  /* ---------------- 云端师生互动 ---------------- */
  function hasCloud(){ return !!cloud(); }
  function liveIdentity(){ return hasCloud() ? cloud().getIdentity() : null; }

  function openLiveEntry(){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var id = liveIdentity();
    if(id){ openLivePanel(); return; }
    var body =
      '<p class="cf-sub">输入课堂号与昵称即可进入；同一课堂号内学生弹幕与答题实时汇聚到教师端（约 2 秒同步）。</p>' +
      '<label class="cf-field"><span>身份</span><select id="cfLiveRole">' +
        '<option value="student">学生（发弹幕 / 答题）</option>' +
        '<option value="teacher">教师（发布题目 / 管理弹幕）</option>' +
      '</select></label>' +
      '<label class="cf-field"><span>课堂号</span><input id="cfLiveRoom" type="text" maxlength="24" value="' + esc(cloud().config.defaultRoom) + '" placeholder="ISAD"></label>' +
      '<label class="cf-field"><span>昵称 / 姓名</span><input id="cfLiveName" type="text" maxlength="40" placeholder="例如：张三"></label>' +
      '<div id="cfTeacherGate" hidden>' +
        '<label class="cf-field"><span>教师口令（哈希校验）</span><input id="cfTeacherCode" type="password" autocomplete="off" placeholder="口令以 SHA-256 校验，源码不含明文"></label>' +
        '<label class="cf-field"><span>一次性课堂码</span><input id="cfOneTimeCode" type="text" maxlength="12" autocomplete="off" placeholder="6–12 位字母数字，进入后失效"></label>' +
        '<p class="cf-sub">安全边界：口令以哈希校验，源码与控制台不含明文；课堂码一次性使用。本机制提升攻击成本，但浏览器端校验不等于强鉴权，正式部署须由服务端签发短期令牌。</p></div>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveEnter">进入课堂</button>';
    openModal("进入课堂互动", body, foot);
    var role = byId("cfLiveRole");
    role.addEventListener("change", function(){ byId("cfTeacherGate").hidden = role.value !== "teacher"; });
  }
  function enterLive(){
    var role = byId("cfLiveRole").value;
    var room = byId("cfLiveRoom").value.trim();
    var name = byId("cfLiveName").value.trim();
    if(!name){ toast("请输入昵称", "warn"); return; }
    function proceed(){
      cloud().setIdentity(role, room, name);
      startLiveSync();
      openLivePanel();
      toast("已进入课堂：" + (room || cloud().config.defaultRoom));
    }
    if(role === "teacher"){
      // A3 改进：异步 SHA-256 哈希校验（Promise），不再明文比对
      var pw = byId("cfTeacherCode").value;
      var otc = byId("cfOneTimeCode").value;
      Promise.resolve(cloud().checkTeacherCode(pw)).then(function(ok){
        if(!ok){ toast("教师口令不正确", "warn"); return false; }
        if(!cloud().checkOneTimeCode || !cloud().checkOneTimeCode(otc)){
          toast("一次性课堂码无效（需 6–12 位字母数字）", "warn"); return false;
        }
        return true;
      }).then(function(ok){ if(ok) proceed(); });
      return;
    }
    proceed();
  }
  function stopLiveSync(){
    if(state.live.dmStop){ state.live.dmStop(); state.live.dmStop = null; }
    if(state.live.qStop){ state.live.qStop(); state.live.qStop = null; }
  }
  function startLiveSync(){
    stopLiveSync();
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    state.live.lastDm = 0;
    state.live.lastQ = 0;
    state.live.dmStop = cloud().poll(function(){
      return cloud().fetchDanmaku(state.live.lastDm).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){
          state.live.lastDm = Math.max(state.live.lastDm, r.id);
          if(r.visible !== false && (id.role === "teacher" || r.nickname !== id.nickname)) shoot(r.content);
        });
        if(id.role === "teacher") refreshTeacherList();
      });
    }, null, function(degraded){
      // A2 改进：连续失败降级提示 / 恢复提示
      if(degraded) toast("互动同步连续失败，已暂停自动刷新；窗口重新可见将补拉", "warn");
      else toast("互动同步已恢复");
    });
    state.live.qStop = cloud().poll(function(){
      return cloud().fetchQuestions(state.live.lastQ).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){ state.live.lastQ = Math.max(state.live.lastQ, r.id); });
        if(id.role === "student") showIncomingQuestion(rows[rows.length - 1]);
        else refreshTeacherList();
      });
    }, null, function(degraded){
      if(degraded) toast("题目同步连续失败，已暂停自动刷新；窗口重新可见将补拉", "warn");
    });
  }
  function refreshTeacherList(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var box = byId("cfLiveDmList");
    if(box){
      cloud().fetchDanmaku(0, 100).then(function(rows){
        box.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
            '<span class="cf-dm-text">' + esc(r.content) + "</span>" +
            (r.visible !== false ? '<button type="button" class="cf-dm-hide" data-hide="' + r.id + '">隐藏</button>' : '<span class="cf-dm-hidden">已隐藏</span>') +
            "</div>";
        }).join("") : '<div class="cf-empty">暂无弹幕</div>';
      }).catch(function(){});
    }
    var qbox = byId("cfLiveQuestionList");
    if(qbox){
      cloud().fetchQuestions(0).then(function(rows){
        qbox.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          var opts = parseOptions(r.options);
          return '<div class="cf-q-row"><b>#' + r.id + " " + esc(r.stem) + "</b>" +
            '<span class="cf-sub">' + opts.map(function(o, i){ return "ABCD"[i] + ". " + esc(o); }).join(" · ") + "</span>" +
            '<button type="button" class="cf-btn ghost" data-stats="' + r.id + '">答题统计</button>' +
            '<button type="button" class="cf-btn ghost" data-withdraw="' + r.id + '">撤回</button></div>';
        }).join("") : '<div class="cf-empty">暂无已发布题目</div>';
      }).catch(function(){});
    }
  }
  function parseOptions(raw){
    if(Array.isArray(raw)) return raw;
    try { var a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch(e){ return []; }
  }
  function openLivePanel(){
    var id = liveIdentity();
    if(!id) return openLiveEntry();
    if(id.role === "teacher") openTeacherPanel(id);
    else openStudentPanel(id);
  }
  function openTeacherPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<h4 class="cf-h4">发布随堂题</h4>' +
      '<label class="cf-field"><span>题干</span><textarea id="cfQStem" rows="2" maxlength="500" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea></label>' +
      '<label class="cf-field"><span>选项（每行一个，A/B/C/D）</span><textarea id="cfQOpts" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea></label>' +
      '<label class="cf-field"><span>正确答案</span><select id="cfQAnswer"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="livePublish">发布题目</button>' +
      '<h4 class="cf-h4">弹幕管理</h4><div id="cfLiveDmList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">已发布题目</h4><div id="cfLiveQuestionList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("课堂互动 · 教师端", body, foot);
    refreshTeacherList();
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-hide]")){
        cloud().hideDanmaku(t.getAttribute("data-hide")).then(function(){ toast("已隐藏该弹幕"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-withdraw]")){
        cloud().withdrawQuestion(t.getAttribute("data-withdraw")).then(function(){ toast("题目已撤回"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-stats]")) showStats(t.getAttribute("data-stats"));
    });
  }
  // A4 改进：正确率 + CSV 导出 + 空状态；补拉 answer_index 计算正确率（FR-07/FR-10）
  function showStats(qid){
    Promise.all([
      cloud().fetchAnswers(qid),
      cloud().fetchQuestions(0)
    ]).then(function(res){
      var rows = res[0] || [];
      var questions = res[1] || [];
      var q = questions.filter(function(x){ return String(x.id) === String(qid); })[0];
      var answerIndex = q && typeof q.answer_index === "number" ? q.answer_index : -1;
      var seen = {};
      var valid = rows.filter(function(r){
        // 公平性：同一昵称对同一题只计第一份有效作答（FR-09）
        var key = r.display_name;
        if(seen[key]) return false;
        seen[key] = true;
        return r.choice >= 0 && r.choice < 4;
      });
      var counts = [0, 0, 0, 0];
      valid.forEach(function(r){ counts[r.choice]++; });
      var total = valid.length;
      var correct = answerIndex >= 0 ? counts[answerIndex] : 0;
      var rate = total ? Math.round(correct * 100 / total) : 0;
      var dupCount = rows.length - valid.length;
      // 空状态：无作答显示提示而非报错（FR-10）
      var body = '<p class="cf-sub">题目 #' + esc(qid) + " · 有效作答 " + total + " 份" +
        (dupCount ? " · 已标记重复 " + dupCount + " 份" : "") + "</p>";
      if(!rows.length){
        body += '<div class="cf-empty">暂无作答。学生提交后统计将自动更新。</div>';
      }else{
        body += '<div class="cf-stats">' +
          ["A", "B", "C", "D"].map(function(k, i){
            return '<span class="cf-stat">' + k + " <b>" + counts[i] + "</b> 人（" +
              (total ? Math.round(counts[i] * 100 / total) : 0) + "%）" +
              (answerIndex === i ? " ✓" : "") + "</span>";
          }).join("") + "</div>" +
          '<p class="cf-sub">正确率：<b>' + rate + "%</b>（" + correct + "/" + total + " 份有效；正确答案 " +
          (answerIndex >= 0 ? "ABCD"[answerIndex] : "未设置") + "）</p>" +
          '<div class="cf-live-list">' + rows.slice(-20).map(function(r){
            return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.display_name) +
              "</span><span class=\"cf-dm-text\">" + ("ABCD"[r.choice] || "?") + "</span></div>";
          }).join("") + "</div>";
      }
      var foot = '<button type="button" class="cf-btn" id="cfExportCsv"' + (rows.length ? "" : " disabled") + '>导出 CSV</button>' +
        '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>';
      openModal("答题统计", body, foot);
      var exp = byId("cfExportCsv");
      if(exp){
        exp.addEventListener("click", function(){
          var csv = buildStatsCsv(qid, q ? q.stem : "", rows, valid, answerIndex, rate);
          downloadText(csv, "stats-q" + qid + ".csv", "text/csv;charset=utf-8");
          toast("已导出 stats-q" + qid + ".csv");
        });
      }
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  // 生成统计 CSV（字段：qid,stem,choice,count,ratio,correct_answer,correct_rate）
  function buildStatsCsv(qid, stem, rows, valid, answerIndex, rate){
    var counts = [0, 0, 0, 0];
    valid.forEach(function(r){ counts[r.choice]++; });
    var total = valid.length;
    var lines = ["qid,stem,choice,count,ratio,correct_answer,correct_rate"];
    ["A", "B", "C", "D"].forEach(function(k, i){
      lines.push([qid, csvCell(stem), k, counts[i], (total ? Math.round(counts[i] * 100 / total) : 0) + "%",
        (answerIndex === i ? "Y" : "N"), ""].join(","));
    });
    lines.push([qid, csvCell(stem), "TOTAL", total, "100%", (answerIndex >= 0 ? "ABCD"[answerIndex] : ""), rate + "%"].join(","));
    return "\uFEFF" + lines.join("\r\n");
  }
  function csvCell(v){ return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; }
  function downloadText(text, filename, mime){
    var blob = new Blob([text], {type: mime || "text/plain;charset=utf-8"});
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  function openStudentPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge">学生端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<label class="cf-field"><span>发送弹幕到教师端</span><input id="cfLiveDmText" type="text" maxlength="200" placeholder="输入弹幕，回车发送"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveSend">发送弹幕</button>' +
      '<h4 class="cf-h4">当前题目</h4><div id="cfLiveQuestion" class="cf-q-card"><div class="cf-empty">等待教师发布题目…</div></div>' +
      '<p class="cf-sub">弹幕与题目每 2 秒自动同步；无需刷新页面。</p>';
    openModal("课堂互动 · 学生端", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
    var f = byId("cfLiveDmText");
    f.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); sendLive(); } });
  }
  function sendLive(){
    var f = byId("cfLiveDmText");
    if(!f || !f.value.trim()){ toast("请输入弹幕内容", "warn"); return; }
    var text = f.value.trim();
    cloud().sendDanmaku(text).then(function(){ f.value = ""; shoot(text); f.focus(); }).catch(function(err){ toast(err.message, "warn"); });
  }
  function showIncomingQuestion(q){
    var box = byId("cfLiveQuestion");
    if(!box) return;
    if(state.live.currentQ === q.id) return;
    state.live.currentQ = q.id;
    var opts = parseOptions(q.options);
    box.innerHTML = '<div class="cf-q-stem">#' + q.id + " " + esc(q.stem) + "</div>" +
      opts.map(function(o, i){
        return '<button type="button" class="cf-q-opt" data-answer="' + q.id + ":" + i + '">' + "ABCD"[i] + ". " + esc(o) + "</button>";
      }).join("");
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(!mb) return;
    mb.onclick = function(e){
      var b = e.target.closest ? e.target.closest("[data-answer]") : null;
      if(!b) return;
      var parts = b.getAttribute("data-answer").split(":");
      cloud().submitAnswer(parts[0], parts[1]).then(function(){
        toast("已提交答案 " + "ABCD"[parseInt(parts[1], 10)]);
        Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.classList.remove("picked"); });
        b.classList.add("picked");
      }).catch(function(err){ toast(err.message, "warn"); });
    };
  }

  /* ---------------- 弹幕 ---------------- */
  function shoot(text){
    var layer = byId("cfDanmaku");
    if(!layer || layer.hidden || !text) return;
    var item = document.createElement("span");
    item.className = "cf-danmaku-item";
    item.textContent = text;
    item.style.top = (6 + Math.random() * 76) + "%";
    item.style.animationDuration = (10 + Math.random() * 5) + "s";
    layer.appendChild(item);
    item.addEventListener("animationend", function(){ item.remove(); });
  }
  function toggleDanmaku(btn){
    state.danmakuOn = !state.danmakuOn;
    var layer = byId("cfDanmaku");
    if(!layer){
      layer = document.createElement("div");
      layer.id = "cfDanmaku";
      layer.className = "cf-danmaku";
      layer.hidden = true;
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    layer.hidden = !state.danmakuOn;
    if(btn){
      btn.classList.toggle("on", state.danmakuOn);
      btn.setAttribute("aria-pressed", String(state.danmakuOn));
    }
    if(state.danmakuOn){
      shoot("ClassFlow 弹幕已开启");
      state.danmakuTimer = setInterval(function(){
        shoot(SEEDS[Math.floor(Math.random() * SEEDS.length)]);
      }, 2800);
      openDanmakuInput();
    }else{
      clearInterval(state.danmakuTimer);
      state.danmakuTimer = null;
      layer.innerHTML = "";
      toast("弹幕已关闭");
    }
  }
  function openDanmakuInput(){
    var body =
      '<p class="cf-sub">弹幕仅在本机显示，不上传、不共享。输入内容后点击发送。</p>' +
      '<label class="cf-field"><span>弹幕内容</span><input id="cfDanmakuText" type="text" maxlength="60" placeholder="例如：这道题我选 B，对吗？"></label>';
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="send">发送弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="stop">关闭弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭面板</button>';
    openModal("课堂弹幕", body, foot);
    var f = byId("cfDanmakuText");
    f.addEventListener("keydown", function(e){
      if(e.key === "Enter"){
        e.preventDefault();
        if(f.value.trim()){ shoot(f.value.trim()); f.value = ""; f.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
    });
  }

  /* ---------------- 练习入口 ---------------- */
  function openPractice(){
    var titles = [
      "信息系统与智能体概述", "规划与可行性", "需求分析", "总体设计与架构",
      "知识库与提示词", "记忆与多模态", "工作流与多智能体", "低代码与 AI 编程", "实施测试与项目管理"
    ];
    var cards = titles.map(function(t, i){
      var n = i + 1 < 10 ? "0" + (i + 1) : String(i + 1);
      return '<a class="cf-practice-card" href="' + baseHref() + 'ch' + n + '.html"><b>第 ' + n + " 章</b>" + esc(t) + "</a>";
    }).join("");
    var body =
      '<p class="cf-sub">九章练习与实验入口均来自教材现有页面，点击即可打开。</p>' +
      '<div class="cf-practice-grid">' + cards +
        '<a class="cf-practice-card" href="' + baseHref() + 'lab-redesign.html"><b>实验体系</b>抗 AI 代做四机制</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + 'project-packs.html"><b>场景项目包</b>三套贯穿式项目</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + '课程实验环境.html"><b>实验环境</b>平台与工具说明</a>' +
      "</div>";
    openModal("练习入口", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
  }

  /* ---------------- 启动 ---------------- */
  document.addEventListener("DOMContentLoaded", function(){
    var local = loadLocal();
    if(local) state.roster = local;
    else loadFromRepo(true).catch(function(){});
    initDock();
    if(cloud() && cloud().getIdentity()){
      cloud().ready().then(startLiveSync).catch(function(){});
    }
  });

  /* ===========================================================
     A6 课堂学情看板（方向2 公平性与智能性 · 课程情况与个人状态可视化）
     数据源：完全复用现有名单 + mock 云端三表，不新增存储、不发网络请求
     积分口径透明可复现；学号脱敏；仅本地演示，不写线上生产数据
     =========================================================== */
  var INSIGHT_RULES = {
    base: 60, max: 100,
    att: {"正常":2, "迟到":1, "早退":-1, "请假":0, "缺勤":-3, "其他":0},
    danmakuPer: 1, danmakuCap: 5,
    answerPer: 1, correctBonus: 2
  };
  function ciMask(sid){
    var s = String(sid || "");
    return s.length >= 6 ? s.slice(0,4) + "****" + s.slice(-2) : (s.length >= 4 ? s.slice(0,2) + "****" : "****");
  }
  function ciNorm(s){ return trim(String(s == null ? "" : s)).replace(/\s+/g, ""); }
  function ciClamp(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); }

  function buildInsightModel(){
    var roster = state.roster && Array.isArray(state.roster.学生) ? state.roster.学生 : [];
    var snap = (cloud() && cloud().mockSnapshot) ? cloud().mockSnapshot() : {danmaku:[], questions:[], answers:[]};
    var danmaku = snap.danmaku || [], questions = snap.questions || [], answers = snap.answers || [];
    var qById = {};
    questions.forEach(function(q){ qById[String(q.id)] = q; });

    // 每人聚合（按姓名/昵称关联名单与互动记录）
    var map = {};
    roster.forEach(function(s, idx){
      var name = trim(s.姓名 || "");
      var key = ciNorm(name) || ("__row" + idx);
      if(!map[key]){
        map[key] = {
          key: key, name: name || "（未填姓名）", sidMask: ciMask(s.学号),
          major: trim(s.专业 || "") || "未填写", status: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          note: trim(s.备注 || ""), danmaku: 0, answered: 0, correct: 0,
          details: {dm: [], ans: []}
        };
      }
    });
    function personOf(nick){
      var k = ciNorm(nick);
      return map[k] || null;
    }
    danmaku.forEach(function(d){
      if(d.visible === false) return;
      var p = personOf(d.nickname);
      if(!p) return;
      p.danmaku++;
      p.details.dm.push({text: d.content || "", at: d.created_at || ""});
    });
    // 公平性：同一昵称对同一题只计首份有效作答
    var seen = {};
    answers.forEach(function(a){
      var q = qById[String(a.question_id)];
      var dupKey = ciNorm(a.display_name) + "#" + a.question_id;
      if(seen[dupKey]) return;
      seen[dupKey] = true;
      if(!(a.choice >= 0 && a.choice < 4)) return;
      var p = personOf(a.display_name);
      if(!p) return;
      p.answered++;
      var isCorrect = q && typeof q.answer_index === "number" && a.choice === q.answer_index;
      if(isCorrect) p.correct++;
      p.details.ans.push({qid: a.question_id, stem: q ? q.stem : "", pick: "ABCD"[a.choice],
        correct: isCorrect, at: a.created_at || ""});
    });

    var people = Object.keys(map).map(function(k){ return map[k]; });
    people.forEach(function(p){
      p.rate = p.answered ? Math.round(p.correct * 100 / p.answered) : 0;
      var dmPts = Math.min(p.danmaku * INSIGHT_RULES.danmakuPer, INSIGHT_RULES.danmakuCap);
      var ansPts = p.answered * INSIGHT_RULES.answerPer + p.correct * INSIGHT_RULES.correctBonus;
      p.score = ciClamp(INSIGHT_RULES.base + (INSIGHT_RULES.att[p.status] || 0) + dmPts + ansPts, 0, INSIGHT_RULES.max);
      p.medals = [];
      if(p.status === "正常") p.medals.push("全勤之星");
      if(p.danmaku >= 3) p.medals.push("活跃发言");
      if(p.correct >= 2) p.medals.push("答题达人");
      if(p.answered >= 2 && p.rate >= 80) p.medals.push("精准标兵");
      p.alerts = [];
      if(p.status === "缺勤") p.alerts.push("缺勤");
      if(p.status === "迟到") p.alerts.push("迟到");
      if(p.danmaku === 0 && p.answered === 0) p.alerts.push("未参与互动");
      if(p.answered >= 2 && p.rate < 50) p.alerts.push("正确率偏低");
    });

    // 班级总览
    var statusDist = {};
    STATUS.forEach(function(s){ statusDist[s] = 0; });
    people.forEach(function(p){ statusDist[p.status] = (statusDist[p.status] || 0) + 1; });
    var present = statusDist["正常"] + statusDist["迟到"] + statusDist["早退"];
    var attRate = people.length ? Math.round(present * 100 / people.length) : 0;
    var totalCorrect = people.reduce(function(m, p){ return m + p.correct; }, 0);
    var totalAnswered = people.reduce(function(m, p){ return m + p.answered; }, 0);
    var avgRate = totalAnswered ? Math.round(totalCorrect * 100 / totalAnswered) : 0;
    var participants = 0;
    people.forEach(function(p){ if(p.danmaku > 0 || p.answered > 0) participants++; });
    var kpi = {
      students: people.length, attRate: attRate, questions: questions.length,
      answers: totalAnswered, participants: participants, danmaku: danmaku.length,
      avgRate: avgRate, medals: people.reduce(function(m, p){ return m + p.medals.length; }, 0),
      alerts: people.reduce(function(m, p){ return m + p.alerts.length; }, 0)
    };
    return {kpi: kpi, statusDist: statusDist, people: people, questions: questions,
      danmakuCount: danmaku.length, answerCount: answers.length};
  }

  function ciBar(pct, cls){
    return '<span class="ci-bar"><i class="' + (cls || "") + '" style="width:' + ciClamp(pct, 0, 100) + '%"></i></span>';
  }
  function ciRenderBody(m, sortBy, keyword){
    var kw = trim(keyword || "").toLowerCase();
    var list = m.people.slice();
    if(sortBy === "score") list.sort(function(a, b){ return b.score - a.score || a.name.localeCompare(b.name); });
    else if(sortBy === "danmaku") list.sort(function(a, b){ return b.danmaku - a.danmaku || b.score - a.score; });
    else if(sortBy === "rate") list.sort(function(a, b){ return b.rate - a.rate || b.score - a.score; });
    else list.sort(function(a, b){ return a.name.localeCompare(b.name); });
    if(kw) list = list.filter(function(p){
      return (p.name + " " + p.sidMask + " " + p.major + " " + p.status).toLowerCase().indexOf(kw) > -1;
    });

    var k = m.kpi;
    var html = '<div class="ci-kpis">' +
      [["选课人数", k.students + " 人"], ["出勤率", k.attRate + "%"],
       ["已发题目", k.questions + " 题"], ["有效作答", k.answers + " 份"],
       ["参与人数", k.participants + " 人"], ["弹幕条数", k.danmaku + " 条"],
       ["平均正确率", k.avgRate + "%"], ["需关注", k.alerts + " 项"]].map(function(x){
        return '<div class="ci-kpi"><b>' + esc(x[1]) + '</b><span>' + esc(x[0]) + '</span></div>';
      }).join("") + '</div>';

    html += '<div class="ci-sec"><h4>考勤状态分布</h4><div class="ci-dist">' +
      STATUS.map(function(s){
        var n = m.statusDist[s] || 0;
        var pct = k.students ? Math.round(n * 100 / k.students) : 0;
        return '<div class="ci-dist-row"><span class="ci-dist-name">' + s + '</span>' +
          ciBar(pct, "ci-bar-" + STATUS_CODE[s]) + '<span class="ci-dist-val">' + n + ' 人 · ' + pct + '%</span></div>';
      }).join("") + '</div></div>';

    html += '<div class="ci-sec"><div class="ci-sec-head"><h4>个人状态画像（' + list.length + ' 人）</h4>' +
      '<div class="ci-controls"><label>排序 <select id="ciSort">' +
      [["score","平时分"],["name","姓名"],["danmaku","发言"],["rate","正确率"]].map(function(o){
        return '<option value="' + o[0] + '"' + (sortBy === o[0] ? " selected" : "") + '>' + o[1] + '</option>';
      }).join("") + '</select></label><input id="ciSearch" type="text" placeholder="搜索姓名/学号/专业" value="' + esc(keyword || "") + '"></div></div>';

    if(!m.people.length){
      html += '<div class="cf-empty">尚未导入名单。请先在「名单」导入选课名单，或点右下角「载入演示样例」查看可视化效果。</div>';
    } else if(!list.length){
      html += '<div class="cf-empty">没有匹配「' + esc(keyword) + '」的学生。</div>';
    } else {
      html += '<div class="ci-table-scroll"><table class="ci-table"><thead><tr>' +
        '<th>学号</th><th>姓名</th><th>专业</th><th>考勤</th><th>发言</th><th>答题/正确</th><th>正确率</th><th>平时分</th><th>勋章 / 关注</th><th></th></tr></thead><tbody>';
      list.forEach(function(p){
        var i = m.people.indexOf(p);
        html += '<tr class="ci-person"><td class="ci-mono">' + esc(p.sidMask) + '</td>' +
          '<td><b>' + esc(p.name) + '</b></td><td>' + esc(p.major) + '</td>' +
          '<td><span class="ci-status ci-s-' + STATUS_CODE[p.status] + '">' + esc(p.status) + '</span></td>' +
          '<td>' + p.danmaku + '</td><td>' + p.correct + '/' + p.answered + '</td>' +
          '<td>' + (p.answered ? p.rate + '%' : '—') + '</td>' +
          '<td><b class="ci-score">' + p.score + '</b>' + ciBar(p.score, "ci-bar-score") + '</td>' +
          '<td class="ci-tags">' + (p.medals.map(function(x){ return '<span class="ci-medal">' + esc(x) + '</span>'; }).join("") +
            p.alerts.map(function(x){ return '<span class="ci-alert">' + esc(x) + '</span>'; }).join("") || '<span class="ci-muted">—</span>') + '</td>' +
          '<td><button type="button" class="ci-detail-btn" data-ci-detail="' + i + '">明细</button></td></tr>';
        html += '<tr class="ci-detail-row" id="ciDetail' + i + '" hidden><td colspan="10"><div class="ci-detail">' +
          '<div><b>弹幕 ' + p.details.dm.length + ' 条</b>' + (p.details.dm.length ? '：' + p.details.dm.slice(-5).map(function(d){ return esc(d.text); }).join("｜") : '（暂无）') + '</div>' +
          '<div><b>作答 ' + p.details.ans.length + ' 次</b>' + (p.details.ans.length ? '：' + p.details.ans.map(function(a){ return '#' + a.qid + ' ' + a.pick + (a.correct ? ' ✓' : ' ✗'); }).join("｜") : '（暂无）') + '</div>' +
          (p.note ? '<div><b>备注：</b>' + esc(p.note) + '</div>' : '') + '</div></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';

    html += '<details class="ci-rules"><summary>积分规则与勋章口径（透明可查 · 方向2 公平性）</summary>' +
      '<div class="ci-rule-grid"><div><b>平时分构成</b><ul>' +
      '<li>起始分 ' + INSIGHT_RULES.base + ' 分，封顶 ' + INSIGHT_RULES.max + ' 分</li>' +
      '<li>考勤：正常 +2 / 迟到 +1 / 早退 -1 / 请假 0 / 缺勤 -3 / 其他 0</li>' +
      '<li>弹幕发言：每条 +1，上限 +' + INSIGHT_RULES.danmakuCap + ' 分</li>' +
      '<li>有效作答：每份 +1，答对额外 +' + INSIGHT_RULES.correctBonus + ' 分</li>' +
      '<li>同一昵称对同一题仅计首份作答（防重复作答）</li></ul></div>' +
      '<div><b>勋章与健康提示</b><ul>' +
      '<li>全勤之星：考勤状态为正常</li>' +
      '<li>活跃发言：弹幕 ≥3 条｜答题达人：答对 ≥2 题</li>' +
      '<li>精准标兵：作答 ≥2 且正确率 ≥80%</li>' +
      '<li>需关注：缺勤 / 迟到 / 未参与互动 / 正确率 &lt;50%</li></ul></div></div>' +
      '<p class="ci-footnote">口径说明：按「姓名 ↔ 昵称」关联名单与互动记录；学号统一按 <code>2503****18</code> 脱敏；数据全部来自浏览器本地 mock，不连接线上云端、不写生产数据。评分规则透明可复现，供教师辅助课堂干预。</p></details>';
    return html;
  }

  function ciExportCsv(m){
    var head = ["脱敏学号","姓名","专业","考勤状态","发言数","有效作答","答对","正确率","平时分","勋章","需关注"];
    var rows = [head];
    m.people.slice().sort(function(a, b){ return b.score - a.score; }).forEach(function(p){
      rows.push([p.sidMask, p.name, p.major, p.status, p.danmaku, p.answered, p.correct,
        p.answered ? p.rate + "%" : "", p.score, p.medals.join("、"), p.alerts.join("、")]);
    });
    var csv = "\ufeff" + rows.map(function(r){ return r.map(csvCell).join(","); }).join("\r\n");
    downloadText(csv, "课堂学情画像.csv", "text/csv;charset=utf-8");
    toast("已导出 课堂学情画像.csv（学号已脱敏）");
  }

  function ciSeedDemo(){
    // 载入本地演示样例（合成数据、脱敏学号），便于现场一键展示完整可视化
    var demoRoster = {
      课程: "信息系统分析与设计", 更新时间: new Date().toISOString().slice(0,16).replace("T"," "),
      学生: [
        {序号:1, 学号:"2503408018", 姓名:"蔡可欣", 专业:"信息资源管理", 状态:"正常", 备注:"课代表"},
        {序号:2, 学号:"2503408021", 姓名:"李明", 专业:"信息资源管理", 状态:"正常", 备注:""},
        {序号:3, 学号:"2503408022", 姓名:"王芳", 专业:"图书馆学", 状态:"迟到", 备注:""},
        {序号:4, 学号:"2503408023", 姓名:"张强", 专业:"档案学", 状态:"缺勤", 备注:""},
        {序号:5, 学号:"2503408024", 姓名:"赵敏", 专业:"信息资源管理", 状态:"请假", 备注:"病假"}
      ]
    };
    state.roster = demoRoster; saveLocal();
    var c = cloud();
    if(c && c.mockReset) c.mockReset();
    var id = c && c.getIdentity ? c.getIdentity() : null;
    if(!id && c && c.setIdentity) c.setIdentity("student", "ISAD", "李明");
    var dm = [
      {room:"ISAD", content:"需求分析要画用例图吗？", nickname:"蔡可欣", visible:true, created_at:"2026-12-18T19:32:00Z"},
      {room:"ISAD", content:"老师，正确率怎么算的", nickname:"李明", visible:true, created_at:"2026-12-18T19:33:00Z"},
      {room:"ISAD", content:"延后5分钟签到很人性化", nickname:"蔡可欣", visible:true, created_at:"2026-12-18T19:34:00Z"},
      {room:"ISAD", content:"用例extend方向别搞反", nickname:"李明", visible:true, created_at:"2026-12-18T19:35:00Z"},
      {room:"ISAD", content:"已收到，谢谢老师", nickname:"王芳", visible:true, created_at:"2026-12-18T19:36:00Z"},
      {room:"ISAD", content:"学情看板能导出CSV太方便了", nickname:"蔡可欣", visible:true, created_at:"2026-12-18T19:36:30Z"}
    ];
    var qs = [
      {room:"ISAD", stem:"需求分析阶段的核心产出是什么？",
        options:JSON.stringify(["需求规格说明书","项目计划","测试报告","用户手册"]),
        answer_index:0, explanation:"SRS 是需求阶段核心交付物", published:true, created_at:"2026-12-18T19:31:00Z"},
      {room:"ISAD", stem:"教师凭据在前端应以何种形式保存？",
        options:JSON.stringify(["明文口令","SHA-256 哈希","Base64","不保存"]),
        answer_index:1, explanation:"只存不可逆哈希，源码无明文", published:true, created_at:"2026-12-18T19:38:00Z"}
    ];
    var ans = [
      {question_id:1, room:"ISAD", display_name:"蔡可欣", choice:0, created_at:"2026-12-18T19:37:00Z"},
      {question_id:1, room:"ISAD", display_name:"李明", choice:0, created_at:"2026-12-18T19:37:10Z"},
      {question_id:1, room:"ISAD", display_name:"王芳", choice:2, created_at:"2026-12-18T19:37:20Z"},
      {question_id:1, room:"ISAD", display_name:"李明", choice:0, created_at:"2026-12-18T19:37:30Z"},
      {question_id:2, room:"ISAD", display_name:"蔡可欣", choice:1, created_at:"2026-12-18T19:39:00Z"},
      {question_id:2, room:"ISAD", display_name:"李明", choice:1, created_at:"2026-12-18T19:39:10Z"}
    ];
    try {
      localStorage.setItem("cf_mock_danmaku_v1", JSON.stringify(dm.map(function(r, i){ r.id = i+1; return r; })));
      localStorage.setItem("cf_mock_questions_v1", JSON.stringify(qs.map(function(r, i){ r.id = i+1; return r; })));
      localStorage.setItem("cf_mock_answers_v1", JSON.stringify(ans.map(function(r, i){ r.id = i+1; return r; })));
    } catch(e){}
  }

  function openInsight(){
    var m = buildInsightModel();
    var state_ci = {sort: "score", kw: ""};
    function draw(){
      var body = ciRenderBody(m, state_ci.sort, state_ci.kw);
      openModal("课堂学情看板 · 课程情况与个人状态", body,
        '<button type="button" class="cf-btn" id="ciExport">导出学情 CSV</button>' +
        '<button type="button" class="cf-btn ghost" id="ciSeed">载入演示样例</button>' +
        '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
      var modal = state.modal;
      var sortEl = byId("ciSort"), searchEl = byId("ciSearch");
      if(sortEl) sortEl.addEventListener("change", function(){ state_ci.sort = sortEl.value; draw(); });
      if(searchEl) searchEl.addEventListener("input", function(){
        state_ci.kw = searchEl.value;
        var pos = searchEl.selectionStart;
        draw();
        var again = byId("ciSearch");
        if(again){ again.focus(); try { again.setSelectionRange(pos, pos); } catch(e){} }
      });
      if(!modal.getAttribute("data-ci-bound")){
        modal.setAttribute("data-ci-bound", "1");
        modal.addEventListener("click", function(e){
          var d = e.target.closest ? e.target.closest("[data-ci-detail]") : null;
          if(d){
            var row = byId("ciDetail" + d.getAttribute("data-ci-detail"));
            if(row) row.hidden = !row.hidden;
          }
        });
      }
      var exp = byId("ciExport");
      if(exp) exp.addEventListener("click", function(){ ciExportCsv(m); });
      var seed = byId("ciSeed");
      if(seed) seed.addEventListener("click", function(){
        ciSeedDemo();
        toast("已载入本地演示样例（合成数据，学号已脱敏）");
        openInsight();
      });
    }
    draw();
  }

  /* 供自动化检查使用 */
  window.ClassFlow = {
    parseText: parseRosterText,
    guessMapping: guessMapping,
    rosterJson: rosterJson,
    getRoster: function(){ return state.roster; },
    openInsight: openInsight,
    buildInsightModel: buildInsightModel
  };
})();
