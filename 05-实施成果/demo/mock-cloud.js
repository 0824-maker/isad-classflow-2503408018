/* ===========================================================
   ClassFlow Cloud · 本地演示数据层（Mock）
   -----------------------------------------------------------
   用途：在【不连接线上云端】的前提下，让改造后的 classflow.js
         完整跑通「弹幕 / 题目 / 答卷 / 统计」主线，供现场演示与判卷复核。
   合规：考试红线禁止写线上生产数据，故本层全部数据存浏览器 localStorage，
         不发任何网络请求、不含任何云端密钥 / PAT。
   接口：与 05-实施成果/classflow-cloud.js 导出的 window.ClassFlowCloud
         逐字一致（8 个云端方法 + 身份 + 哈希鉴权 + poll 降级），
         因此 classflow.js 无需任何改动即可运行。
   =========================================================== */
(function(){
  "use strict";

  var CFG = {
    endpoint: "local://mock",          // 本地模拟，无网络请求
    teacherHash: "ff2cb246c3e0f2b4d25dcf6a6922cc24fdcba0610d278f893ca14d53ddd6c93a", // 课程公开演示口令的 SHA-256，非本人新增凭据
    oneTimeCodeConfigured: true,
    defaultRoom: "ISAD",
    pollMs: 2000,
    maxFail: 3,
    failCount: 0
  };

  var ID_KEY = "isad_classflow_live_identity_v1";
  var T_DM = "cf_mock_danmaku_v1";
  var T_Q  = "cf_mock_questions_v1";
  var T_A  = "cf_mock_answers_v1";

  function read(key){
    try { var v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : []; }
    catch(e){ return []; }
  }
  function write(key, arr){
    try { localStorage.setItem(key, JSON.stringify(arr)); } catch(e){}
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function nextId(arr){ return arr.reduce(function(m, r){ return Math.max(m, parseInt(r.id, 10) || 0); }, 0) + 1; }
  function roomOf(){ return (state.identity && state.identity.room) || CFG.defaultRoom; }
  function isTeacher(){ return !!(state.identity && state.identity.role === "teacher"); }

  var state = { identity: null };
  try {
    var raw = localStorage.getItem(ID_KEY);
    var obj = raw ? JSON.parse(raw) : null;
    if(obj && obj.role && obj.nickname) state.identity = obj;
  } catch(e){}

  function setIdentity(role, room, nickname){
    state.identity = { role: role, room: trim(room) || CFG.defaultRoom, nickname: trim(nickname) || "同学" };
    try { localStorage.setItem(ID_KEY, JSON.stringify(state.identity)); } catch(e){}
    return state.identity;
  }
  function clearIdentity(){
    state.identity = null;
    try { localStorage.removeItem(ID_KEY); } catch(e){}
  }
  function getIdentity(){ return state.identity; }

  /* ---- A3 教师身份：SHA-256 哈希校验（源码无明文）---- */
  function sha256(text){
    if(window.crypto && window.crypto.subtle){
      return window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function(buf){
        return Array.prototype.map.call(new Uint8Array(buf), function(b){ return ("0" + b.toString(16)).slice(-2); }).join("");
      });
    }
    return Promise.resolve(null); // 非安全上下文降级：强制校验失败
  }
  function checkTeacherCode(code){
    var input = trim(code);
    if(!input) return Promise.resolve(false);
    return sha256(input).then(function(hash){
      return hash === CFG.teacherHash && CFG.oneTimeCodeConfigured;
    });
  }
  function checkOneTimeCode(code){
    return /^[A-Za-z0-9]{6,12}$/.test(trim(code));
  }

  /* ---- 弹幕三表：全部落 localStorage ---- */
  function sendDanmaku(text){
    if(!state.identity) return Promise.reject(new Error("请先进入课堂"));
    var content = trim(text).slice(0, 200);
    if(!content) return Promise.reject(new Error("弹幕内容不能为空"));
    var rows = read(T_DM);
    var row = { id: nextId(rows), room: roomOf(), content: content, nickname: state.identity.nickname,
                visible: true, created_at: new Date().toISOString() };
    rows.push(row); write(T_DM, rows);
    return Promise.resolve([row]);
  }
  function fetchDanmaku(sinceId, limit){
    var n = parseInt(sinceId, 10) || 0;
    var rows = read(T_DM).filter(function(r){ return r.room === roomOf() && (parseInt(r.id, 10) || 0) > n; })
                         .sort(function(a, b){ return a.id - b.id; });
    return Promise.resolve(rows.slice(0, Math.min(parseInt(limit, 10) || 50, 100)));
  }
  function hideDanmaku(id){
    if(!isTeacher()) return Promise.reject(new Error("仅教师可隐藏弹幕"));
    var rows = read(T_DM);
    var hit = rows.filter(function(r){ return String(r.id) === String(id); });
    hit.forEach(function(r){ r.visible = false; });
    write(T_DM, rows);
    return Promise.resolve(hit.map(function(r){ return { id: r.id, visible: r.visible }; }));
  }

  /* ---- 题目：fetchQuestions 含 answer_index（A4 正确率所需）---- */
  function publishQuestion(q){
    if(!isTeacher()) return Promise.reject(new Error("仅教师可发布题目"));
    var stem = trim(q.stem).slice(0, 500);
    if(!stem) return Promise.reject(new Error("题干不能为空"));
    var rows = read(T_Q);
    var row = {
      id: nextId(rows), room: roomOf(), stem: stem,
      options: JSON.stringify((q.options || []).map(function(o){ return trim(o).slice(0, 120); }).filter(Boolean)),
      answer_index: parseInt(q.answer_index, 10) >= 0 ? parseInt(q.answer_index, 10) : 0,
      explanation: trim(q.explanation || "").slice(0, 500),
      published: true, created_at: new Date().toISOString()
    };
    rows.push(row); write(T_Q, rows);
    return Promise.resolve([row]);
  }
  function fetchQuestions(sinceId){
    var n = parseInt(sinceId, 10) || 0;
    var rows = read(T_Q).filter(function(r){
      return r.room === roomOf() && r.published !== false && (parseInt(r.id, 10) || 0) > n;
    }).sort(function(a, b){ return a.id - b.id; });
    return Promise.resolve(rows.slice(0, 100));
  }
  function withdrawQuestion(id){
    if(!isTeacher()) return Promise.reject(new Error("仅教师可撤回题目"));
    var rows = read(T_Q);
    var hit = rows.filter(function(r){ return String(r.id) === String(id); });
    hit.forEach(function(r){ r.published = false; });
    write(T_Q, rows);
    return Promise.resolve(hit.map(function(r){ return { id: r.id, published: r.published }; }));
  }

  /* ---- 答卷 ---- */
  function submitAnswer(questionId, choice){
    if(!state.identity) return Promise.reject(new Error("请先进入课堂"));
    var qid = parseInt(questionId, 10), idx = parseInt(choice, 10);
    if(!qid || idx < 0) return Promise.reject(new Error("作答无效"));
    var rows = read(T_A);
    var row = { id: nextId(rows), question_id: qid, room: roomOf(),
                display_name: state.identity.nickname, choice: idx, created_at: new Date().toISOString() };
    rows.push(row); write(T_A, rows);
    return Promise.resolve([row]);
  }
  function fetchAnswers(questionId){
    var rows = read(T_A).filter(function(r){
      return r.room === roomOf() && String(r.question_id) === String(parseInt(questionId, 10));
    }).sort(function(a, b){ return a.id - b.id; });
    return Promise.resolve(rows.slice(0, 500));
  }

  /* ---- A2 轮询：失败计数 + 降级回调 + 可见性补拉 + inFlight 防叠加 ---- */
  function poll(task, ms, onFail){
    var timer = null, stopped = false, inFlight = false, degraded = false;
    function run(){
      if(stopped || inFlight || degraded) return;
      inFlight = true;
      Promise.resolve().then(task).then(function(){
        CFG.failCount = 0;
        if(degraded){ degraded = false; if(onFail) onFail(false); }
      }).catch(function(err){
        CFG.failCount++;
        if(CFG.failCount >= CFG.maxFail && !degraded){
          degraded = true;
          if(onFail) onFail(true, err);
        }
      }).then(function(){ inFlight = false; });
    }
    function onVisible(){ if(!stopped && !document.hidden && !degraded) run(); }
    run();
    timer = setInterval(run, ms || CFG.pollMs);
    if(typeof document !== "undefined" && document.addEventListener){
      document.addEventListener("visibilitychange", onVisible);
    }
    return function(){
      stopped = true; clearInterval(timer);
      if(typeof document !== "undefined" && document.removeEventListener){
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }

  /* ---- 演示辅助：重置数据 / 查看当前归档（供现场演示与核验）---- */
  function mockReset(){
    [T_DM, T_Q, T_A].forEach(function(k){ try { localStorage.removeItem(k); } catch(e){} });
    return true;
  }
  function mockSnapshot(){
    return { danmaku: read(T_DM), questions: read(T_Q), answers: read(T_A) };
  }

  window.ClassFlowCloud = {
    config: CFG,
    ready: function(){ return Promise.resolve(true); },
    getIdentity: getIdentity,
    setIdentity: setIdentity,
    clearIdentity: clearIdentity,
    checkTeacherCode: checkTeacherCode,
    checkOneTimeCode: checkOneTimeCode,
    sendDanmaku: sendDanmaku,
    fetchDanmaku: fetchDanmaku,
    hideDanmaku: hideDanmaku,
    publishQuestion: publishQuestion,
    fetchQuestions: fetchQuestions,
    withdrawQuestion: withdrawQuestion,
    submitAnswer: submitAnswer,
    fetchAnswers: fetchAnswers,
    poll: poll,
    mockReset: mockReset,
    mockSnapshot: mockSnapshot
  };
})();
